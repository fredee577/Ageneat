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
pub struct AutoImportScan { pub direct_targets: std::collections::BTreeMap<String, String>, pub link_targets: std::collections::BTreeMap<String, String>, pub skill_directory: String, pub directory_exists: bool, pub resolved_paths: std::collections::BTreeMap<String, String>, pub skills: Vec<AutoImportCandidate>, pub files: Vec<ProjectFile>, pub issues: Vec<AutoImportIssue>, pub lock: Option<ProjectLock> }
fn io_reason(error: &std::io::Error) -> &'static str {
    match error.kind() { std::io::ErrorKind::NotFound => "sourceMissing", std::io::ErrorKind::PermissionDenied => "permissionDenied", std::io::ErrorKind::NotADirectory => "notDirectory", _ => "readFailed" }
}
fn issue(kind: &str, path: &str, reason: &str) -> AutoImportIssue { AutoImportIssue { kind: kind.into(), path: path.into(), reason: reason.into() } }
pub(super) fn scan_in(home: &Path, request: &AutoImportRequest, scope: WriteScope) -> Result<AutoImportScan, AppError> {
    scan_mode(home, request, scope, false, false)
}
pub fn discover(home: &Path, request: &AutoImportRequest, user: bool, lock_only: bool) -> Result<AutoImportScan, AppError> {
    let scope = if user { user_scope(&request.agent_id)? } else { WriteScope::Project };
    if user && !request.path.is_empty() { return Err(AppError::path_out_of_bounds()); }
    let request = AutoImportRequest { path: if user { home.to_string_lossy().into_owned() } else { request.path.clone() }, agent_id: request.agent_id.clone(), skill_root: request.skill_root.clone(), mcp_paths: request.mcp_paths.clone() };
    scan_mode(home, &request, scope, true, lock_only)
}
fn scan_mode(home: &Path, request: &AutoImportRequest, scope: WriteScope, discovery: bool, lock_only: bool) -> Result<AutoImportScan, AppError> {
    let meta = fs::metadata(&request.path).map_err(|error| failure(io_reason(&error), &request.path))?;
    if !meta.is_dir() { return Err(failure("notDirectory", &request.path)); }
    let root = scope.root(home, &request.path)?;
    let boundary = boundary(&request.agent_id)?;
    let allowed_files = scope.files(&request.agent_id)?;
    if request.mcp_paths.len() > boundary.mcp_config_paths.len() || (!request.skill_root.is_empty() && request.skill_root != scope.skill_prefix(&request.agent_id)?) || request.mcp_paths.iter().any(|path| !boundary.mcp_config_paths.contains(path) || !allowed_files.contains(path)) { return Err(AppError::path_out_of_bounds()); }
    let lock_file = read_file(&root, &scope.lock_path(&request.agent_id)?)?;
    let lock = lock_file.bytes.as_deref().map(|bytes| scope.decode_lock(bytes)).transpose()?;
    validate_import_lock(lock.as_ref(), &request.agent_id, scope)?;
    let mut result = AutoImportScan { direct_targets: Default::default(), link_targets: Default::default(), skill_directory: if request.skill_root.is_empty() { String::new() } else { root.join(&request.skill_root).to_string_lossy().into_owned() }, directory_exists: !request.skill_root.is_empty() && root.join(&request.skill_root).is_dir(), resolved_paths: Default::default(), skills: vec![], files: vec![], issues: vec![], lock };
    if lock_only { return Ok(result); }
    let mut seen_roots = std::collections::HashSet::new();
    let mut seen_targets = std::collections::HashSet::new();
    // 空根仅关闭扫描，不放宽非空路径校验。 / Empty root skips scanning without relaxing nonempty path checks.
    for skill_root in scope.discovery_skill_roots(&request.agent_id)?.into_iter().filter(|_| !request.skill_root.is_empty()) {
        let directory = match skill_read::path(&root, skill_root) { Ok(path) => Some(path), Err(error) => { result.issues.push(issue("skill", skill_root, error.params.get("reason").and_then(serde_json::Value::as_str).unwrap_or("readFailed"))); None } };
        if let Some(directory) = directory {
            if discovery && !fs::canonicalize(&directory).is_ok_and(|path| seen_roots.insert(path)) { continue; }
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
                        if !discovery && existing::managed_skill(result.lock.as_ref(), &path, &name) { continue; }
                        let node = link_inspection::inspect_node(&entry.path()).ok();
                        let link = node.as_ref().is_some_and(|node| node.is_symlink());
                        let mut error = match fs::metadata(entry.path()) {
                            Err(error) => Some(io_reason(&error).to_owned()),
                            Ok(meta) if !meta.is_dir() => if link { Some("notDirectory".into()) } else { continue },
                            Ok(_) => match fs::File::open(entry.path().join("SKILL.md")) {
                                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                                Err(error) => Some(io_reason(&error).into()),
                                Ok(file) => if file.metadata().is_ok_and(|meta| meta.is_file()) { None } else { Some("invalidSkill".into()) },
                            },
                        };
                        let resolved_link = if link {
                            match node.as_ref().unwrap().resolved_target() {
                                Ok(target) => Some(target),
                                Err(reason) => { if error.is_none() { error = Some(io_reason(&reason).into()); } None },
                            }
                        } else { None };
                        let target = resolved_link.as_ref().map(|target| skill_target_label(home, target));
                        if discovery {
                            if error.is_some() { continue; }
                            let real = match resolved_link {
                                Some(real) => real,
                                None => match link_inspection::resolve_target(&entry.path()) { Ok(real) => real, Err(_) => continue },
                            };
                            if !seen_targets.insert(real.clone()) { continue; }
                            result.resolved_paths.insert(path.clone(), real.to_string_lossy().into_owned());
                        }
                        if link { if let Ok(direct) = node.as_ref().unwrap().direct_target() { result.direct_targets.insert(path.clone(), skill_target_label(home, &direct)); } }
                        if link { if let Ok(raw) = node.as_ref().unwrap().raw_target() { result.link_targets.insert(path.clone(), raw.to_string_lossy().into_owned()); } }
                        result.skills.push(AutoImportCandidate { kind: "skill".into(), resource_id: format!("skill/{name}"), name, path, error, target });
                    }
                }
            }
        }
    }
    for path in &request.mcp_paths {
        let read = (|| {
            let absolute = super::super::path_guard::read_only_path(&root, path)?;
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
            Ok(Some(ProjectFile { direct_target: None, path: path.clone(), bytes: Some(bytes), hash: None, content_hash: None, directory: false, target: None }))
        })();
        match read {
            Ok(Some(file)) => result.files.push(file), Ok(None) => {},
            Err(error) => result.issues.push(issue("mcp", path, error.params.get("reason").and_then(serde_json::Value::as_str).unwrap_or("readFailed"))),
        }
    }
    if discovery {
        result.issues.clear();
        if let Some(lock) = &result.lock {
            for output in &lock.outputs {
                if let Ok(real) = super::super::path_guard::resolve_read_only_path(&root, &output.path) {
                    result.resolved_paths.insert(output.path.clone(), real.to_string_lossy().into_owned());
                }
            }
        }
    }
    Ok(result)
}

pub(super) fn user_scope(agent: &str) -> Result<WriteScope, AppError> {
    let b = boundary(agent)?;
    if b.shared_lock_path.is_some() { Ok(WriteScope::Shared) } else if b.native_agent { Ok(WriteScope::User) } else { Err(AppError::unsupported()) }
}

pub(super) fn validate_import_lock(lock: Option<&ProjectLock>, agent: &str, scope: WriteScope) -> Result<(), AppError> {
    if let Some(lock) = lock {
        if lock.agent_id != agent || lock.schema_version != "1.0" { return Err(AppError::precondition_failed()); }
        if lock.outputs.iter().any(|output| !scope.allowed(agent, &output.path)) { return Err(AppError::path_out_of_bounds()); }
    }
    Ok(())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDisplayMetrics {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_total_bytes: Option<u64>,
    pub preload_bytes: u64,
}

// 独立展示读取不计算哈希；逐项失败不阻断其余统计。 / Display reads skip hashes; individual failures do not block other metrics.
pub fn display_metrics(home: &Path, request: &AutoImportRequest, user: bool, paths: &[String]) -> Result<std::collections::BTreeMap<String, SkillDisplayMetrics>, AppError> {
    let scope = if user { user_scope(&request.agent_id)? } else { WriteScope::Project };
    if user && !request.path.is_empty() || paths.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    let root = scope.root(home, if user { home.to_str().ok_or_else(AppError::invalid_request)? } else { &request.path })?;
    if request.skill_root != scope.skill_prefix(&request.agent_id)? { return Err(AppError::path_out_of_bounds()); }
    let roots = scope.discovery_skill_roots(&request.agent_id)?;
    for path in paths {
        if !roots.iter().any(|prefix| path.strip_prefix(&format!("{prefix}/")).is_some_and(|name| !name.is_empty() && name != "." && name != ".." && !name.contains('/') && !name.contains('\\'))) { return Err(AppError::path_out_of_bounds()); }
    }
    let mut result = std::collections::BTreeMap::new();
    let mut measured: std::collections::BTreeMap<(PathBuf, bool), SkillDisplayMetrics> = std::collections::BTreeMap::new();
    for path in paths {
        let read = (|| -> Result<SkillDisplayMetrics, AppError> {
            let leaf = skill_read::path(&root, path)?;
            let linked = fs::symlink_metadata(&leaf).map_err(|_| failure("readFailed", path))?.file_type().is_symlink();
            let entity = skill_read::entity(&root, path)?;
            let key = (entity.clone(), linked);
            if let Some(value) = measured.get(&key) { return Ok(value.clone()); }
            let file = fs::File::open(entity.join("SKILL.md")).map_err(|_| failure("readFailed", path))?;
            let mut text = String::new();
            file.take(MAX_BYTES as u64 + 1).read_to_string(&mut text).map_err(|_| failure("readFailed", path))?;
            if text.len() > MAX_BYTES { return Err(failure("tooLarge", path)); }
            let (name, description) = super::super::skill::skill_frontmatter_fields(&text);
            let name = name.filter(|name| !name.is_empty()).unwrap_or_else(|| path.rsplit('/').next().unwrap_or("").into());
            let description = description.unwrap_or_default();
            let value = if linked {
                let preload = if description.is_empty() { name } else { format!("{name}\n{description}") };
                SkillDisplayMetrics { skill_total_bytes: None, preload_bytes: preload.len() as u64 }
            } else {
                let metrics = super::super::skill::skill_package_metrics(&entity, &name, &description)?;
                SkillDisplayMetrics { skill_total_bytes: Some(metrics.skill_total_bytes), preload_bytes: metrics.preload_bytes }
            };
            measured.insert(key, value.clone());
            Ok(value)
        })();
        if let Ok(value) = read { result.insert(path.clone(), value); }
    }
    Ok(result)
}
