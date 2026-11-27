use super::*;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Candidate { pub name: String, pub path: String, pub expected_target: String, pub expected_link: String }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request { pub path: String, pub agent_id: String, pub user_scope: bool, pub candidates: Vec<Candidate> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed { pub direct_target: String, pub path: String, pub target: String, pub resolved_path: String, pub link_target: String }

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Journal { token: String, path: String, old_link: String, new_link: String, before: Option<Vec<u8>>, after: Option<Vec<u8>> }

fn journal_path(root: &Path, scope: WriteScope, agent: &str) -> Result<String, AppError> {
    let key = super::super::filesystem::sha256_path_component(format!("{}:{}", root.display(), scope.lock_path(agent)?).as_bytes());
    Ok(format!(".ageneat/tmp/auto-relink/{key}.json"))
}

fn valid_entry(scope: WriteScope, agent: &str, path: &str) -> bool {
    scope.is_skill(agent, path) && scope.writable(agent, path)
}
fn raw_link(path: &Path) -> Option<String> {
    let node = link_inspection::inspect_node(path).ok().filter(|node| node.is_symlink())?;
    node.raw_target().ok().map(|value| value.to_string_lossy().into_owned())
}
fn hash_entity(path: &Path) -> Result<String, AppError> {
    if !path.join("SKILL.md").is_file() { return Err(AppError::precondition_failed()); }
    skill_source_hash(path.parent().ok_or_else(AppError::path_out_of_bounds)?, path.file_name().and_then(|name| name.to_str()).ok_or_else(AppError::invalid_request)?)?.ok_or_else(AppError::precondition_failed)
}
fn cached_hash(path: &Path, cache: &mut BTreeMap<PathBuf, Option<String>>) -> Result<String, AppError> {
    if !cache.contains_key(path) { cache.insert(path.to_path_buf(), hash_entity(path).ok()); }
    cache.get(path).unwrap().clone().ok_or_else(AppError::precondition_failed)
}
fn stage_paths(root: &Path, journal: &Journal) -> Result<(PathBuf, PathBuf, PathBuf), AppError> {
    uuid::Uuid::parse_str(&journal.token).map_err(|_| AppError::invalid_request())?;
    let leaf = skill_leaf(root, &journal.path)?;
    let parent = leaf.parent().ok_or_else(AppError::path_out_of_bounds)?;
    Ok((leaf.clone(), parent.join(format!(".ageneat-relink-{}-old", journal.token)), parent.join(format!(".ageneat-relink-{}-new", journal.token))))
}
fn changed(home: &Path, root: &Path, path: &str) -> Result<Changed, AppError> {
    let leaf = skill_leaf(root, path)?;
    let resolved = link_inspection::resolve_target(&leaf).map_err(|_| AppError::operation_failed())?;
    Ok(Changed { direct_target: skill_target_label(home, &link_inspection::inspect_node(&leaf).and_then(|node| node.direct_target()).map_err(|_| AppError::operation_failed())?), path: path.into(), target: skill_target_label(home, &resolved), resolved_path: resolved.to_string_lossy().into_owned(), link_target: raw_link(&leaf).ok_or_else(AppError::precondition_failed)? })
}

// 日志只恢复本次链接节点及对应 Lock；从不删除或修改链接目标。 / Recover only link nodes and their lock, never linked directories.
fn recover(home: &Path, root: &Path, agent: &str, scope: WriteScope) -> Result<Option<Changed>, AppError> {
    let relative = journal_path(root, scope, agent)?;
    let file = read_file(home, &relative)?;
    let Some(bytes) = file.bytes else { return Ok(None) };
    let journal: Journal = serde_json::from_slice(&bytes).map_err(|_| AppError::invalid_request())?;
    if !valid_entry(scope, agent, &journal.path) { return Err(AppError::path_out_of_bounds()); }
    let name = journal.path.rsplit('/').next().unwrap();
    let expected = guarded_library_path(home, &format!("skills/{name}"))?;
    if Path::new(&journal.new_link) != expected { return Err(AppError::path_out_of_bounds()); }
    for bytes in [&journal.before, &journal.after].into_iter().flatten() {
        let lock = scope.decode_lock(bytes)?;
        if lock.agent_id != agent || lock.schema_version != "1.0" || lock.outputs.iter().any(|output| !scope.allowed(agent, &output.path)) { return Err(AppError::precondition_failed()); }
    }
    let expected_after = next_lock(scope, agent, &journal.path, name, &format!(".ageneat/library/skills/{name}"), &journal.before)?;
    match (&expected_after, &journal.after) {
        (None, None) => {},
        (Some(expected), Some(actual)) => {
            let mut expected = scope.decode_lock(expected)?;
            let actual = scope.decode_lock(actual)?;
            expected.updated_at = actual.updated_at.clone();
            if encode(&expected)? != encode(&actual)? { return Err(AppError::precondition_failed()); }
        },
        _ => return Err(AppError::precondition_failed()),
    }
    let (leaf, backup, stage) = stage_paths(root, &journal)?;
    let lock_path = scope.lock_path(agent)?;
    let current = read_file(root, &lock_path)?.bytes;
    if current != journal.before && current != journal.after { return Err(failure("previewExpired", &lock_path)); }
    let committed = raw_link(&leaf).as_deref() == Some(&journal.new_link) && current == journal.after;
    if !committed {
        if fs::symlink_metadata(&backup).is_ok() {
            if raw_link(&backup).as_deref() != Some(&journal.old_link) { return Err(AppError::precondition_failed()); }
            if fs::symlink_metadata(&leaf).is_ok() {
                if raw_link(&leaf).as_deref() != Some(&journal.new_link) { return Err(failure("previewExpired", &journal.path)); }
                crate::platform::remove_directory_symlink(&leaf).map_err(|_| AppError::operation_failed())?;
            }
            fs::rename(&backup, &leaf).map_err(|_| AppError::operation_failed())?;
        } else if raw_link(&leaf).as_deref() != Some(&journal.old_link) { return Err(failure("previewExpired", &journal.path)); }
        if current != journal.before {
            match &journal.before { Some(bytes) => store(root, &lock_path, bytes)?, None => return Err(AppError::precondition_failed()) }
        }
    }
    for (path, target) in [(&backup, &journal.old_link), (&stage, &journal.new_link)] {
        if fs::symlink_metadata(path).is_ok() {
            if raw_link(path).as_deref() != Some(target) { return Err(AppError::precondition_failed()); }
            crate::platform::remove_directory_symlink(path).map_err(|_| AppError::operation_failed())?;
        }
    }
    sync_parent(&leaf)?;
    fs::remove_file(guard(home, &relative)?).map_err(|_| AppError::operation_failed())?;
    sync_parent(&guard(home, &relative)?)?;
    Ok(Some(changed(home, root, &journal.path)?))
}

fn next_lock(scope: WriteScope, agent: &str, path: &str, name: &str, target: &str, before: &Option<Vec<u8>>) -> Result<Option<Vec<u8>>, AppError> {
    let Some(bytes) = before else { return Ok(None) };
    let mut lock = scope.decode_lock(bytes)?;
    if lock.agent_id != agent || lock.schema_version != "1.0" || lock.outputs.iter().any(|output| !scope.allowed(agent, &output.path)) { return Err(AppError::precondition_failed()); }
    let owned = lock.resources.iter().any(|resource| resource.resource_id == format!("skill/{name}"));
    let output = lock.outputs.iter_mut().find(|output| output.path == path);
    match (owned, output) {
        (false, None) => return Ok(Some(bytes.clone())),
        (true, Some(output)) if output.mode == Some(SkillWriteMode::Symlink) && output.entries.is_empty() && output.owned_keys.is_empty() && output.plugin_keys.is_empty() => {
            output.target = Some(target.into()); output.hash = None; output.expected_hash = None;
        },
        _ => return Err(AppError::precondition_failed()),
    }
    lock.updated_at = chrono::Utc::now().to_rfc3339();
    scope.encode_lock(&lock).map(Some)
}

pub fn apply(home: &Path, request: &Request) -> Result<Vec<Changed>, AppError> {
    if !super::super::preferences::read(home)?.auto_relink_skills { return Ok(vec![]); }
    if request.candidates.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    let scope = if request.user_scope {
        if !request.path.is_empty() { return Err(AppError::path_out_of_bounds()); }
        resource_discovery::user_scope(&request.agent_id)?
    } else { WriteScope::Project };
    let root = if request.user_scope { fs::canonicalize(home).map_err(|_| AppError::operation_failed())? } else { scope.root(home, &request.path)? };
    if operation_in(home, &root, &request.agent_id, scope)?.is_some() { return Err(failure("pendingOperation", &request.path)); }
    let mut changes = vec![];
    if let Some(recovered) = recover(home, &root, &request.agent_id, scope)? { changes.push(recovered); }
    if request.candidates.is_empty() { return Ok(changes); }
    let catalog = read_library_at_home(home)?;
    let mut hashes = BTreeMap::new();
    let mut seen = BTreeSet::new();
    for candidate in &request.candidates {
        if !super::super::preferences::read(home)?.auto_relink_skills { break; }
        if !is_safe_relative_path(&candidate.name) || candidate.name.contains('/') || candidate.name.starts_with('.') || !is_safe_relative_path(&candidate.path) { return Err(AppError::path_out_of_bounds()); }
        if !seen.insert(candidate.path.clone()) || !valid_entry(scope, &request.agent_id, &candidate.path) || candidate.path.rsplit('/').next() != Some(candidate.name.as_str()) { continue; }
        if super::super::resource_policy::ensure_managed(&request.agent_id, "skill", &candidate.name).is_err() { continue; }
        let id = format!("skill/{}", candidate.name);
        let Some(library) = catalog.resources.iter().find(|resource| resource.id == id && resource.kind == "skill" && resource.access != "readOnly") else { continue };
        let expected_relative = format!("skills/{}", candidate.name);
        if library.path != format!("~/.ageneat/library/{expected_relative}") { continue; }
        let Ok(destination) = guarded_library_path(home, &expected_relative) else { continue };
        let Ok(library_real) = fs::canonicalize(&destination) else { continue };
        let Ok(leaf) = skill_leaf(&root, &candidate.path) else { continue };
        let Ok(node) = link_inspection::inspect_node(&leaf) else { continue };
        if !node.is_symlink() || node.raw_target().ok().map(|raw| raw.to_string_lossy().into_owned()).as_deref() != Some(&candidate.expected_link) { continue; }
        let Ok(source) = node.resolved_target() else { continue };
        if node.direct_target().ok().as_ref() == Some(&destination) { continue; }
        if skill_target_label(home, &source) != candidate.expected_target { continue; }
        let (Ok(source_hash), Ok(library_hash)) = (cached_hash(&source, &mut hashes), cached_hash(&library_real, &mut hashes)) else { continue };
        if source_hash != library_hash { continue; }
        let lock_path = scope.lock_path(&request.agent_id)?;
        let before = read_file(&root, &lock_path)?.bytes;
        let target = format!(".ageneat/library/{expected_relative}");
        let Ok(after) = next_lock(scope, &request.agent_id, &candidate.path, &candidate.name, &target, &before) else { continue };
        // 执行前独立复核，不使用候选检查缓存替代安全校验。 / Recheck independently before mutation; candidate caches are not execution validation.
        if skill_leaf(&root, &candidate.path)? != leaf || raw_link(&leaf).as_deref() != Some(&candidate.expected_link)
            || guarded_library_path(home, &expected_relative).ok().as_ref() != Some(&destination)
            || fs::canonicalize(&leaf).ok().as_ref() != Some(&source) || fs::canonicalize(&destination).ok().as_ref() != Some(&library_real)
            || hash_entity(&source).ok().as_ref() != Some(&source_hash) || hash_entity(&library_real).ok().as_ref() != Some(&library_hash)
            || read_file(&root, &lock_path)?.bytes != before { continue; }
        let journal = Journal { token: uuid::Uuid::new_v4().to_string(), path: candidate.path.clone(), old_link: candidate.expected_link.clone(), new_link: destination.to_string_lossy().into_owned(), before, after };
        let relative = journal_path(&root, scope, &request.agent_id)?;
        store(home, &relative, &encode(&journal)?)?;
        let (_, backup, stage) = stage_paths(&root, &journal)?;
        let execution = (|| {
            crate::platform::create_directory_symlink(&destination, &stage).map_err(|_| AppError::operation_failed())?;
            if skill_leaf(&root, &candidate.path)? != leaf || raw_link(&leaf).as_deref() != Some(&journal.old_link) || read_file(&root, &lock_path)?.bytes != journal.before { return Err(AppError::precondition_failed()); }
            fs::rename(&leaf, &backup).map_err(|_| AppError::operation_failed())?;
            // 禁止覆盖发现后并发创建的节点。 / Never overwrite a concurrently created entry.
            crate::platform::publish_directory(&stage, &leaf).map_err(|_| AppError::operation_failed())?;
            sync_parent(&leaf)?;
            if journal.after != journal.before {
                if read_file(&root, &lock_path)?.bytes != journal.before { return Err(AppError::precondition_failed()); }
                store(&root, &lock_path, journal.after.as_deref().ok_or_else(AppError::precondition_failed)?)?;
            }
            Ok::<(), AppError>(())
        })();
        let recovered = recover(home, &root, &request.agent_id, scope)?;
        execution?;
        if let Some(value) = recovered { changes.push(value); }
    }
    Ok(changes)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn interrupted_relink_recovers_link_and_lock_together() {
        for step in 0..4 {
            let home = std::env::temp_dir().join(format!("ageneat-relink-recovery-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&home).unwrap();
            let home = fs::canonicalize(home).unwrap();
            let root = home.join("project");
            let relative = ".claude/skills/demo";
            fs::create_dir_all(root.join(".claude/skills")).unwrap();
            let old = home.join("external");
            let new = home.join(".ageneat/library/skills/demo");
            for folder in [&old, &new] { fs::create_dir_all(folder).unwrap(); fs::write(folder.join("SKILL.md"), "same").unwrap(); }
            let leaf = root.join(relative);
            crate::platform::create_directory_symlink(&old, &leaf).unwrap();
            let lock = ProjectLock { api_configuration: None, schema_version: "1.0".into(), project_id: "project".into(), agent_id: "claude".into(), updated_at: "old".into(), resources: vec![crate::models::preset::PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }], outputs: vec![ProjectOutput { path: relative.into(), mode: Some(SkillWriteMode::Symlink), target: Some(old.to_string_lossy().into_owned()), hash: None, expected_hash: None, entries: vec![], owned_keys: vec![], plugin_keys: vec![] }], git_ignore_mode: None, git_ignore_entries: vec![] };
            let before = Some(encode(&lock).unwrap());
            let after = next_lock(WriteScope::Project, "claude", relative, "demo", ".ageneat/library/skills/demo", &before).unwrap();
            let journal = Journal { token: uuid::Uuid::new_v4().to_string(), path: relative.into(), old_link: old.to_string_lossy().into_owned(), new_link: new.to_string_lossy().into_owned(), before: before.clone(), after: after.clone() };
            let lock_path = WriteScope::Project.lock_path("claude").unwrap();
            store(&root, &lock_path, before.as_ref().unwrap()).unwrap();
            store(&home, &journal_path(&root, WriteScope::Project, "claude").unwrap(), &encode(&journal).unwrap()).unwrap();
            let (_, backup, stage) = stage_paths(&root, &journal).unwrap();
            crate::platform::create_directory_symlink(&new, &stage).unwrap();
            if step >= 1 { fs::rename(&leaf, &backup).unwrap(); }
            if step >= 2 { fs::rename(&stage, &leaf).unwrap(); }
            if step >= 3 { store(&root, &lock_path, after.as_ref().unwrap()).unwrap(); }
            assert!(recover(&home, &root, "claude", WriteScope::Project).unwrap().is_some());
            assert_eq!(fs::read_link(&leaf).unwrap(), if step == 3 { new.clone() } else { old.clone() });
            assert_eq!(read_file(&root, &lock_path).unwrap().bytes, if step == 3 { after } else { before });
            assert!(old.join("SKILL.md").exists()); assert!(new.join("SKILL.md").exists());
            assert!(recover(&home, &root, "claude", WriteScope::Project).unwrap().is_none());
            fs::remove_dir_all(home).unwrap();
        }
    }
    #[test]
    fn candidate_hash_cache_reads_each_real_directory_once() {
        let folder = std::env::temp_dir().join(format!("ageneat-relink-hash-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        let folder = fs::canonicalize(folder).unwrap();
        fs::write(folder.join("SKILL.md"), "original").unwrap();
        let mut cache = BTreeMap::new();
        let first = cached_hash(&folder, &mut cache).unwrap();
        fs::write(folder.join("SKILL.md"), "changed").unwrap();
        assert_eq!(cached_hash(&folder, &mut cache).unwrap(), first);
        assert_eq!(cache.len(), 1);
        assert_ne!(hash_entity(&folder).unwrap(), first);
        fs::remove_dir_all(folder).unwrap();
    }
}
