use super::*;

// 原生资源只在 Apply 时入库；预览使用受校验的虚拟资源快照。 / Import on Apply only; previews use validated virtual snapshots.
pub(super) fn source(home: &Path, root: &Path, agent: &str, draft: &ExistingResourceDraft, scope: WriteScope) -> Result<(ProjectFile, Option<serde_json::Value>), AppError> {
    if scope == WriteScope::User { super::super::resource_policy::ensure_managed(agent, &draft.kind, &draft.name)?; }
    if !["retain", "remove", "library"].contains(&draft.action.as_str()) || draft.resource_id != if draft.kind == "mcp" { super::super::resource::mcp_resource_id(&draft.name, "") } else { format!("skill/{}", draft.name) } || !is_safe_relative_path(&draft.name) || draft.name.contains('/') { return Err(AppError::invalid_request()); }
    let boundary = boundary(agent)?;
    let (file, value) = if draft.kind == "skill" {
        if !scope.discovery_skill_roots(agent)?.iter().any(|root| draft.path == format!("{root}/{}", draft.name)) { return Err(AppError::path_out_of_bounds()); }
        (inspected_skill(home, root, &draft.path)?, None)
    } else if draft.kind == "mcp" && boundary.mcp_config_paths.contains(&draft.path) && scope.files(agent)?.contains(&draft.path) {
        let file = read_file(root, &draft.path)?;
        let doc = entry_document(&draft.path, file.bytes.as_deref())?;
        let value = doc.get(boundary.mcp_config_key.as_deref().ok_or_else(AppError::unsupported)?).and_then(|v| v.get(&draft.name)).cloned().ok_or_else(AppError::precondition_failed)?;
        if !value.is_object() { return Err(AppError::invalid_request()); }
        (file, Some(value))
    } else { return Err(AppError::invalid_request()); };
    if file.hash.as_deref() != Some(&draft.expected_hash) || file.content_hash != draft.content_hash { return Err(failure("previewExpired", &draft.path)); }
    Ok((file, value))
}

fn entity(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let leaf = skill_leaf(root, relative)?;
    let resolved = fs::canonicalize(&leaf).map_err(|_| failure("readFailed", relative))?;
    if !resolved.is_dir() || !resolved.join("SKILL.md").is_file() { return Err(failure("invalidFile", relative)); }
    Ok(resolved)
}
fn inspected_skill(home: &Path, root: &Path, relative: &str) -> Result<ProjectFile, AppError> {
    let mut file = skill_file(home, root, relative)?;
    let entity = entity(root, relative)?;
    let parent = entity.parent().ok_or_else(AppError::path_out_of_bounds)?;
    let name = entity.file_name().and_then(|n| n.to_str()).ok_or_else(AppError::invalid_request)?;
    file.content_hash = skill_source_hash(parent, name)?;
    Ok(file)
}

pub(super) fn inspect(home: &Path, path: &str, agent: &str) -> Result<ProjectResourceInspection, AppError> {
    inspect_in(home, path, agent, WriteScope::Project)
}
pub(super) fn inspect_in(home: &Path, path: &str, agent: &str, scope: WriteScope) -> Result<ProjectResourceInspection, AppError> {
    inspect_filtered(home, path, agent, scope, false)
}
pub(super) fn managed_skill(lock: Option<&ProjectLock>, path: &str, name: &str) -> bool {
    lock.is_some_and(|lock| lock.outputs.iter().any(|output| output.path == path) || lock.resources.iter().any(|resource| resource.resource_id == format!("skill/{name}")))
}

// 自动维护在读取内容前排除已纳管资源；常规 Overview 保持完整检查。 / Exclude owned resources before content reads only for automatic maintenance.
pub(super) fn inspect_filtered(home: &Path, path: &str, agent: &str, scope: WriteScope, unmanaged_only: bool) -> Result<ProjectResourceInspection, AppError> {
    let root = scope.root(home, path)?;
    let lock_file = read_file(&root, &scope.lock_path(agent)?)?;
    let lock = lock_file.bytes.as_deref().map(|bytes| scope.decode_lock(bytes)).transpose()?;
    let mut skill_names = BTreeMap::new();
    for prefix in scope.discovery_skill_roots(agent)? {
        let directory = skill_read::path(&root, prefix)?;
        match fs::metadata(&directory) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) if unmanaged_only => continue,
            Err(_) => return Err(failure("readFailed", prefix)),
            Ok(metadata) if !metadata.is_dir() && unmanaged_only => continue,
            Ok(metadata) if !metadata.is_dir() => return Err(failure("notDirectory", prefix)),
            Ok(_) => {},
        }
        {
            for entry in fs::read_dir(&directory).map_err(|_| failure("readFailed", prefix))? {
                let entry = entry.map_err(|_| failure("readFailed", prefix))?;
                let name = entry.file_name().to_str().ok_or_else(AppError::invalid_request)?.to_owned();
                let path = format!("{prefix}/{name}");
                let managed = managed_skill(lock.as_ref(), &path, &name);
                if unmanaged_only && managed { continue; }
                if unmanaged_only && (!entry.path().is_dir() || !fs::File::open(entry.path().join("SKILL.md")).is_ok_and(|file| file.metadata().is_ok_and(|meta| meta.is_file()))) { continue; }
                // 未管理的普通目录不视为 Skill；已纳管或读取异常仍按原规则校验。 / Skip non-skill directories only when unmanaged; preserve managed and read-error checks.
                if !managed && entry.path().is_dir() {
                    match fs::metadata(entry.path().join("SKILL.md")) {
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                        _ => {},
                    }
                }
                if !name.starts_with('.') && (entry.path().is_dir() || fs::symlink_metadata(entry.path()).is_ok_and(|m| m.file_type().is_symlink())) { skill_names.entry(name.clone()).or_insert(path); }
                if skill_names.len() > MAX_FILES { return Err(AppError::invalid_request()); }
            }
        }
    }
    let catalog = read_library_at_home(home)?;
    let input = ProjectInput { existing_resources: vec![], plugin_removal: None, plugin_state: None, instruction: None, removed_resources: vec![], skill_modes: Default::default(), path: path.into(), agent_id: agent.into(), git_ignore_mode: None,
        resources: catalog.resources.iter().filter(|r| ((scope == WriteScope::Project && r.kind == "plugin" && r.id.starts_with(&format!("plugin/{agent}/"))) || (scope != WriteScope::Shared && r.kind == "mcp") || r.kind == "skill" && r.id.strip_prefix("skill/").is_some_and(|name| skill_names.contains_key(name))) && (scope != WriteScope::User || r.access != "readOnly") && (!unmanaged_only || !lock.as_ref().is_some_and(|lock| lock.resources.iter().any(|owned| owned.resource_id == r.id) || lock.outputs.iter().any(|output| output.entries.iter().any(|entry| entry.resource_id == r.id))))).map(|r| crate::models::preset::PresetResourceReference { resource_id: r.id.clone(), order: None, version: None }).collect() };
    let snapshot = configuration_snapshot_filtered(home, &input, scope, true, unmanaged_only)?;
    let mut files: BTreeMap<String, ProjectFile> = snapshot.files.into_iter().map(|f| (f.path.clone(), f)).collect();
    let mut skill_metrics = BTreeMap::new();
    let mut library_linked_skills = Vec::new();
    for (name, path) in skill_names {
        if super::super::resource_policy::ensure_managed(agent, "skill", &name).is_err() { continue; }
        let (file, resolved) = skill_read::inspected_with_entity(home, &root, &path)?;
        files.insert(path.clone(), file);
        // 按原生实体统计，未入库和修改过的 Skill 也能展示。 / Measure native content, including unlisted and modified Skills.
        // 比较解析后的实体路径，兼容相对链接；内容相同不代表指向相同。 / Compare canonical paths, including relative links; equal content does not imply equal targets.
        if files[&path].target.is_some() {
            if let Some(resource) = snapshot.resources.iter().find(|resource| resource.resource_id == format!("skill/{name}")) {
                if let Some(file) = resource.files.first() {
                    if link_inspection::resolve_target(&home.join(&file.path)).is_ok_and(|target| target == resolved) { library_linked_skills.push(path.clone()); }
                }
            }
        }
        // 自动纳管不使用展示指标；内容哈希和写入前复核仍保留。 / Maintenance needs no display metrics; retain hashes and pre-write checks.
        if !unmanaged_only {
            let (title, description) = super::super::skill::read_skill_frontmatter(&resolved.join("SKILL.md")).unwrap_or((name.clone(), String::new()));
            skill_metrics.insert(path.clone(), super::super::skill::skill_package_metrics(&resolved, &title, &description)?);
        }
        if files.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    }
    Ok(ProjectResourceInspection { library_linked_skills, skill_metrics, files: files.into_values().collect(), resources: snapshot.resources, lock: snapshot.lock })
}

pub(super) fn validate(home: &Path, root: &Path, input: &ProjectInput, lock: Option<&ProjectLock>, scope: WriteScope) -> Result<(), AppError> {
    let mut seen = BTreeSet::new();
    for draft in &input.existing_resources {
        if !seen.insert(&draft.resource_id) || lock.is_some_and(|lock| lock.resources.iter().any(|r| r.resource_id == draft.resource_id)) { return Err(AppError::invalid_request()); }
        source(home, root, &input.agent_id, draft, scope)?;
        if draft.action == "remove" && input.resources.iter().any(|r| r.resource_id == draft.resource_id) { return Err(AppError::invalid_request()); }
    }
    Ok(())
}

pub(super) fn virtual_resource(home: &Path, root: &Path, agent: &str, draft: &ExistingResourceDraft, scope: WriteScope) -> Result<ProjectResource, AppError> {
    if draft.action != "retain" { return Err(AppError::invalid_request()); }
    let (file, value) = source(home, root, agent, draft, scope)?;
    let files = if let Some(value) = value {
        let metadata = serde_json::json!({"schemaVersion":"1.0", "resourceId":draft.resource_id,"type":"mcp","name":draft.name,"description":"","importOrigin":import_origin(scope), "source":{"observedPath":root.join(&draft.path).to_string_lossy(),"discoveredBy":agent},"spec":{"definitionChecksum":super::super::resource::json_checksum(&value)?,"connection":value}});
        let bytes = encode(&metadata)?;
        vec![ProjectFile { direct_target: None, content_hash: None, target: None, path: "resource-meta.json".into(), hash: Some(sha256(&bytes)), bytes: Some(bytes), directory: false }]
    } else {
        vec![ProjectFile { direct_target: None, content_hash: None, target: None, path: format!(".ageneat/library/skills/{}", draft.name), hash: file.content_hash, bytes: None, directory: true }]
    };
    Ok(ProjectResource { resource_id: draft.resource_id.clone(), kind: draft.kind.clone(), files })
}

pub(super) fn publish(home: &Path, root: &Path, snapshot: &ProjectSnapshot, resources: &[crate::models::preset::PresetResourceReference], scope: WriteScope) -> Result<(), AppError> {
    let catalog = read_library_at_home(home)?;
    for draft in &snapshot.input.existing_resources {
        if draft.action != "retain" || !resources.iter().any(|r| r.resource_id == draft.resource_id) || catalog.resources.iter().any(|r| r.id == draft.resource_id) { continue; }
        source(home, root, &snapshot.input.agent_id, draft, scope)?;
        let relative = if draft.kind == "skill" { format!("skills/{}", draft.name) } else { super::super::resource::mcp_library_path(&draft.resource_id) };
        let target = guarded_library_path(home, &relative)?;
        if fs::symlink_metadata(&target).is_ok() { return Err(failure("resourceConflict", &draft.resource_id)); }
        let stage = guarded_library_path(home, &format!(".project-import-{}", uuid::Uuid::new_v4()))?;
        let result = (|| {
            fs::create_dir_all(&stage).map_err(|_| AppError::operation_failed())?;
            if draft.kind == "skill" {
                let entity = entity(root, &draft.path)?;
                copy_skill_tree(&entity, &stage, "")?;
                let hash = skill_source_hash(stage.parent().unwrap(), stage.file_name().unwrap().to_str().unwrap())?;
                if hash != draft.content_hash { return Err(failure("previewExpired", &draft.path)); }
                let checksum = super::super::skill::skill_package_checksum(&stage)?;
                // 从校验后的副本读取展示信息，不改变 draft 身份。 / Read display metadata from the verified copy without changing draft identity.
                let (name, description) = super::super::skill::read_skill_frontmatter(&stage.join("SKILL.md")).unwrap_or((draft.name.clone(), String::new()));
                let metrics = super::super::skill::skill_package_metrics(&stage, &name, &description)?;
                let metadata = serde_json::json!({"schemaVersion":"1.0","resourceId":draft.resource_id,"type":"skill","name":draft.name,"description":description,"importOrigin":import_origin(scope),"source":{"observedPath":root.join(&draft.path).to_string_lossy(),"discoveredBy":snapshot.input.agent_id},"spec":{"resourceTotalChecksum":checksum},"metrics":metrics});
                fs::write(stage.join("resource-meta.json"), encode(&metadata)?).map_err(|_| AppError::operation_failed())?;
            } else {
                let resource = virtual_resource(home, root, &snapshot.input.agent_id, draft, scope)?;
                fs::write(stage.join("resource-meta.json"), resource.files[0].bytes.as_ref().unwrap()).map_err(|_| AppError::operation_failed())?;
                fs::write(stage.join("catalog.json"), b"{\"tools\":[],\"prompts\":[],\"resources\":[]}").map_err(|_| AppError::operation_failed())?;
            }
            source(home, root, &snapshot.input.agent_id, draft, scope)?;
            fs::create_dir_all(target.parent().unwrap()).map_err(|_| AppError::operation_failed())?;
            fs::rename(&stage, &target).map_err(|_| AppError::operation_failed())?;
            Ok(())
        })();
        let _ = fs::remove_dir_all(&stage);
        result?;
    }
    Ok(())
}

pub(super) fn validate_plan(snapshot: &ProjectSnapshot, plan: &ProjectPlan) -> Result<(), AppError> {
    let boundary = boundary(&snapshot.input.agent_id)?;
    for draft in &snapshot.input.existing_resources {
        if draft.kind != "mcp" { continue; }
        let key = boundary.mcp_config_key.as_deref().ok_or_else(AppError::unsupported)?;
        let original = snapshot.files.iter().find(|f| f.path == draft.path).ok_or_else(AppError::invalid_request)?;
        let Some(write) = plan.writes.iter().find(|w| w.path == draft.path) else { if draft.action == "remove" { return Err(AppError::invalid_request()); } continue; };
        let mut before = entry_document(&draft.path, original.bytes.as_deref())?;
        let mut after = entry_document(&draft.path, write.bytes.as_deref())?;
        if write.bytes.is_none() || draft.action == "remove" && after.get(key).and_then(|v| v.get(&draft.name)).is_some() { return Err(AppError::invalid_request()); }
        for removal in snapshot.input.existing_resources.iter().filter(|d| d.kind == "mcp" && d.action == "remove" && d.path == draft.path) {
            remove_entry(&mut before, &[key.into(), removal.name.clone()]);
        }
        let old = snapshot.lock.as_ref().and_then(|l| l.outputs.iter().find(|o| o.path == draft.path));
        for entry in old.into_iter().flat_map(|o| &o.entries).chain(write.entries.iter()) {
            if entry.key_path.len() != 2 { return Err(AppError::invalid_request()); }
            remove_entry(&mut before, &entry.key_path); remove_entry(&mut after, &entry.key_path);
        }
        if boundary.plugin_config_path.as_deref() == Some(&draft.path) {
            if let Some(key) = &boundary.plugin_config_key {
                for name in old.into_iter().flat_map(|o| &o.plugin_keys).chain(write.plugin_keys.iter()) {
                    remove_entry(&mut before, &[key.clone(), name.clone()]); remove_entry(&mut after, &[key.clone(), name.clone()]);
                }
                if let Some(state) = &snapshot.input.plugin_state {
                    for change in &state.changes { remove_entry(&mut before, &[key.clone(), change.identifier.clone()]); remove_entry(&mut after, &[key.clone(), change.identifier.clone()]); }
                }
                if let Some(removal) = &snapshot.input.plugin_removal { for name in &removal.identifiers { remove_entry(&mut before, &[key.clone(), name.clone()]); } }
            }
        }
        for doc in [&mut before, &mut after] { if doc.get(key).and_then(|v| v.as_object()).is_some_and(|v| v.is_empty()) { doc.as_object_mut().unwrap().remove(key); } }
        if before != after { return Err(AppError::invalid_request()); }
    }
    for draft in snapshot.input.existing_resources.iter().filter(|d| d.kind == "skill" && d.action == "remove") {
        if !plan.skills.iter().any(|s| s.path == draft.path && s.resource_id.is_none()) { return Err(AppError::invalid_request()); }
    }
    Ok(())
}

pub(super) fn import_origin(scope: WriteScope) -> &'static str {
    match scope { WriteScope::Project => "projectExisting", WriteScope::User => "userExisting", WriteScope::Shared => "sharedExisting" }
}
