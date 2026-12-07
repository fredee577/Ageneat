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
const JOURNAL: &str = ".ageneat/tmp/skill-delete.json";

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
    pub configurations: Vec<ConfigurationCheck>,
    pub read_only: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConfigurationCheck {
    root: String,
    agent_id: String,
    check: crate::models::project::ProjectClearCheck,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ConfigurationWrite {
    root: String,
    agent_id: String,
    write: crate::models::project::ProjectClearWrite,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeleteRequest {
    #[serde(default)]
    pub configurations: Vec<ConfigurationWrite>,
    // 未传入时保留偏好；交互删除明确提交勾选值。 / Omission preserves preferences; interactive deletion sends the checkbox value.
    #[serde(default)]
    pub ignore_auto_import: Option<bool>,
    pub resource_id: String,
    pub checksum: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    output: Option<crate::models::project::ProjectOutput>,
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
    read_only: bool,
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
        .strip_prefix("skill/").or_else(|| id.strip_prefix("mcp/")).or_else(|| id.strip_prefix("plugin/"))
        .ok_or_else(AppError::invalid_request)?;
    if n.is_empty()
        || n.contains('\\')
        || n.split('/').any(|part| part.is_empty() || part == "." || part == "..")
        || (!id.starts_with("plugin/") && n.contains('/'))
        || (id.starts_with("plugin/") && n.split('/').count() != 2)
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
        output: None,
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
    let mcp = id.starts_with("mcp/");
    let plugin = id.starts_with("plugin/");
    let directory = if plugin { "plugins" } else if mcp { "mcp" } else { "skills" };
    super::library_instruction::recover_delete(home)?;
    super::preset::recover_pending(home)?;
    let inventory = super::library::discover_library(home)?;
    let resource = inventory
        .catalog
        .resources
        .iter()
        .find(|r| r.id == id)
        .ok_or_else(AppError::not_found)?;
    if resource.kind != if plugin { "plugin" } else if mcp { "mcp" } else { "skill" } || (resource.access == "readOnly" && !mcp && !plugin) {
        return Err(fail());
    }
    let relative = format!(
        ".ageneat/library/{}",
        inventory.path(id)?.ok_or_else(AppError::not_found)?
    );
    if relative != format!(".ageneat/library/{directory}/{n}") {
        return Err(fail());
    }
    let path = guard(home, &relative)?;
    let mut plan = Plan {
        read_only: resource.access == "readOnly",
        resource_id: id.into(),
        items: vec![DeleteItem {
            scope: "library".into(),
            item: "files".into(),
            path: path.to_string_lossy().into(),
        }],
        changes: vec![],
    };
    plan.changes.push(Change {
                output: None,
        root: home.to_string_lossy().into(),
        relative,
        scope: "library".into(),
        agent: String::new(),
        kind: "skill".into(),
        before: None,
        after: None,
        fingerprint: fingerprint(&path)?,
    });
    // 只读资源仅删除 Library 本体，保留所有原生配置及引用。 / Read-only removal preserves native configuration and references.
    if resource.access == "readOnly" { clean_library_metadata(home, id, &mut plan)?; return Ok(plan); }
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
            if let Some(modes) = after.get_mut("skillModes").and_then(Value::as_object_mut) { modes.remove(id); }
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
    let plugin_identity = if plugin {
        let meta: Value = serde_json::from_str(&text(&path.join("resource-meta.json"))?).map_err(|_| fail())?;
        let agent = n.split('/').next().ok_or_else(fail)?;
        let identifier = meta["spec"]["identifier"].as_str().filter(|value| !value.trim().is_empty()).ok_or_else(fail)?;
        super::resource_policy::ensure_managed(agent, "plugin", identifier)?;
        Some((agent.to_owned(), identifier.to_owned()))
    } else { None };
    let mut usage = if let Some((agent, _)) = &plugin_identity { super::resource_usage::read_plugin_projects(home, agent) } else { super::resource_usage::read_skill_locks(home) };
    if usage.incomplete {
        return Err(AppError::precondition_failed().with_reason("skillDeleteIncomplete"));
    }
    // 原生项目配置可能没有 Lock；按完整标识删除，用户级配置不参与。 / Match full identities even without a lock; exclude user configuration.
    if let Some((agent, identifier)) = &plugin_identity {
        for config in &usage.plugin_configs {
            if config.scope != "project" || &config.agent_id != agent { continue; }
            if config.read_failed { return Err(fail()); }
            let Some(file) = &config.file else { continue; };
            let Some(bytes) = &file.bytes else { continue; };
            let boundary = boundaries().get(agent).ok_or_else(fail)?;
            let key = boundary.plugin_config_key.as_ref().ok_or_else(fail)?;
            let document = super::plugin_state::keyed(super::project::entry_document(&file.path, Some(bytes))?, boundary)?;
            let Some(value) = document.get(key).and_then(|group| group.get(identifier)) else { continue; };
            let root = super::project::project_root(home, &config.path)?;
            let config_path = guard(&root, &file.path)?;
            let before = String::from_utf8(bytes.clone()).map_err(|_| fail())?;
            let output = serde_json::from_value(serde_json::json!({"path":file.path,"ownedKeys":[],"entries":[{"resourceId":id,"keyPath":[key,identifier],"value":value}]})).map_err(|_| fail())?;
            plan.items.push(DeleteItem { scope: "project".into(), item: "entry".into(), path: config_path.to_string_lossy().into() });
            plan.changes.push(Change { output: Some(output), root: root.to_string_lossy().into(), relative: file.path.clone(), scope: "project".into(), agent: agent.clone(), kind: "configuration".into(), fingerprint: sha256(before.as_bytes()), before: Some(before), after: None });
        }
    }
    usage
        .locks
        .sort_by(|a, b| (&a.scope, &a.agent_id, &a.path).cmp(&(&b.scope, &b.agent_id, &b.path)));
    let mut seen = BTreeSet::new();
    for location in usage.locks {
        if plugin && (location.scope != "project" || plugin_identity.as_ref().is_none_or(|(agent, _)| agent != &location.agent_id)) { continue; }
        if !plugin && !location.resource_ids.iter().any(|r| r == id) {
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
        if let Some((_, identifier)) = &plugin_identity {
            let referenced = location.resource_ids.iter().any(|resource| resource == id);
            let owned = after["outputs"].as_array().is_some_and(|outputs| outputs.iter().any(|output| {
                boundary.plugin_config_path.as_deref() == output["path"].as_str() &&
                (output["pluginKeys"].as_array().is_some_and(|keys| keys.iter().any(|key| key == identifier)) ||
                 !boundary.mcp_config_paths.iter().any(|path| Some(path.as_str()) == output["path"].as_str()) && output["ownedKeys"].as_array().is_some_and(|keys| keys.iter().any(|key| key == identifier)) ||
                 output["entries"].as_array().is_some_and(|entries| entries.iter().any(|entry| entry["resourceId"] == id)))
            }));
            if !referenced && !owned { continue; }
        }
        let operation = if location.scope == "project" {
            let project_id = after["projectId"].as_str().ok_or_else(fail)?;
            uuid::Uuid::parse_str(project_id).map_err(|_| fail())?;
            format!(".ageneat/tmp/projects/{project_id}/operation.json")
        } else {
            format!(
                ".ageneat/tmp/agents/{}/operation.json",
                Path::new(&lock_rel).parent().unwrap().file_name().unwrap().to_string_lossy()
            )
        };
        if guard(home, &operation)?.exists() {
            return Err(AppError::precondition_failed().with_reason("skillDeleteIncomplete"));
        }

        if let Some((_, identifier)) = &plugin_identity {
            let outputs = after["outputs"].as_array_mut().ok_or_else(fail)?;
            let mut touched = BTreeSet::new();
            for value in outputs.iter_mut() {
                let mut output: crate::models::project::ProjectOutput = serde_json::from_value(value.clone()).map_err(|_| fail())?;
                if !boundary.is_plugin_path(&output.path) { continue; }
                touched.insert(output.path.clone());
                output.entries.retain(|entry| entry.resource_id != id);
                output.plugin_keys.retain(|key| key != identifier);
                if !boundary.mcp_config_paths.contains(&output.path) { output.owned_keys.retain(|key| key != identifier); }
                *value = serde_json::to_value(output).map_err(|_| fail())?;
            }
            outputs.retain(|output| !output["path"].as_str().is_some_and(|path| touched.contains(path)) || output["entries"].as_array().is_some_and(|entries| !entries.is_empty()) || output["ownedKeys"].as_array().is_some_and(|keys| !keys.is_empty()) || output["pluginKeys"].as_array().is_some_and(|keys| !keys.is_empty()) || output.get("hash").is_some_and(|hash| !hash.is_null()));
        } else if mcp {
            if location.scope == "shared" { return Err(fail()); }
            let outputs = after["outputs"].as_array_mut().ok_or_else(fail)?;
            let mut matched = false;
            let mut touched = BTreeSet::new();
            for value in outputs.iter_mut() {
                let mut output: crate::models::project::ProjectOutput = serde_json::from_value(value.clone()).map_err(|_| fail())?;
                let entries: Vec<_> = output.entries.iter().filter(|entry| entry.resource_id == id).cloned().collect();
                if entries.is_empty() { continue; }
                matched = true;
                touched.insert(output.path.clone());
                let owned_names: Vec<_> = entries.iter().filter_map(|entry| entry.key_path.get(1).cloned()).collect();
                if !boundary.mcp_config_paths.contains(&output.path) { return Err(fail()); }
                for entry in &entries {
                    if entry.key_path.len() != 2 || boundary.mcp_config_key.as_ref() != entry.key_path.first() || entry.key_path[1].is_empty() { return Err(fail()); }
                    super::resource_policy::ensure_managed(&location.agent_id, "mcp", &entry.key_path[1])?;
                }
                let config_path = guard(&root, &output.path)?;
                if config_path.exists() && seen.insert(config_path.clone()) {
                    let before = text(&config_path)?;
                    plan.items.push(DeleteItem { scope: location.scope.into(), item: "entry".into(), path: config_path.to_string_lossy().into() });
                    let mut selected = output.clone();
                    selected.entries = entries;
                    selected.owned_keys.clear();
                    selected.plugin_keys.clear();
                    selected.hash = None;
                    plan.changes.push(Change { output: Some(selected), root: root.to_string_lossy().into(), relative: output.path.clone(), scope: location.scope.into(), agent: location.agent_id.clone(), kind: "configuration".into(), fingerprint: sha256(before.as_bytes()), before: Some(before), after: None });
                }
                output.entries.retain(|entry| entry.resource_id != id);
                output.owned_keys.retain(|key| !owned_names.contains(key));
                *value = serde_json::to_value(output).map_err(|_| fail())?;
            }
            if !matched { return Err(fail()); }
            outputs.retain(|output| !output["path"].as_str().is_some_and(|path| touched.contains(path)) || output["entries"].as_array().is_some_and(|entries| !entries.is_empty()) || output["ownedKeys"].as_array().is_some_and(|keys| !keys.is_empty()) || output["pluginKeys"].as_array().is_some_and(|keys| !keys.is_empty()) || output.get("mode").is_some() || output.get("hash").is_some_and(|hash| !hash.is_null()));
        } else {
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
                output: None,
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
        }
        after["resources"]
            .as_array_mut()
            .ok_or_else(fail)?
            .retain(|r| r["resourceId"] != id);
        if plugin && serde_json::from_str::<Value>(&before).ok().as_ref() == Some(&after) { continue; }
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
    clean_library_metadata(home, id, &mut plan)?;
    Ok(plan)
}
fn clean_library_metadata(home: &Path, id: &str, plan: &mut Plan) -> Result<(), AppError> {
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
    Ok(())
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
        read_only: plan.read_only,
        resource_id: id.into(),
        checksum: checksum(&plan)?,
        configurations: plan.changes.iter().filter_map(|change| change.output.as_ref().map(|output| ConfigurationCheck {
            root: change.root.clone(), agent_id: change.agent.clone(),
            check: crate::models::project::ProjectClearCheck { modified_paths: vec![], lock_hash: String::new(), outputs: vec![output.clone()], files: vec![crate::models::project::ProjectFile {
                path: change.relative.clone(), bytes: change.before.as_ref().map(|text| text.as_bytes().to_vec()), hash: Some(change.fingerprint.clone()), content_hash: None, directory: false, target: None, direct_target: None
            }] }
        })).collect(),
        items: plan.items,
    })
}

// Adapter 负责格式化；独立验证只删除清单中的目标配置条目。 / Adapters format documents; independently validate removal of only planned entries.
fn validate_configuration(change: &Change, id: &str, bytes: &[u8]) -> Result<(), AppError> {
    let b = boundaries().get(&change.agent).ok_or_else(fail)?;
    let output = change.output.as_ref().ok_or_else(fail)?;
    let plugin = id.starts_with("plugin/");
    if !(id.starts_with("mcp/") || plugin && change.scope == "project") || output.path != change.relative || output.entries.is_empty() || bytes.len() as u64 > super::constants::MAX_TEXT_FILE_BYTES { return Err(fail()); }
    let mut expected = super::project::entry_document(&change.relative, change.before.as_ref().map(|text| text.as_bytes()))?;
    for entry in &output.entries {
        if entry.resource_id != id || entry.key_path.len() != 2 || (if plugin { b.plugin_config_key.as_ref() } else { b.mcp_config_key.as_ref() }) != entry.key_path.first() || entry.key_path[1].is_empty() { return Err(fail()); }
        super::resource_policy::ensure_managed(&change.agent, if plugin { "plugin" } else { "mcp" }, &entry.key_path[1])?;
        if plugin { super::plugin_state::remove(&mut expected, b, &entry.key_path[1])?; }
        else if let Some(group) = expected.get_mut(&entry.key_path[0]) {
            group.as_object_mut().ok_or_else(fail)?.remove(&entry.key_path[1]);
        }
    }
    if super::project::entry_document(&change.relative, Some(bytes))? != expected { return Err(AppError::invalid_request()); }
    Ok(())
}
fn checked_path(home: &Path, id: &str, change: &Change) -> Result<PathBuf, AppError> {
    let n = name(id)?;
    let root = Path::new(&change.root);
    if change.scope == "library" {
        if root != home {
            return Err(AppError::path_out_of_bounds());
        }
        let valid = match change.kind.as_str() {
            "skill" => change.relative == format!(".ageneat/library/{}/{n}", if id.starts_with("plugin/") { "plugins" } else if id.starts_with("mcp/") { "mcp" } else { "skills" }),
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
        if id.starts_with("plugin/") && (change.scope != "project" || id.split('/').nth(1) != Some(change.agent.as_str()) || change.kind == "skill") { return Err(fail()); }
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
            || (change.kind == "lock" && change.relative == lock)
            || (change.kind == "configuration" && (id.starts_with("mcp/") && b.mcp_config_paths.contains(&change.relative) || id.starts_with("plugin/") && change.scope == "project" && b.is_plugin_path(&change.relative)) && (if change.scope == "project" { &b.project_files } else { &b.user_files }).contains(&change.relative)))
        {
            return Err(AppError::path_out_of_bounds());
        }
    }
    if change.kind == "configuration" {
        if let Some(after) = &change.after { validate_configuration(change, id, after.as_bytes())?; }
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
    let path = guard(home, JOURNAL)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| AppError::operation_failed())?;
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
            let current = if path.exists() { Some(text(&path)?) } else { None };
            if current != change.before && current != change.after {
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
                    crate::platform::remove_directory_symlink(&stage)
                } else {
                    fs::remove_dir_all(&stage)
                }
                .map_err(|_| AppError::operation_failed())?;
            } else {
                fs::rename(stage, path).map_err(|_| AppError::operation_failed())?;
            }
        } else if !journal.committed {
            if let Some(before) = &change.before { replace_file_atomically(&path, before.as_bytes())?; } else if path.exists() { fs::remove_file(&path).map_err(|_| AppError::operation_failed())?; }
        }
    }
    fs::remove_file(journal_path).map_err(|_| AppError::operation_failed())
}
pub(crate) fn delete(home: &Path, request: &DeleteRequest) -> Result<(), AppError> {
    recover(home)?;
    let mut plan = build(home, &request.resource_id)?;
    if checksum(&plan)? != request.checksum {
        return Err(fail());
    }
    let config_count = plan.changes.iter().filter(|change| change.kind == "configuration").count();
    if request.configurations.len() != config_count { return Err(AppError::invalid_request()); }
    for change in plan.changes.iter_mut().filter(|change| change.kind == "configuration") {
        let matches: Vec<_> = request.configurations.iter().filter(|write| write.root == change.root && write.agent_id == change.agent && write.write.path == change.relative).collect();
        if matches.len() != 1 { return Err(AppError::invalid_request()); }
        let write = &matches[0].write;
        if write.expected_hash != change.fingerprint || write.bytes.len() as u64 > super::constants::MAX_TEXT_FILE_BYTES { return Err(fail()); }
        validate_configuration(change, &request.resource_id, &write.bytes)?;
        change.after = Some(String::from_utf8(write.bytes.clone()).map_err(|_| AppError::invalid_request())?);
    }
    if let Some(ignored) = request.ignore_auto_import {
        let rel = super::auto_import_ignore::PATH;
        let path = guard(home, rel)?;
        let existing = plan.changes.iter().position(|change| change.kind == "settings");
        let before = if path.exists() { Some(text(&path)?) } else { None };
        let base = existing.and_then(|index| plan.changes[index].after.as_deref()).or(before.as_deref()).unwrap_or("{}");
        let mut after: Value = serde_json::from_str(base).map_err(|_| fail())?;
        super::auto_import_ignore::update(&mut after, &request.resource_id, ignored)?;
        if let Some(index) = existing { plan.changes[index].after = Some(after.to_string()); }
        else { plan.changes.push(Change { output: None, root: home.to_string_lossy().into(), relative: rel.into(), scope: "library".into(), agent: String::new(), kind: "settings".into(), fingerprint: before.as_deref().map(|text| sha256(text.as_bytes())).unwrap_or_default(), before, after: Some(after.to_string()) }); }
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
                if (if path.exists() { Some(text(&path)?) } else { None }) != change.before {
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

    fn mcp_fixture(agent: &str, scope: &str) -> (Fixture, PathBuf, PathBuf) {
        let f = Fixture::new();
        f.lock(scope, false);
        let root = if scope == "project" { &f.project } else { &f.home };
        let old_lock = if scope == "project" { ".ageneat/claude/project-lock.json" } else { ".ageneat/agents/claude/agent-lock.json" };
        let lock_path = root.join(if scope == "project" { format!(".ageneat/{agent}/project-lock.json") } else { format!(".ageneat/agents/{agent}/agent-lock.json") });
        let mut lock: Value = serde_json::from_slice(&fs::read(root.join(old_lock)).unwrap()).unwrap();
        if agent != "claude" { fs::remove_file(root.join(old_lock)).unwrap(); }
        let config = if agent == "codex" { ".codex/config.toml" } else if scope == "project" { ".mcp.json" } else { ".claude.json" };
        let key = if agent == "codex" { "mcp_servers" } else { "mcpServers" };
        lock["agentId"] = json!(agent);
        lock["resources"] = json!([{"resourceId":"mcp/demo"},{"resourceId":"mcp/keep"}]);
        lock["outputs"] = json!([{"path":config,"ownedKeys":[],"entries":[{"resourceId":"mcp/demo","keyPath":[key,"demo"],"value":{"command":"baseline"}},{"resourceId":"mcp/keep","keyPath":[key,"keep"],"value":{"command":"keep"}}]}]);
        write(&lock_path, lock);
        let config_path = root.join(config);
        fs::create_dir_all(config_path.parent().unwrap()).unwrap();
        fs::write(&config_path, if agent == "codex" { "other=true
[mcp_servers.demo]
command='modified'
[mcp_servers.keep]
command='keep'
" } else { r#"{"other":true,"mcpServers":{"demo":{"command":"modified"},"keep":{"command":"keep"}}}"# }).unwrap();
        write(&f.home.join(".ageneat/library/mcp/demo/resource-meta.json"), json!({"resourceId":"mcp/demo","type":"mcp","name":"demo","spec":{"connection":{"command":"library"}}}));
        write(&f.home.join(".ageneat/library/presets/demo.json"), json!({"resourceId":"preset/demo","type":"preset","name":"Demo","agentId":"all","resources":[{"resourceId":"mcp/demo"},{"resourceId":"mcp/keep"}]}));
        (f, config_path, lock_path)
    }
    fn mcp_request(preview: DeletePreview) -> DeleteRequest {
        let configurations = preview.configurations.into_iter().map(|config| {
            let file = &config.check.files[0];
            let mut value = super::super::project::entry_document(&file.path, file.bytes.as_deref()).unwrap();
            for entry in &config.check.outputs[0].entries { value[&entry.key_path[0]].as_object_mut().unwrap().remove(&entry.key_path[1]); }
            let body = if file.path.ends_with(".toml") { toml::to_string(&value).unwrap() } else { value.to_string() };
            ConfigurationWrite { root: config.root, agent_id: config.agent_id, write: crate::models::project::ProjectClearWrite { path: file.path.clone(), expected_hash: file.hash.clone().unwrap(), bytes: body.into_bytes() } }
        }).collect();
        DeleteRequest { ignore_auto_import: None, resource_id: preview.resource_id, checksum: preview.checksum, configurations }
    }
    fn plugin_fixture(agent: &str) -> (Fixture, PathBuf, PathBuf, String) {
        let (f, _, lock_path) = mcp_fixture(agent, "project");
        let b = boundaries().get(agent).unwrap();
        let path = b.plugin_config_path.as_ref().unwrap();
        let key = b.plugin_config_key.as_ref().unwrap();
        let id = format!("plugin/{agent}/demo");
        let document = json!({"other":true,key:{"demo@market":true,"keep@market":false}});
        let body = if path.ends_with(".toml") { toml::to_string(&document).unwrap() } else { document.to_string() };
        let config = f.project.join(path);
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        fs::write(&config, &body).unwrap();
        let user = f.home.join(path);
        fs::create_dir_all(user.parent().unwrap()).unwrap();
        fs::write(&user, &body).unwrap();
        let mut lock: Value = serde_json::from_slice(&fs::read(&lock_path).unwrap()).unwrap();
        lock["resources"] = json!([{"resourceId":id},{"resourceId":"mcp/keep"}]);
        lock["outputs"] = json!([{"path":path,"ownedKeys":if agent == "claude" {vec!["demo@market","keep@market"]} else {vec![]},"pluginKeys":if agent == "codex" {vec!["demo@market","keep@market"]} else {vec![]}}]);
        write(&lock_path, lock);
        write(&f.home.join(format!(".ageneat/library/plugins/{agent}/demo/resource-meta.json")), json!({"resourceId":id,"type":"plugin","name":"demo","source":{"discoveredBy":agent},"spec":{"identifier":"demo@market","plugin":{}}}));
        write(&f.home.join(".ageneat/library/presets/demo.json"), json!({"resourceId":"preset/demo","type":"preset","name":"Demo","agentId":agent,"resources":[{"resourceId":id},{"resourceId":"mcp/keep"}]}));
        write(&f.home.join("native-plugin/manifest.json"), json!({"name":"demo"}));
        (f, config, lock_path, id)
    }
    #[test]
    fn plugin_delete_preserves_native_and_user_removes_project_and_preset() {
        for agent in ["claude", "codex"] {
            for with_lock in [true, false] {
                let (f, config, lock, id) = plugin_fixture(agent);
                if !with_lock { fs::remove_file(&lock).unwrap(); }
                let b = boundaries().get(agent).unwrap();
                let user = f.home.join(b.plugin_config_path.as_ref().unwrap());
                let before_user = fs::read(&user).unwrap();
                let preview = prepare(&f.home, &id).unwrap();
                assert_eq!(preview.items.len(), 3);
                assert!(!preview.items.iter().any(|item| item.scope == "user"));
                delete(&f.home, &mcp_request(preview)).unwrap();
                assert!(!f.home.join(format!(".ageneat/library/plugins/{agent}/demo")).exists());
                assert_eq!(fs::read(&user).unwrap(), before_user);
                assert!(f.home.join("native-plugin/manifest.json").exists());
                let document = super::super::project::entry_document(b.plugin_config_path.as_ref().unwrap(), Some(&fs::read(config).unwrap())).unwrap();
                assert_eq!(document["other"], true);
                assert!(document[b.plugin_config_key.as_ref().unwrap()].get("demo@market").is_none());
                assert_eq!(document[b.plugin_config_key.as_ref().unwrap()]["keep@market"], false);
                let preset: Value = serde_json::from_slice(&fs::read(f.home.join(".ageneat/library/presets/demo.json")).unwrap()).unwrap();
                assert_eq!(preset["resources"], json!([{"resourceId":"mcp/keep"}]));
                if with_lock {
                    let value: Value = serde_json::from_slice(&fs::read(lock).unwrap()).unwrap();
                    assert_eq!(value["resources"], json!([{"resourceId":"mcp/keep"}]));
                    let keys = if agent == "codex" {"pluginKeys"} else {"ownedKeys"};
                    assert_eq!(value["outputs"][0][keys], json!(["keep@market"]));
                }
            }
        }
    }
    #[test]
    fn plugin_delete_recovers_interrupted_configuration_write() {
        let (f, config, _, id) = plugin_fixture("claude");
        let original = fs::read(&config).unwrap();
        let request = mcp_request(prepare(&f.home, &id).unwrap());
        let mut plan = build(&f.home, &id).unwrap();
        let change = plan.changes.iter_mut().find(|change| change.kind == "configuration").unwrap();
        change.after = Some(String::from_utf8(request.configurations[0].write.bytes.clone()).unwrap());
        let journal = Journal { id: uuid::Uuid::new_v4().to_string(), committed: false, plan };
        store(&f.home, &journal).unwrap();
        let library = f.home.join(".ageneat/library/plugins/claude/demo");
        fs::rename(&library, staged(&library, &journal.id).unwrap()).unwrap();
        fs::write(&config, &request.configurations[0].write.bytes).unwrap();
        recover(&f.home).unwrap();
        assert!(library.exists());
        assert_eq!(fs::read(config).unwrap(), original);
    }

    #[test]
    fn plugin_delete_rejects_stale_overbroad_and_limits_readonly() {
        let (f, config, _, id) = plugin_fixture("codex");
        let mut request = mcp_request(prepare(&f.home, &id).unwrap());
        request.configurations[0].write.bytes = b"".to_vec();
        assert!(delete(&f.home, &request).is_err());
        let request = mcp_request(prepare(&f.home, &id).unwrap());
        fs::write(&config, "other=false").unwrap();
        assert!(delete(&f.home, &request).is_err());
        write(&f.home.join(".ageneat/library/plugins/codex/demo/resource-meta.json"), json!({"resourceId":id,"type":"plugin","name":"demo","source":{"discoveredBy":"codex"},"spec":{"identifier":"browser@openai-bundled","plugin":{}}}));
        let preview = prepare(&f.home, &id).unwrap();
        assert!(preview.read_only);
        assert_eq!(preview.items.len(), 1);
        assert!(preview.configurations.is_empty());
        let config_before = fs::read(&config).unwrap();
        let preset = f.home.join(".ageneat/library/presets/demo.json");
        let preset_before = fs::read(&preset).unwrap();
        let mut request = mcp_request(preview);
        request.ignore_auto_import = Some(true);
        delete(&f.home, &request).unwrap();
        assert_eq!(fs::read(&config).unwrap(), config_before);
        assert_eq!(fs::read(preset).unwrap(), preset_before);
        assert!(super::super::auto_import_ignore::read(&f.home).unwrap().contains(&id));
        assert!(name("plugin/claude/../demo").is_err());
    }

    #[test]
    fn mcp_delete_removes_owned_entries_preserves_files_and_ignores_baseline_changes() {
        for agent in ["claude", "codex"] {
            for scope in ["project", "user"] {
                let (f, config, lock) = mcp_fixture(agent, scope);
                let preview = prepare(&f.home, "mcp/demo").unwrap();
                assert_eq!(preview.items.len(), 3);
                assert!(preview.items.iter().any(|item| item.item == "entry" && item.scope == scope));
                delete(&f.home, &mcp_request(preview)).unwrap();
                assert!(!f.home.join(".ageneat/library/mcp/demo").exists());
                let body = fs::read(&config).unwrap();
                let value = super::super::project::entry_document(config.to_str().unwrap(), Some(&body)).unwrap();
                let key = if agent == "codex" { "mcp_servers" } else { "mcpServers" };
                assert_eq!(value, json!({"other":true,key:{"keep":{"command":"keep"}}}));
                let value: Value = serde_json::from_slice(&fs::read(lock).unwrap()).unwrap();
                assert_eq!(value["resources"], json!([{"resourceId":"mcp/keep"}]));
                assert_eq!(value["outputs"][0]["entries"].as_array().unwrap().len(), 1);
                let preset: Value = serde_json::from_slice(&fs::read(f.home.join(".ageneat/library/presets/demo.json")).unwrap()).unwrap();
                assert_eq!(preset["resources"], json!([{"resourceId":"mcp/keep"}]));
            }
        }
    }
    #[test]
    fn mcp_delete_keeps_empty_config_and_unmanaged_locations() {
        let (f, config, lock) = mcp_fixture("claude", "project");
        let unowned = f.home.join(".claude.json");
        fs::write(&unowned, r#"{"mcpServers":{"demo":{"command":"unmanaged"}}}"#).unwrap();
        let original = fs::read(&unowned).unwrap();
        fs::write(&config, r#"{"mcpServers":{"demo":{"command":"local"}}}"#).unwrap();
        let mut value: Value = serde_json::from_slice(&fs::read(&lock).unwrap()).unwrap();
        value["resources"] = json!([{"resourceId":"mcp/demo"}]);
        value["outputs"][0]["entries"].as_array_mut().unwrap().retain(|entry| entry["resourceId"] == "mcp/demo");
        write(&lock, value);
        let request = mcp_request(prepare(&f.home, "mcp/demo").unwrap());
        delete(&f.home, &request).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&fs::read(config).unwrap()).unwrap(), json!({"mcpServers":{}}));
        assert_eq!(fs::read(unowned).unwrap(), original);
        let value: Value = serde_json::from_slice(&fs::read(lock).unwrap()).unwrap();
        assert_eq!(value["outputs"], json!([]));
    }
    #[test]
    fn mcp_delete_rejects_stale_and_overbroad_writes() {
        let (f, config, _) = mcp_fixture("claude", "user");
        let original = fs::read(&config).unwrap();
        let mut request = mcp_request(prepare(&f.home, "mcp/demo").unwrap());
        request.configurations[0].write.bytes = b"{}".to_vec();
        assert!(delete(&f.home, &request).is_err());
        assert_eq!(fs::read(&config).unwrap(), original);
        let request = mcp_request(prepare(&f.home, "mcp/demo").unwrap());
        fs::write(&config, r#"{"other":false,"mcpServers":{}}"#).unwrap();
        assert!(delete(&f.home, &request).is_err());
        assert!(f.home.join(".ageneat/library/mcp/demo").exists());
    }
    #[test]
    fn mcp_delete_limits_readonly_and_rolls_back_interrupted_changes() {
        let (f, config, _) = mcp_fixture("claude", "user");
        let original = fs::read(&config).unwrap();
        let mut plan = build(&f.home, "mcp/demo").unwrap();
        let native = plan.changes.iter_mut().find(|change| change.kind == "configuration").unwrap();
        native.after = Some(r#"{"other":true,"mcpServers":{"keep":{"command":"keep"}}}"#.into());
        let journal = Journal { id: uuid::Uuid::new_v4().to_string(), committed: false, plan };
        store(&f.home, &journal).unwrap();
        let library = f.home.join(".ageneat/library/mcp/demo");
        fs::rename(&library, staged(&library, &journal.id).unwrap()).unwrap();
        fs::write(&config, journal.plan.changes.iter().find(|change| change.kind == "configuration").unwrap().after.as_ref().unwrap()).unwrap();
        recover(&f.home).unwrap();
        assert!(library.exists());
        assert_eq!(fs::read(&config).unwrap(), original);
        write(&library.join("resource-meta.json"), json!({"resourceId":"mcp/demo","type":"mcp","name":"node_repl","source":{"discoveredBy":"codex"},"spec":{"connection":{"command":"x"}}}));
        let preview = prepare(&f.home, "mcp/demo").unwrap();
        assert!(preview.read_only);
        assert_eq!(preview.items.len(), 1);
        let lock = f.home.join(".ageneat/agents/claude/agent-lock.json");
        let lock_before = fs::read(&lock).unwrap();
        delete(&f.home, &mcp_request(preview)).unwrap();
        assert_eq!(fs::read(config).unwrap(), original);
        assert_eq!(fs::read(lock).unwrap(), lock_before);
        assert!(!library.exists());
    }
    #[test]
    fn delete_preferences_create_clear_and_preserve_unrelated_settings() {
        for ignored in [true, false] {
            let f = Fixture::new();
            let path = f.home.join(".ageneat/setting.json");
            write(&path, json!({"keep":true,"autoImportIgnoredResources":["skill/demo","mcp/demo"]}));
            let preview = prepare(&f.home, "skill/demo").unwrap();
            let request = DeleteRequest { resource_id: preview.resource_id, checksum: preview.checksum, configurations: vec![], ignore_auto_import: Some(ignored) };
            delete(&f.home, &request).unwrap();
            let entries = super::super::auto_import_ignore::read(&f.home).unwrap();
            assert_eq!(entries.contains(&"skill/demo".into()), ignored);
            assert!(entries.contains(&"mcp/demo".into()));
            assert_eq!(serde_json::from_str::<Value>(&text(&path).unwrap()).unwrap()["keep"], true);
        }
        let f = Fixture::new();
        fs::remove_file(f.home.join(".ageneat/setting.json")).unwrap();
        let preview = prepare(&f.home, "skill/demo").unwrap();
        delete(&f.home, &DeleteRequest { resource_id: preview.resource_id, checksum: preview.checksum, configurations: vec![], ignore_auto_import: Some(true) }).unwrap();
        assert_eq!(super::super::auto_import_ignore::read(&f.home).unwrap(), vec!["skill/demo"]);
    }
    #[test]
    fn interrupted_delete_restores_ignore_preferences() {
        let f = Fixture::new();
        let path = f.home.join(".ageneat/setting.json");
        let before = text(&path).unwrap();
        let mut plan = build(&f.home, "skill/demo").unwrap();
        let change = plan.changes.iter_mut().find(|change| change.kind == "settings").unwrap();
        let mut after: Value = serde_json::from_str(change.after.as_ref().unwrap()).unwrap();
        super::super::auto_import_ignore::update(&mut after, "skill/demo", true).unwrap();
        change.after = Some(after.to_string());
        let journal = Journal { id: uuid::Uuid::new_v4().to_string(), committed: false, plan };
        store(&f.home, &journal).unwrap();
        fs::write(&path, after.to_string()).unwrap();
        recover(&f.home).unwrap();
        assert_eq!(text(&path).unwrap(), before);
        assert!(f.home.join(".ageneat/library/skills/demo").exists());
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
        let preset_path = f.home.join(".ageneat/library/presets/demo.json");
        let mut preset: Value = serde_json::from_str(&text(&preset_path).unwrap()).unwrap();
        preset["skillModes"] = json!({"skill/demo":"symlink", "skill/keep":"copy"});
        fs::write(&preset_path, preset.to_string()).unwrap();
        let preview = prepare(&f.home, "skill/demo").unwrap();
        assert_eq!(preview.items.len(), 5);
        delete(
            &f.home,
            &DeleteRequest { ignore_auto_import: None, configurations: vec![],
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
        let preset: Value = serde_json::from_str(&text(&preset_path).unwrap()).unwrap();
        assert_eq!(preset["skillModes"], json!({"skill/keep":"copy"}));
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
            &DeleteRequest { ignore_auto_import: None, configurations: vec![],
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
            &DeleteRequest { ignore_auto_import: None, configurations: vec![],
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
            &DeleteRequest { ignore_auto_import: None, configurations: vec![],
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
        let pending = f.home.join(".ageneat/tmp/agents/claude/operation.json");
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
