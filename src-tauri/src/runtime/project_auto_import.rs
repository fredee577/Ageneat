use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutoImportRequest { pub path: String, pub agent_id: String, pub skill_root: String, pub mcp_paths: Vec<String> }
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutoImportCandidate { pub kind: String, pub name: String, pub path: String, pub resource_id: String, #[serde(default, skip_serializing_if = "Option::is_none")] pub target: Option<String>, #[serde(skip_serializing_if = "Option::is_none")] pub error: Option<String> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoImportIssue { pub kind: String, pub path: String, pub reason: String }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoImportScan { pub skills: Vec<AutoImportCandidate>, pub files: Vec<ProjectFile>, pub issues: Vec<AutoImportIssue> }
fn io_reason(error: &std::io::Error) -> &'static str {
    match error.kind() { std::io::ErrorKind::NotFound => "sourceMissing", std::io::ErrorKind::PermissionDenied => "permissionDenied", std::io::ErrorKind::NotADirectory => "notDirectory", _ => "readFailed" }
}
fn issue(kind: &str, path: &str, reason: &str) -> AutoImportIssue { AutoImportIssue { kind: kind.into(), path: path.into(), reason: reason.into() } }
pub fn scan(home: &Path, request: &AutoImportRequest) -> Result<AutoImportScan, AppError> { scan_in(home, request, WriteScope::Project) }
pub(super) fn scan_in(home: &Path, request: &AutoImportRequest, scope: WriteScope) -> Result<AutoImportScan, AppError> {
    let meta = fs::metadata(&request.path).map_err(|error| failure(io_reason(&error), &request.path))?;
    if !meta.is_dir() { return Err(failure("notDirectory", &request.path)); }
    let root = scope.root(home, &request.path)?;
    let boundary = boundary(&request.agent_id)?;
    let allowed_files = scope.files(&request.agent_id)?;
    if request.mcp_paths.len() > boundary.mcp_config_paths.len() || request.skill_root != scope.skill_prefix(&request.agent_id)? || request.mcp_paths.iter().any(|path| !boundary.mcp_config_paths.contains(path) || !allowed_files.contains(path)) { return Err(AppError::path_out_of_bounds()); }
    let mut result = AutoImportScan { skills: vec![], files: vec![], issues: vec![] };
    for skill_root in scope.discovery_skill_roots(&request.agent_id)? {
        let directory = match guard(&root, skill_root) { Ok(path) => Some(path), Err(error) => { result.issues.push(issue("skill", skill_root, error.params.get("reason").and_then(serde_json::Value::as_str).unwrap_or("readFailed"))); None } };
        if let Some(directory) = directory {
            match fs::metadata(&directory) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
                Err(error) => result.issues.push(issue("skill", skill_root, io_reason(&error))),
                Ok(meta) if !meta.is_dir() => result.issues.push(issue("skill", skill_root, "notDirectory")),
                Ok(_) => match fs::read_dir(&directory) {
                    Err(error) => result.issues.push(issue("skill", skill_root, io_reason(&error))),
                    Ok(entries) => for entry in entries {
                        if result.skills.len() >= MAX_FILES { result.issues.push(issue("skill", skill_root, "tooManyResources")); break; }
                        let entry = match entry { Ok(entry) => entry, Err(error) => { result.issues.push(issue("skill", skill_root, io_reason(&error))); continue; } };
                        let name = entry.file_name().to_string_lossy().into_owned();
                        if name.starts_with('.') { continue; }
                        let path = format!("{}/{name}", skill_root);
                        let link = fs::symlink_metadata(entry.path()).is_ok_and(|meta| meta.file_type().is_symlink());
                        let mut error = match fs::metadata(entry.path()) {
                            Err(error) => Some(io_reason(&error).to_owned()),
                            Ok(meta) if !meta.is_dir() => if link { Some("notDirectory".into()) } else { continue },
                            Ok(_) => match fs::File::open(entry.path().join("SKILL.md")) {
                                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                                Err(error) => Some(io_reason(&error).into()),
                                Ok(file) => if file.metadata().is_ok_and(|meta| meta.is_file()) { None } else { Some("invalidSkill".into()) },
                            },
                        };
                        let target = if link {
                            match resolved_skill_target(home, &entry.path()) {
                                Ok(target) => Some(target),
                                Err(reason) => { if error.is_none() { error = Some(io_reason(&reason).into()); } None },
                            }
                        } else { None };
                        result.skills.push(AutoImportCandidate { kind: "skill".into(), resource_id: format!("skill/{name}"), name, path, error, target });
                    }
                }
            }
        }
    }
    for path in &request.mcp_paths {
        let read = (|| {
            let absolute = guard(&root, path)?;
            let metadata = match fs::metadata(&absolute) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(error) => return Err(failure(io_reason(&error), path)),
                Ok(metadata) => metadata,
            };
            if !metadata.is_file() { return Err(failure("invalidConfigFile", path)); }
            if metadata.len() > MAX_BYTES as u64 { return Err(failure("tooLarge", path)); }
            let file = fs::File::open(absolute).map_err(|error| failure(io_reason(&error), path))?;
            let mut bytes = Vec::new();
            file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map_err(|error| failure(io_reason(&error), path))?;
            if bytes.len() > MAX_BYTES { return Err(failure("tooLarge", path)); }
            Ok(Some(ProjectFile { path: path.clone(), bytes: Some(bytes), hash: None, content_hash: None, directory: false, target: None }))
        })();
        match read {
            Ok(Some(file)) => result.files.push(file), Ok(None) => {},
            Err(error) => result.issues.push(issue("mcp", path, error.params.get("reason").and_then(serde_json::Value::as_str).unwrap_or("readFailed"))),
        }
    }
    Ok(result)
}

// 自动入库仅发布 Library 副本，不写项目、Lock 或原链接。 / Publish Library copies only; never change project files, locks or source links.
pub fn import_resource(home: &Path, path: &str, agent: &str, candidate: &AutoImportCandidate) -> Result<bool, AppError> { import_in(home, path, agent, candidate, WriteScope::Project) }
pub(super) fn import_in(home: &Path, path: &str, agent: &str, candidate: &AutoImportCandidate, scope: WriteScope) -> Result<bool, AppError> {
    let root = scope.root(home, path)?;
    if !["skill", "mcp"].contains(&candidate.kind.as_str()) || candidate.error.is_some() { return Err(AppError::invalid_request()); }
    super::super::resource_policy::ensure_managed(agent, &candidate.kind, &candidate.name)?;
    let expected = if candidate.kind == "skill" { format!("skill/{}", candidate.name) } else { super::super::resource::mcp_resource_id(&candidate.name, "") };
    if expected != candidate.resource_id { return Err(AppError::invalid_request()); }
    let catalog = read_library_at_home(home)?;
    if catalog.resources.iter().any(|resource| resource.id == expected) { return Ok(false); }
    let boundary = boundary(agent)?;
    let mut skill_source = None;
    let mut connection = None;
    if candidate.kind == "skill" {
        if !is_safe_relative_path(&candidate.name) || candidate.name.contains('/') || !scope.discovery_skill_roots(agent)?.iter().any(|root| candidate.path == format!("{root}/{}", candidate.name)) { return Err(AppError::path_out_of_bounds()); }
        let leaf = skill_leaf(&root, &candidate.path)?;
        let resolved = fs::canonicalize(&leaf).map_err(|e| failure(io_reason(&e), &candidate.path))?;
        if !resolved.is_dir() || !resolved.join("SKILL.md").is_file() { return Err(failure("invalidSkill", &candidate.path)); }
        skill_source = Some(resolved);
    } else {
        if !boundary.mcp_config_paths.contains(&candidate.path) || !scope.files(agent)?.contains(&candidate.path) { return Err(AppError::path_out_of_bounds()); }
        let file = read_file(&root, &candidate.path)?;
        let doc = entry_document(&candidate.path, file.bytes.as_deref())?;
        let value = doc.get(boundary.mcp_config_key.as_deref().ok_or_else(AppError::unsupported)?).and_then(|entries| entries.get(&candidate.name)).filter(|value| value.is_object()).ok_or_else(|| failure("invalidEntry", &candidate.path))?;
        connection = Some(value.clone());
    }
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
fn user_scope(agent: &str) -> Result<WriteScope, AppError> {
    let b = boundary(agent)?;
    if b.shared_lock_path.is_some() { Ok(WriteScope::Shared) } else if b.native_agent { Ok(WriteScope::User) } else { Err(AppError::unsupported()) }
}
