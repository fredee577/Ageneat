use super::{
    filesystem::{replace_file_atomically, sha256},
    library::read_text,
    path_guard::boundaries,
    project::guard,
};
use crate::errors::AppError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};
const JOURNAL: &str = ".ageneat/skill-delete.json";

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeleteItem {
    scope: String,
    item: String,
    path: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeletePreview {
    pub resource_id: String,
    pub checksum: String,
    pub items: Vec<DeleteItem>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeleteRequest {
    pub resource_id: String,
    pub checksum: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    root: String,
    relative: String,
    scope: String,
    agent: String,
    kind: String,
    before: Option<String>,
    after: Option<String>,
    fingerprint: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Plan {
    resource_id: String,
    items: Vec<DeleteItem>,
    changes: Vec<Change>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Journal {
    id: String,
    committed: bool,
    plan: Plan,
}
fn fail() -> AppError {
    AppError::precondition_failed().with_reason("skillDeleteChanged")
}
fn text(path: &Path) -> Result<String, AppError> {
    let mut budget = 16 * 1024 * 1024;
    read_text(path, &mut budget)
}
fn name(id: &str) -> Result<&str, AppError> {
    let n = id
        .strip_prefix("skill/")
        .ok_or_else(AppError::invalid_request)?;
    if n.is_empty()
        || n.contains(['/', '\\'])
        || n == "."
        || n == ".."
        || n.chars().any(char::is_control)
    {
        return Err(AppError::invalid_request());
    }
    Ok(n)
}
fn node(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    if !super::path_guard::is_safe_relative_path(relative) {
        return Err(AppError::path_out_of_bounds());
    }
    let path = Path::new(relative);
    let parent = guard(
        root,
        path.parent()
            .and_then(Path::to_str)
            .filter(|p| !p.is_empty())
            .ok_or_else(AppError::invalid_request)?,
    )?;
    Ok(parent.join(path.file_name().ok_or_else(AppError::invalid_request)?))
}
fn fingerprint(path: &Path) -> Result<String, AppError> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok("missing".into()),
        Err(_) => return Err(AppError::operation_failed()),
    };
    if meta.file_type().is_symlink() {
        return Ok(format!(
            "link:{}",
            fs::read_link(path)
                .map_err(|_| AppError::operation_failed())?
                .to_string_lossy()
        ));
    }
    if !meta.is_dir() {
        return Err(fail());
    }
    // 只校验确认期间的实体身份，不比较内容与 Lock 基线。 / Check node identity during confirmation, never compare against a lock baseline.
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!(
            "directory:{}:{}:{}:{}",
            meta.dev(),
            meta.ino(),
            meta.mtime(),
            meta.mtime_nsec()
        ))
    }
    #[cfg(not(unix))]
    {
        Ok(format!(
            "directory:{:?}:{:?}",
            meta.created(),
            meta.modified()
        ))
    }
}
fn metadata_change(
    root: &Path,
    relative: &str,
    scope: &str,
    agent: &str,
    kind: &str,
    before: String,
    after: Value,
) -> Change {
    Change {
        root: root.to_string_lossy().into(),
        relative: relative.into(),
        scope: scope.into(),
        agent: agent.into(),
        kind: kind.into(),
        fingerprint: sha256(before.as_bytes()),
        before: Some(before),
        after: Some(after.to_string()),
    }
}
fn build(home: &Path, id: &str) -> Result<Plan, AppError> {
    let n = name(id)?;
    super::library_instruction::recover_delete(home)?;
    super::preset::recover_pending(home)?;
    let inventory = super::library::discover_library(home)?;
    let resource = inventory
        .catalog
        .resources
        .iter()
        .find(|r| r.id == id)
        .ok_or_else(AppError::not_found)?;
    if resource.kind != "skill" || resource.access == "readOnly" {
        return Err(fail());
    }
    let relative = format!(
        ".ageneat/library/{}",
        inventory.path(id)?.ok_or_else(AppError::not_found)?
    );
    if relative != format!(".ageneat/library/skills/{n}") {
        return Err(fail());
    }
    let path = guard(home, &relative)?;
    let mut plan = Plan {
        resource_id: id.into(),
        items: vec![DeleteItem {
            scope: "library".into(),
            item: "files".into(),
            path: path.to_string_lossy().into(),
        }],
        changes: vec![],
    };
    plan.changes.push(Change {
        root: home.to_string_lossy().into(),
        relative,
        scope: "library".into(),
        agent: String::new(),
        kind: "skill".into(),
        before: None,
        after: None,
        fingerprint: fingerprint(&path)?,
    });
    let mut resources: Vec<_> = inventory.catalog.resources.iter().collect();
    resources.sort_by(|a, b| a.id.cmp(&b.id));
    for resource in resources {
        if let Some(preset) = &resource.preset {
            if !preset.resources.iter().any(|r| r.resource_id == id) {
                continue;
            }
            let rel = format!(
                ".ageneat/library/{}",
                super::preset::preset_relative_path(&resource.id)?
            );
            let path = guard(home, &rel)?;
            let before = text(&path)?;
            let mut after: Value = serde_json::from_str(&before).map_err(|_| fail())?;
            after["resources"]
                .as_array_mut()
                .ok_or_else(fail)?
                .retain(|r| r["resourceId"] != id);
            plan.items.push(DeleteItem {
                scope: "preset".into(),
                item: "reference".into(),
                path: path.to_string_lossy().into(),
            });
            plan.changes.push(metadata_change(
                home, &rel, "library", "", "preset", before, after,
            ));
        }
    }
    let mut usage = super::resource_usage::read_skill_locks(home);
    if usage.incomplete {
        return Err(AppError::precondition_failed().with_reason("skillDeleteIncomplete"));
    }
    usage
        .locks
        .sort_by(|a, b| (&a.scope, &a.agent_id, &a.path).cmp(&(&b.scope, &b.agent_id, &b.path)));
    let mut seen = BTreeSet::new();
    for location in usage.locks {
        if !location.resource_ids.iter().any(|r| r == id) {
            continue;
        }
        let boundary = boundaries().get(&location.agent_id).ok_or_else(fail)?;
        let root = if location.scope == "project" {
            super::project::project_root(home, &location.path)?
        } else {
            home.to_path_buf()
        };
        let lock_rel = if location.scope == "project" {
            format!(".ageneat/{}/project-lock.json", boundary.directory)
        } else if location.scope == "shared" {
            boundary.shared_lock_path.clone().ok_or_else(fail)?
        } else {
            format!(".ageneat/agents/{}/agent-lock.json", boundary.directory)
        };
        let lock_path = guard(&root, &lock_rel)?;
        let before = text(&lock_path)?;
        let mut after: Value = serde_json::from_str(&before).map_err(|_| fail())?;
        if after["schemaVersion"] != "1.0" || after["agentId"] != location.agent_id {
            return Err(fail());
        }
        let operation = if location.scope == "project" {
            let project_id = after["projectId"].as_str().ok_or_else(fail)?;
            uuid::Uuid::parse_str(project_id).map_err(|_| fail())?;
            format!(".ageneat/projects/{project_id}/operation.json")
        } else {
            format!(
                "{}/operation.json",
                Path::new(&lock_rel).parent().unwrap().to_string_lossy()
            )
        };
        if guard(home, &operation)?.exists() {
            return Err(AppError::precondition_failed().with_reason("skillDeleteIncomplete"));
        }

        let skill_root = if location.scope == "project" {
            boundary.project_skill_root.as_ref().ok_or_else(fail)?
        } else {
            &boundary.skill_root
        };
        let rel = format!("{skill_root}/{n}");
        let outputs = after["outputs"].as_array_mut().ok_or_else(fail)?;
        let matches: Vec<_> = outputs.iter().filter(|o| o["path"] == rel).collect();
        if matches.len() != 1 {
            return Err(fail());
        }
        let mode = matches[0]["mode"].as_str().ok_or_else(fail)?;
        if !["copy", "symlink"].contains(&mode) {
            return Err(fail());
        }
        let path = node(&root, &rel)?;
        let fp = fingerprint(&path)?;
        if fp != "missing" && ((mode == "symlink") != fp.starts_with("link:")) {
            return Err(fail());
        }
        // Lock 存最终目标，指纹存原始链接；分别校验语义与节点变化。 / Lock targets are resolved; fingerprints track raw link changes.
        if fp.starts_with("link:") {
            let expected = matches[0]["target"].as_str().ok_or_else(fail)?;
            let actual = super::project::resolved_skill_target(home, &path).map_err(|_| fail())?;
            if actual != expected {
                return Err(fail());
            }
        }
        if seen.insert(path.clone()) {
            plan.items.push(DeleteItem {
                scope: location.scope.into(),
                item: if mode == "symlink" { "link" } else { "copy" }.into(),
                path: path.to_string_lossy().into(),
            });
            plan.changes.push(Change {
                root: root.to_string_lossy().into(),
                relative: rel.clone(),
                scope: location.scope.into(),
                agent: location.agent_id.clone(),
                kind: "skill".into(),
                before: None,
                after: None,
                fingerprint: fp,
            });
        }
        outputs.retain(|o| o["path"] != rel);
        after["resources"]
            .as_array_mut()
            .ok_or_else(fail)?
            .retain(|r| r["resourceId"] != id);
        plan.changes.push(metadata_change(
            &root,
            &lock_rel,
            location.scope,
            &location.agent_id,
            "lock",
            before,
            after,
        ));
    }
    for (rel, kind) in [
        (".ageneat/library/archive.json", "archive"),
        (".ageneat/setting.json", "settings"),
    ] {
        let path = guard(home, rel)?;
        if !path.exists() {
            continue;
        }
        let before = text(&path)?;
        let mut after: Value = serde_json::from_str(&before).map_err(|_| fail())?;
        if kind == "archive" {
            if let Some(entries) = after["entries"].as_object_mut() {
                entries.remove(id);
            }
        } else if let Some(pins) = after
            .pointer_mut("/uiState/library/pinnedResourceIds")
            .and_then(Value::as_array_mut)
        {
            pins.retain(|v| v != id);
        }
        if serde_json::from_str::<Value>(&before).ok().as_ref() != Some(&after) {
            plan.changes.push(metadata_change(
                home, rel, "library", "", kind, before, after,
            ));
        }
    }
    Ok(plan)
}
fn checksum(plan: &Plan) -> Result<String, AppError> {
    Ok(sha256(
        &serde_json::to_vec(plan).map_err(|_| AppError::operation_failed())?,
    ))
}
pub(crate) fn prepare(home: &Path, id: &str) -> Result<DeletePreview, AppError> {
    recover(home)?;
    let plan = build(home, id)?;
    Ok(DeletePreview {
        resource_id: id.into(),
        checksum: checksum(&plan)?,
        items: plan.items,
    })
}

fn checked_path(home: &Path, id: &str, change: &Change) -> Result<PathBuf, AppError> {
    let n = name(id)?;
    let root = Path::new(&change.root);
    if change.scope == "library" {
        if root != home {
            return Err(AppError::path_out_of_bounds());
        }
        let valid = match change.kind.as_str() {
            "skill" => change.relative == format!(".ageneat/library/skills/{n}"),
            "preset" => change
                .relative
                .strip_prefix(".ageneat/library/presets/")
                .and_then(|s| s.strip_suffix(".json"))
                .is_some_and(|s| {
                    super::preset::preset_relative_path(&format!("preset/{s}")).is_ok()
                }),
            "archive" => change.relative == ".ageneat/library/archive.json",
            "settings" => change.relative == ".ageneat/setting.json",
            _ => false,
        };
        if !valid {
            return Err(AppError::path_out_of_bounds());
        }
    } else {
        let b = boundaries().get(&change.agent).ok_or_else(fail)?;
        let (prefix, lock) = match change.scope.as_str() {
            "project" => {
                if super::project::project_root(home, &change.root)? != root {
                    return Err(fail());
                }
                (
                    b.project_skill_root.as_ref().ok_or_else(fail)?,
                    format!(".ageneat/{}/project-lock.json", b.directory),
                )
            }
            "user" if root == home && b.native_agent => (
                &b.skill_root,
                format!(".ageneat/agents/{}/agent-lock.json", b.directory),
            ),
            "shared" if root == home => {
                (&b.skill_root, b.shared_lock_path.clone().ok_or_else(fail)?)
            }
            _ => return Err(AppError::path_out_of_bounds()),
        };
        if !((change.kind == "skill" && change.relative == format!("{prefix}/{n}"))
            || (change.kind == "lock" && change.relative == lock))
        {
            return Err(AppError::path_out_of_bounds());
        }
    }
    if change.kind == "skill" {
        node(root, &change.relative)
    } else {
        guard(root, &change.relative)
    }
}
fn staged(path: &Path, id: &str) -> Result<PathBuf, AppError> {
    uuid::Uuid::parse_str(id).map_err(|_| AppError::invalid_request())?;
    Ok(path.with_file_name(format!(
        ".ageneat-delete-{id}-{}",
        path.file_name().ok_or_else(fail)?.to_string_lossy()
    )))
}
fn store(home: &Path, journal: &Journal) -> Result<(), AppError> {
    let bytes = serde_json::to_vec(journal).map_err(|_| AppError::operation_failed())?;
    if bytes.len() as u64 > super::constants::MAX_TEXT_FILE_BYTES {
        return Err(fail());
    }
    replace_file_atomically(&guard(home, JOURNAL)?, &bytes)
}
// 未提交事务回滚；提交后只清理隔离区，绝不再次删除原路径。 / Roll back uncommitted work; after commit only purge quarantine.
pub(crate) fn recover(home: &Path) -> Result<(), AppError> {
    let journal_path = guard(home, JOURNAL)?;
    if !journal_path.exists() {
        return Ok(());
    }
    let journal: Journal = serde_json::from_str(&text(&journal_path)?).map_err(|_| fail())?;
    let mut paths = vec![];
    for change in &journal.plan.changes {
        let path = checked_path(home, &journal.plan.resource_id, change)?;
        let stage = staged(&path, &journal.id)?;
        if change.kind == "skill" {
            let stage_fp = fingerprint(&stage)?;
            let same_node = if journal.committed && stage_fp.starts_with("directory:") {
                stage_fp
                    .split(':')
                    .take(3)
                    .eq(change.fingerprint.split(':').take(3))
            } else {
                stage_fp == change.fingerprint
            };
            if stage_fp != "missing" && !same_node {
                return Err(fail());
            }
            if !journal.committed && stage_fp != "missing" && fingerprint(&path)? != "missing" {
                return Err(fail());
            }
        } else if !journal.committed {
            let current = text(&path)?;
            if Some(&current) != change.before.as_ref() && Some(&current) != change.after.as_ref() {
                return Err(fail());
            }
        }
        paths.push((change, path, stage));
    }
    for (change, path, stage) in paths.into_iter().rev() {
        if change.kind == "skill" {
            if fingerprint(&stage)? == "missing" {
                continue;
            }
            if journal.committed {
                if fs::symlink_metadata(&stage)
                    .map_err(|_| fail())?
                    .file_type()
                    .is_symlink()
                {
                    fs::remove_file(&stage)
                } else {
                    fs::remove_dir_all(&stage)
                }
                .map_err(|_| AppError::operation_failed())?;
            } else {
                fs::rename(stage, path).map_err(|_| AppError::operation_failed())?;
            }
        } else if !journal.committed {
            replace_file_atomically(&path, change.before.as_ref().ok_or_else(fail)?.as_bytes())?;
        }
    }
    fs::remove_file(journal_path).map_err(|_| AppError::operation_failed())
}
pub(crate) fn delete(home: &Path, request: &DeleteRequest) -> Result<(), AppError> {
    recover(home)?;
    let plan = build(home, &request.resource_id)?;
    if checksum(&plan)? != request.checksum {
        return Err(fail());
    }
    let mut journal = Journal {
        id: uuid::Uuid::new_v4().to_string(),
        committed: false,
        plan,
    };
    for change in &journal.plan.changes {
        let path = checked_path(home, &journal.plan.resource_id, change)?;
        if change.kind == "skill" && fingerprint(&staged(&path, &journal.id)?)? != "missing" {
            return Err(fail());
        }
    }
    store(home, &journal)?;
    let result = (|| {
        for change in &journal.plan.changes {
            let path = checked_path(home, &journal.plan.resource_id, change)?;
            if change.kind == "skill" {
                if fingerprint(&path)? != change.fingerprint {
                    return Err(fail());
                }
                if change.fingerprint != "missing" {
                    fs::rename(&path, staged(&path, &journal.id)?)
                        .map_err(|_| AppError::operation_failed())?;
                }
            } else {
                if text(&path)? != *change.before.as_ref().ok_or_else(fail)? {
                    return Err(fail());
                }
                replace_file_atomically(&path, change.after.as_ref().ok_or_else(fail)?.as_bytes())?;
            }
        }
        journal.committed = true;
        store(home, &journal)
    })();
    if let Err(error) = result {
        recover(home)?;
        return Err(error);
    }
    recover(home)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    struct Fixture {
        home: PathBuf,
        project: PathBuf,
    }
    fn write(path: &Path, value: Value) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, value.to_string()).unwrap();
    }
    impl Fixture {
        fn new() -> Self {
            let home = std::env::temp_dir().join(format!("skill-delete-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&home).unwrap();
            let home = fs::canonicalize(home).unwrap();
            let project = home.join("work");
            fs::create_dir_all(&project).unwrap();
            let root = home.join(".ageneat/library/skills/demo");
            fs::create_dir_all(&root).unwrap();
            fs::write(
                root.join("SKILL.md"),
                "---\nname: demo\ndescription: Demo\n---\nHello",
            )
            .unwrap();
            write(
                &root.join("resource-meta.json"),
                json!({"resourceId":"skill/demo", "type":"skill", "name":"demo", "description":"Demo"}),
            );
            write(
                &home.join(".ageneat/library/presets/demo.json"),
                json!({"resourceId":"preset/demo", "type":"preset", "agentId":"all", "name":"Demo", "resources":[{"resourceId":"skill/demo"},{"resourceId":"skill/keep"}]}),
            );
            write(
                &home.join(".ageneat/library/archive.json"),
                json!({"entries":{"skill/demo":{"archivedAt":"now"},"skill/keep":{"archivedAt":"now"}}}),
            );
            write(
                &home.join(".ageneat/setting.json"),
                json!({"uiState":{"library":{"pinnedResourceIds":["skill/demo","skill/keep"]}},"keep":true}),
            );
            Self { home, project }
        }
        fn lock(&self, scope: &str, link: bool) -> PathBuf {
            let (root, skill, lock, agent) = match scope {
                "project" => (
                    &self.project,
                    ".claude/skills/demo",
                    ".ageneat/claude/project-lock.json",
                    "claude",
                ),
                "user" => (
                    &self.home,
                    ".claude/skills/demo",
                    ".ageneat/agents/claude/agent-lock.json",
                    "claude",
                ),
                _ => (
                    &self.home,
                    ".agents/skills/demo",
                    ".ageneat/agents/sharedskill/shared-skills-lock.json",
                    "agentsSharedSkills",
                ),
            };
            let path = root.join(skill);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let target = self.home.join(".ageneat/library/skills/demo");
            if link {
                #[cfg(unix)]
                std::os::unix::fs::symlink(&target, &path).unwrap();
            } else {
                fs::create_dir_all(&path).unwrap();
                fs::write(path.join("SKILL.md"), "Locally modified copy").unwrap();
            }
            let mut value = json!({"schemaVersion":"1.0", "agentId":agent,"updatedAt":"now", "resources":[{"resourceId":"skill/demo"},{"resourceId":"skill/keep"}], "outputs":[{"path":skill,"mode":if link {"symlink"}else{"copy"},"target":if link {Some(".ageneat/library/skills/demo".to_string())}else{None},"hash":"old-baseline-not-compared", "ownedKeys":[]},{"path":format!("{}/keep",Path::new(skill).parent().unwrap().to_string_lossy()),"ownedKeys":[]}]});
            if scope == "project" {
                let id = uuid::Uuid::new_v4().to_string();
                write(
                    &self
                        .home
                        .join(format!(".ageneat/projects/{id}/project.json")),
                    json!({"projectId":id,"name":"Work","path":self.project}),
                );
                value["projectId"] = json!(id);
            }
            write(&root.join(lock), value);
            path
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.home);
        }
    }
    #[cfg(unix)]
    #[test]
    fn removes_all_managed_scopes_and_only_target_references() {
        let f = Fixture::new();
        let copy = f.lock("project", false);
        let user = f.lock("user", true);
        let shared = f.lock("shared", true);
        let outside = f.home.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep"), "keep").unwrap();
        std::os::unix::fs::symlink(&outside, copy.join("external")).unwrap();
        let preview = prepare(&f.home, "skill/demo").unwrap();
        assert_eq!(preview.items.len(), 5);
        delete(
            &f.home,
            &DeleteRequest {
                resource_id: "skill/demo".into(),
                checksum: preview.checksum,
            },
        )
        .unwrap();
        for p in [
            copy,
            user,
            shared,
            f.home.join(".ageneat/library/skills/demo"),
        ] {
            assert!(fs::symlink_metadata(p).is_err());
        }
        assert!(outside.join("keep").exists());
        for p in [
            f.home.join(".ageneat/library/presets/demo.json"),
            f.project.join(".ageneat/claude/project-lock.json"),
            f.home.join(".ageneat/agents/claude/agent-lock.json"),
            f.home
                .join(".ageneat/agents/sharedskill/shared-skills-lock.json"),
        ] {
            let value: Value = serde_json::from_str(&text(&p).unwrap()).unwrap();
            assert_eq!(value["resources"], json!([{"resourceId":"skill/keep"}]));
        }
        assert!(super::super::library_archive::read(&f.home)
            .unwrap()
            .entries
            .get("skill/demo")
            .is_none());
        let settings: Value =
            serde_json::from_str(&text(&f.home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(
            settings["uiState"]["library"]["pinnedResourceIds"],
            json!(["skill/keep"])
        );
        assert_eq!(settings["keep"], true);
        assert!(!f.home.join(JOURNAL).exists());
    }
    #[cfg(unix)]
    #[test]
    fn accepts_relative_links_but_rejects_raw_link_changes_after_preview() {
        let f = Fixture::new();
        let path = f.lock("user", true);
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink("../../.ageneat/library/skills/demo", &path).unwrap();
        let preview = prepare(&f.home, "skill/demo").unwrap();
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(f.home.join(".ageneat/library/skills/demo"), &path).unwrap();
        assert!(delete(
            &f.home,
            &DeleteRequest {
                resource_id: "skill/demo".into(),
                checksum: preview.checksum
            }
        )
        .is_err());
        assert!(path.is_symlink());
        assert!(f
            .home
            .join(".ageneat/library/skills/demo/SKILL.md")
            .exists());
        let preview = prepare(&f.home, "skill/demo").unwrap();
        delete(
            &f.home,
            &DeleteRequest {
                resource_id: "skill/demo".into(),
                checksum: preview.checksum,
            },
        )
        .unwrap();
        assert!(fs::symlink_metadata(path).is_err());
    }
    #[test]
    fn changed_references_refuse_delete_without_touching_files() {
        let f = Fixture::new();
        let preview = prepare(&f.home, "skill/demo").unwrap();
        let path = f.home.join(".ageneat/library/presets/demo.json");
        let mut value: Value = serde_json::from_str(&text(&path).unwrap()).unwrap();
        value["name"] = json!("Changed");
        write(&path, value);
        assert!(delete(
            &f.home,
            &DeleteRequest {
                resource_id: "skill/demo".into(),
                checksum: preview.checksum
            }
        )
        .is_err());
        assert!(f
            .home
            .join(".ageneat/library/skills/demo/SKILL.md")
            .exists());
    }
    #[test]
    fn recovers_interrupted_moves_and_metadata_writes() {
        let f = Fixture::new();
        let copy = f.lock("project", false);
        let plan = build(&f.home, "skill/demo").unwrap();
        let journal = Journal {
            id: uuid::Uuid::new_v4().to_string(),
            committed: false,
            plan,
        };
        store(&f.home, &journal).unwrap();
        for c in &journal.plan.changes {
            let path = checked_path(&f.home, "skill/demo", c).unwrap();
            if c.kind == "skill" {
                fs::rename(&path, staged(&path, &journal.id).unwrap()).unwrap();
            } else {
                replace_file_atomically(&path, c.after.as_ref().unwrap().as_bytes()).unwrap();
            }
        }
        recover(&f.home).unwrap();
        assert!(copy.join("SKILL.md").exists());
        assert!(f
            .home
            .join(".ageneat/library/skills/demo/SKILL.md")
            .exists());
        assert_eq!(prepare(&f.home, "skill/demo").unwrap().items.len(), 3);
    }
    #[test]
    fn resumes_committed_cleanup_without_removing_a_new_original() {
        let f = Fixture::new();
        let plan = build(&f.home, "skill/demo").unwrap();
        let journal = Journal {
            id: uuid::Uuid::new_v4().to_string(),
            committed: true,
            plan,
        };
        for c in &journal.plan.changes {
            let path = checked_path(&f.home, "skill/demo", c).unwrap();
            if c.kind == "skill" {
                let quarantine = staged(&path, &journal.id).unwrap();
                fs::rename(&path, &quarantine).unwrap();
                fs::remove_file(quarantine.join("SKILL.md")).unwrap();
                fs::create_dir_all(&path).unwrap();
                fs::write(path.join("new-file"), "keep").unwrap();
            } else {
                replace_file_atomically(&path, c.after.as_ref().unwrap().as_bytes()).unwrap();
            }
        }
        store(&f.home, &journal).unwrap();
        recover(&f.home).unwrap();
        assert!(f
            .home
            .join(".ageneat/library/skills/demo/new-file")
            .exists());
        assert!(!f.home.join(JOURNAL).exists());
    }
    #[test]
    fn refuses_incomplete_lock_inventory_and_pending_operations() {
        let f = Fixture::new();
        f.lock("user", false);
        let pending = f.home.join(".ageneat/agents/claude/operation.json");
        write(&pending, json!({}));
        assert!(prepare(&f.home, "skill/demo").is_err());
        fs::remove_file(pending).unwrap();
        fs::write(
            f.home.join(".ageneat/agents/claude/agent-lock.json"),
            "invalid",
        )
        .unwrap();
        assert!(prepare(&f.home, "skill/demo").is_err());
        assert!(f
            .home
            .join(".ageneat/library/skills/demo/SKILL.md")
            .exists());
    }
    #[cfg(unix)]
    #[test]
    fn rejects_retargeted_links_and_linked_parents() {
        let f = Fixture::new();
        let path = f.lock("user", true);
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&f.project, &path).unwrap();
        assert!(prepare(&f.home, "skill/demo").is_err());
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&f.project, path.parent().unwrap()).unwrap();
        assert!(prepare(&f.home, "skill/demo").is_err());
        assert!(f.home.join(".ageneat/library/skills/demo").exists());
    }
}
