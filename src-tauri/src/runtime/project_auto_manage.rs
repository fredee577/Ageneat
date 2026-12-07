use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub path: String,
    pub agent_id: String,
    pub candidates: Vec<ExistingResourceDraft>,
}

// 仅登记匹配的现有资源，不调用原生配置写入或资源复制。 / Register matching existing resources without native writes or copying.
pub fn apply(home: &Path, request: &Request) -> Result<usize, AppError> {
    apply_in(home, request, WriteScope::Project)
}

pub fn apply_user(home: &Path, request: &Request) -> Result<usize, AppError> {
    // 用户与共享范围固定为真实 Home，禁止请求选择任意根目录。 / User/shared roots are fixed to Home, never supplied by the caller.
    if !request.path.is_empty() { return Err(AppError::invalid_request()); }
    let scope = if boundary(&request.agent_id)?.shared_lock_path.is_some() { WriteScope::Shared } else { WriteScope::User };
    let request = Request { path: fs::canonicalize(home).map_err(|_| AppError::operation_failed())?.to_string_lossy().into_owned(), agent_id: request.agent_id.clone(), candidates: request.candidates.clone() };
    apply_in(home, &request, scope)
}

fn apply_in(home: &Path, request: &Request, scope: WriteScope) -> Result<usize, AppError> {
    if !super::super::preferences::read(home)?.auto_manage_project_resources { return Ok(0); }
    if request.candidates.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    if request.candidates.is_empty() { return Ok(0); }
    let root = scope.root(home, &request.path)?;
    if operation_in(home, &root, &request.agent_id, scope)?.is_some() { return Err(failure("pendingOperation", &request.path)); }
    let before = existing::inspect_filtered(home, &request.path, &request.agent_id, scope, true)?;
    let lock_path = scope.lock_path(&request.agent_id)?;
    let lock_file = read_file(&root, &lock_path)?;
    let mut resources = before.lock.as_ref().map(|lock| lock.resources.clone()).unwrap_or_default();
    let mut outputs = before.lock.as_ref().map(|lock| lock.outputs.clone()).unwrap_or_default();
    if outputs.iter().any(|output| !scope.allowed(&request.agent_id, &output.path)) { return Err(AppError::path_out_of_bounds()); }
    let mut added = 0;
    for candidate in &request.candidates {
        if scope != WriteScope::Project && candidate.kind == "plugin" || scope == WriteScope::Shared && candidate.kind != "skill" { return Err(AppError::invalid_request()); }
        if candidate.action != "retain" { return Err(AppError::invalid_request()); }
        if resources.iter().any(|r| r.resource_id == candidate.resource_id) { continue; }
        let resource = before.resources.iter().find(|r| r.resource_id == candidate.resource_id && r.kind == candidate.kind).ok_or_else(AppError::precondition_failed)?;
        let library = resource.files.first().ok_or_else(AppError::precondition_failed)?;
        if candidate.kind == "plugin" {
            adopt_plugin(&root, &request.agent_id, candidate, resource, &mut outputs)?;
            resources.push(crate::models::preset::PresetResourceReference { resource_id: candidate.resource_id.clone(), order: None, version: None });
            added += 1;
            continue;
        }
        let (file, _value) = existing::source(home, &root, &request.agent_id, candidate, scope)?;
        // 基线固定为本次 Library 内容，保留本地差异且继续显示 Modified。 / Pin the current Library baseline while preserving local differences.
        if candidate.kind == "skill" {
            if candidate.path != format!("{}/{}", scope.skill_prefix(&request.agent_id)?, candidate.name) { return Err(AppError::path_out_of_bounds()); }
            if file.content_hash.is_none() || library.hash.is_none() { return Err(AppError::precondition_failed()); }
            if file.target.is_some() && !before.library_linked_skills.contains(&candidate.path) { return Err(AppError::precondition_failed()); }
            if outputs.iter().any(|output| output.path == candidate.path) { return Err(AppError::precondition_failed()); }
            outputs.push(ProjectOutput {
                path: candidate.path.clone(), mode: Some(if file.target.is_some() { SkillWriteMode::Symlink } else { SkillWriteMode::Copy }),
                target: file.target.as_ref().map(|_| library.path.clone()),
                hash: if file.target.is_some() { None } else { library.hash.clone() },
                expected_hash: None, entries: vec![], owned_keys: vec![], plugin_keys: vec![],
            });
        } else if candidate.kind == "mcp" {
            let metadata: serde_json::Value = serde_json::from_slice(library.bytes.as_deref().ok_or_else(AppError::precondition_failed)?).map_err(|_| AppError::invalid_request())?;
            let connection = metadata.get("spec").and_then(|v| v.get("connection")).ok_or_else(AppError::precondition_failed)?;
            if !connection.is_object() || metadata.get("name").and_then(|v| v.as_str()) != Some(candidate.name.as_str()) { return Err(AppError::precondition_failed()); }
            let key = boundary(&request.agent_id)?.mcp_config_key.as_ref().ok_or_else(AppError::unsupported)?.clone();
            let key_path = vec![key, candidate.name.clone()];
            let index = outputs.iter().position(|output| output.path == candidate.path);
            let index = if let Some(index) = index { index } else {
                outputs.push(ProjectOutput { path: candidate.path.clone(), mode: None, target: None, hash: None, expected_hash: None, entries: vec![], owned_keys: vec![], plugin_keys: vec![] });
                outputs.len() - 1
            };
            let output = &mut outputs[index];
            if output.entries.iter().any(|entry| entry.key_path == key_path) || output.owned_keys.contains(&candidate.name) { return Err(AppError::precondition_failed()); }
            output.entries.push(ConfigurationEntryBaseline { resource_id: candidate.resource_id.clone(), key_path, value: connection.clone() });
            output.owned_keys.push(candidate.name.clone());
        } else { return Err(AppError::invalid_request()); }
        resources.push(crate::models::preset::PresetResourceReference { resource_id: candidate.resource_id.clone(), order: None, version: None });
        added += 1;
    }
    if added == 0 { return Ok(0); }
    // 写入前重查实体、Library 和 Lock；全局写锁由命令层持有。 / Recheck sources, Library and lock while the command holds the global write lock.
    if encode(&before)? != encode(&existing::inspect_filtered(home, &request.path, &request.agent_id, scope, true)?)? || read_file(&root, &lock_path)?.hash != lock_file.hash {
        return Err(failure("previewExpired", &request.path));
    }
    if !super::super::preferences::read(home)?.auto_manage_project_resources { return Ok(0); }
    let info = scope.identity(home, &root, &request.agent_id, true)?.ok_or_else(AppError::precondition_failed)?;
    let mut lock = before.lock.unwrap_or(ProjectLock { api_configuration: None,
        schema_version: "1.0".into(), project_id: info.project_id.clone(), agent_id: request.agent_id.clone(), updated_at: String::new(),
        resources: vec![], outputs: vec![], git_ignore_mode: None, git_ignore_entries: vec![],
    });
    if lock.project_id != info.project_id || lock.agent_id != request.agent_id { return Err(AppError::precondition_failed()); }
    lock.resources = resources;
    lock.outputs = outputs;
    lock.updated_at = chrono::Utc::now().to_rfc3339();
    let mut temporary_backup = None;
    if let Some(bytes) = lock_file.bytes.as_ref() {
        let backup = format!(".ageneat/tmp/project-auto-manage/{}/project-lock.json", uuid::Uuid::new_v4());
        store(home, &backup, bytes)?;
        if read_file(home, &backup)?.bytes.as_ref() != Some(bytes) { return Err(AppError::precondition_failed()); }
        temporary_backup = Some(backup);
    }
    if read_file(&root, &lock_path)?.hash != lock_file.hash { return Err(failure("previewExpired", &request.path)); }
    let bytes = scope.encode_lock(&lock)?;
    if lock_file.bytes.is_some() { store(&root, &lock_path, &bytes)?; }
    else {
        let path = guard(&root, &lock_path)?;
        fs::create_dir_all(path.parent().unwrap()).map_err(|_| AppError::operation_failed())?;
        let path = guard(&root, &lock_path)?;
        super::super::filesystem::write_file_if_absent(&path, &bytes)?;
        sync_parent(&path)?;
    }
    if read_file(&root, &lock_path)?.bytes.as_ref() != Some(&bytes) { return Err(failure("previewExpired", &request.path)); }
    if let Some(backup) = temporary_backup {
        let path = guard(home, &backup)?;
        let _ = fs::remove_file(&path);
        let _ = fs::remove_dir(path.parent().unwrap());
    }
    Ok(added)
}

// 按原生完整标识登记归属，保持启用状态及配置内容。 / Adopt full native identities without changing state or configuration.
fn adopt_plugin(root: &Path, agent: &str, candidate: &ExistingResourceDraft, resource: &ProjectResource, outputs: &mut Vec<ProjectOutput>) -> Result<(), AppError> {
    let rules = boundary(agent)?;

    if !rules.is_plugin_path(&candidate.path) || !candidate.resource_id.starts_with(&format!("plugin/{agent}/"))
        || candidate.name.is_empty() || candidate.name.len() > 2048 || candidate.content_hash.is_some() { return Err(AppError::invalid_request()); }
    let metadata = resource.files.iter().find(|file| file.path == "resource-meta.json").and_then(|file| file.bytes.as_deref()).ok_or_else(AppError::precondition_failed)?;
    let metadata: serde_json::Value = serde_json::from_slice(metadata).map_err(|_| AppError::invalid_request())?;
    if metadata.get("spec").and_then(|spec| spec.get("identifier")).and_then(|value| value.as_str()) != Some(&candidate.name) { return Err(AppError::precondition_failed()); }
    let file = read_file(root, &candidate.path)?;
    if file.hash.as_deref() != Some(&candidate.expected_hash) { return Err(failure("previewExpired", &candidate.path)); }
    let document = crate::runtime::plugin_state::keyed(entry_document(&candidate.path, file.bytes.as_deref())?, rules)?;
    let key = rules.plugin_config_key.as_deref().ok_or_else(AppError::unsupported)?;
    let mut state = document.get(key).and_then(|group| group.get(&candidate.name)).ok_or_else(AppError::precondition_failed)?;
    for field in &rules.plugin_enabled_path { state = state.get(field).ok_or_else(AppError::precondition_failed)?; }
    if rules.plugin_state_strategy.as_deref() != Some("resourceFilters") && !state.is_boolean() { return Err(AppError::precondition_failed()); }
    let index = if let Some(index) = outputs.iter().position(|output| output.path == candidate.path) { index } else {
        outputs.push(ProjectOutput { path: candidate.path.clone(), mode: None, target: None, hash: None, expected_hash: None, entries: vec![], owned_keys: vec![], plugin_keys: vec![] });
        outputs.len() - 1
    };
    let output = &mut outputs[index];
    let keys = if rules.mcp_config_paths.contains(&candidate.path) { &mut output.plugin_keys } else { &mut output.owned_keys };
    if keys.contains(&candidate.name) { return Err(AppError::precondition_failed()); }
    keys.push(candidate.name.clone());
    Ok(())
}

// 自动纳管独立入口，用户与共享目录仍由后端限定。 / Dedicated maintenance inspection with backend-owned user/shared roots.
pub fn inspect(home: &Path, path: &str, agent: &str, user_scope: bool) -> Result<ProjectResourceInspection, AppError> {
    if !user_scope { return existing::inspect_filtered(home, path, agent, WriteScope::Project, true); }
    if !path.is_empty() { return Err(AppError::path_out_of_bounds()); }
    let scope = if boundary(agent)?.shared_lock_path.is_some() { WriteScope::Shared } else { WriteScope::User };
    let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    existing::inspect_filtered(home, &root.to_string_lossy(), agent, scope, true)
}
