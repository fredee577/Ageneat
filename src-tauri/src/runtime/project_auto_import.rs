use super::*;
pub use super::resource_discovery::{AutoImportRequest, AutoImportCandidate, AutoImportScan};
pub(super) use super::resource_discovery::scan_in;
use super::resource_discovery::{user_scope, validate_import_lock};

pub fn scan(home: &Path, request: &AutoImportRequest) -> Result<AutoImportScan, AppError> { scan_in(home, request, WriteScope::Project) }

// 自动入库仅发布 Library 副本，不写项目、Lock 或原链接。 / Publish Library copies only; never change project files, locks or source links.
pub fn import_resource(home: &Path, path: &str, agent: &str, candidate: &AutoImportCandidate) -> Result<bool, AppError> { import_in(home, path, agent, candidate, WriteScope::Project) }
pub(super) fn import_in(home: &Path, path: &str, agent: &str, candidate: &AutoImportCandidate, scope: WriteScope) -> Result<bool, AppError> {
    let root = scope.root(home, path)?;
    if !["skill", "mcp"].contains(&candidate.kind.as_str()) || candidate.error.is_some() { return Err(AppError::invalid_request()); }
    if scope == WriteScope::User { super::super::resource_policy::ensure_managed(agent, &candidate.kind, &candidate.name)?; }
    let expected = if candidate.kind == "skill" { format!("skill/{}", candidate.name) } else { super::super::resource::mcp_resource_id(&candidate.name, "") };
    if expected != candidate.resource_id { return Err(AppError::invalid_request()); }
    if super::super::auto_import_ignore::read(home)?.contains(&expected) { return Ok(false); }
    let lock_file = read_file(&root, &scope.lock_path(agent)?)?;
    let lock = lock_file.bytes.as_deref().map(|bytes| scope.decode_lock(bytes)).transpose()?;
    validate_import_lock(lock.as_ref(), agent, scope)?;
    if lock.as_ref().is_some_and(|lock| lock.resources.iter().any(|r| r.resource_id == expected) || lock.outputs.iter().any(|output| output.path == candidate.path && (candidate.kind == "skill" || output.entries.iter().any(|entry| entry.resource_id == expected) || output.owned_keys.contains(&candidate.name)))) { return Ok(false); }
    let catalog = read_library_at_home(home)?;
    if catalog.resources.iter().any(|resource| resource.id == expected) { return Ok(false); }
    let boundary = boundary(agent)?;
    let mut skill_source = None;
    let mut connection = None;
    if candidate.kind == "skill" {
        if !is_safe_relative_path(&candidate.name) || candidate.name.contains('/') || !scope.discovery_skill_roots(agent)?.iter().any(|root| candidate.path == format!("{root}/{}", candidate.name)) { return Err(AppError::path_out_of_bounds()); }
        let resolved = skill_read::entity(&root, &candidate.path)?;
        if !resolved.is_dir() || !resolved.join("SKILL.md").is_file() { return Err(failure("invalidSkill", &candidate.path)); }
        skill_source = Some(resolved);
    } else {
        if !boundary.mcp_config_paths.contains(&candidate.path) || !scope.files(agent)?.contains(&candidate.path) { return Err(AppError::path_out_of_bounds()); }
        let file = read_native_file(&root, &candidate.path, agent, scope)?;
        let doc = entry_document(&candidate.path, file.bytes.as_deref())?;
        let value = doc.get(boundary.mcp_config_key.as_deref().ok_or_else(AppError::unsupported)?).and_then(|entries| entries.get(&candidate.name)).filter(|value| value.is_object()).ok_or_else(|| failure("invalidEntry", &candidate.path))?;
        connection = Some(value.clone());
    }
    let source_target = super::super::path_guard::resolve_read_only_path(&root, &candidate.path)?;
    if skill_source.as_ref().is_some_and(|source| source != &source_target) { return Err(failure("sourceChanged", &candidate.path)); }
    let relative = if candidate.kind == "skill" { format!("skills/{}", candidate.name) } else { super::super::resource::mcp_library_path(&candidate.resource_id) };
    let target = guarded_library_path(home, &relative)?;
    if fs::symlink_metadata(&target).is_ok() { return Err(failure("resourceConflict", &relative)); }
    let stage = guarded_library_path(home, &format!(".project-import-{}", uuid::Uuid::new_v4()))?;
    let result = (|| {
        fs::create_dir_all(&stage).map_err(|_| failure("writeFailed", &relative))?;
        let source = serde_json::json!({"observedPath":root.join(&candidate.path).to_string_lossy(),"discoveredBy":agent});
        let metadata = if let Some(entity) = skill_source {
            let parent = entity.parent().ok_or_else(AppError::path_out_of_bounds)?;
            let name = entity.file_name().and_then(|name| name.to_str()).ok_or_else(AppError::invalid_request)?;
            let before = skill_source_hash(parent, name)?;
            copy_skill_tree(&entity, &stage, "")?;
            // 仅保护复制一致性，不与 Library 内容比较。 / Guard copy consistency only, not equality with Library.
            let copied = skill_source_hash(stage.parent().unwrap(), stage.file_name().unwrap().to_str().unwrap())?;
            if before != copied || before != skill_source_hash(parent, name)? { return Err(failure("sourceChanged", &candidate.path)); }
            let (name, description) = super::super::skill::read_skill_frontmatter(&stage.join("SKILL.md")).unwrap_or((candidate.name.clone(), String::new()));
            let checksum = super::super::skill::skill_package_checksum(&stage)?;
            let metrics = super::super::skill::skill_package_metrics(&stage, &name, &description)?;
            serde_json::json!({"schemaVersion":"1.0","resourceId":expected,"type":"skill","name":candidate.name,"description":description,"importOrigin":super::existing::import_origin(scope),"source":source,"spec":{"resourceTotalChecksum":checksum},"metrics":metrics})
        } else {
            let value = connection.unwrap();
            fs::write(stage.join("catalog.json"), b"{\"tools\":[],\"prompts\":[],\"resources\":[]}").map_err(|_| failure("writeFailed", &relative))?;
            serde_json::json!({"schemaVersion":"1.0","resourceId":expected,"type":"mcp","name":candidate.name,"description":"","importOrigin":super::existing::import_origin(scope),"source":source,"spec":{"definitionChecksum":super::super::resource::json_checksum(&value)?,"connection":value}})
        };
        fs::write(stage.join("resource-meta.json"), encode(&metadata)?).map_err(|_| failure("writeFailed", &relative))?;
        fs::create_dir_all(target.parent().unwrap()).map_err(|_| failure("writeFailed", &relative))?;
        if fs::symlink_metadata(&target).is_ok() { return Err(failure("resourceConflict", &relative)); }
        if super::super::path_guard::resolve_read_only_path(&root, &candidate.path)? != source_target { return Err(failure("sourceChanged", &candidate.path)); }
        if candidate.kind == "skill" {
            let current = skill_read::entity(&root, &candidate.path)?;
            let parent = current.parent().ok_or_else(AppError::path_out_of_bounds)?;
            let name = current.file_name().and_then(|value| value.to_str()).ok_or_else(AppError::invalid_request)?;
            if skill_source_hash(parent, name)? != skill_source_hash(stage.parent().unwrap(), stage.file_name().unwrap().to_str().unwrap())? { return Err(failure("sourceChanged", &candidate.path)); }
        } else {
            let current = read_native_file(&root, &candidate.path, agent, scope)?;
            let doc = entry_document(&candidate.path, current.bytes.as_deref())?;
            let key = boundary.mcp_config_key.as_deref().ok_or_else(AppError::unsupported)?;
            if doc.get(key).and_then(|entries| entries.get(&candidate.name)) != metadata.get("spec").and_then(|spec| spec.get("connection")) { return Err(failure("sourceChanged", &candidate.path)); }
        }
        fs::rename(&stage, &target).map_err(|_| failure("writeFailed", &relative))?;
        Ok(true)
    })();
    let _ = fs::remove_dir_all(stage);
    result
}

// 用户入口由后端确定 Home 和作用域，不接受调用方扩大目录边界。 / Resolve Home and scope on the backend to prevent caller-expanded boundaries.
pub fn scan_user(home: &Path, request: &AutoImportRequest) -> Result<AutoImportScan, AppError> {
    if !request.path.is_empty() { return Err(AppError::path_out_of_bounds()); }
    let scope = user_scope(&request.agent_id)?;
    let request = AutoImportRequest { path: fs::canonicalize(home).map_err(|_| AppError::operation_failed())?.to_string_lossy().into_owned(), agent_id: request.agent_id.clone(), skill_root: request.skill_root.clone(), mcp_paths: request.mcp_paths.clone() };
    scan_in(home, &request, scope)
}
pub fn import_user(home: &Path, agent: &str, candidate: &AutoImportCandidate) -> Result<bool, AppError> {
    let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    import_in(home, &root.to_string_lossy(), agent, candidate, user_scope(agent)?)
}
