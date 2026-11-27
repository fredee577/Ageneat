use super::*;

const SOURCE: &str = "agentsSharedSkills";
const SCOPE: WriteScope = WriteScope::Shared;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SharedSkillsOverview {
    pub path: String,
    pub directory_exists: bool,
    pub inspection: ProjectResourceInspection,
}

// 共享范围只接受 Skill，根目录由系统决定，不接受其他配置写入。 / Shared scope accepts only Skills with a system-owned root.
pub(super) fn validate_input(input: &ProjectInput) -> Result<(), AppError> {
    if input.agent_id != SOURCE || input.git_ignore_mode.is_some() || input.instruction.is_some()
        || input.plugin_state.is_some() || input.plugin_removal.is_some()
        || input.resources.iter().any(|r| !r.resource_id.starts_with("skill/"))
        || input.existing_resources.iter().any(|r| r.kind != "skill")
    { return Err(AppError::invalid_request()); }
    Ok(())
}
fn home_path(home: &Path) -> Result<String, AppError> {
    Ok(fs::canonicalize(home).map_err(|_| AppError::operation_failed())?.to_string_lossy().into())
}
pub(crate) fn read(home: &Path) -> Result<SharedSkillsOverview, AppError> {
    let root = home_path(home)?;
    let relative = SCOPE.skill_prefix(SOURCE)?;
    let directory = skill_read::path(home, relative)?;
    let exists = match fs::metadata(&directory) {
        Ok(meta) if meta.is_dir() => true,
        Ok(_) => return Err(failure("notDirectory", relative)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return Err(failure("readFailed", relative)),
    };
    Ok(SharedSkillsOverview { path: Path::new(&root).join(relative).to_string_lossy().into(), directory_exists: exists,
        inspection: existing::inspect_in(home, &root, SOURCE, SCOPE)? })
}
pub(crate) fn prepare(home: &Path, input: &ProjectInput) -> Result<ProjectSnapshot, AppError> {
    validate_input(input)?;
    let mut input = input.clone();
    input.path = home_path(home)?;
    configuration_snapshot(home, &input, SCOPE, true)
}
#[cfg(test)]
pub(crate) fn apply(home: &Path, plan: &ProjectPlan) -> Result<ProjectWriteResult, AppError> {
    validate_input(&plan.snapshot.input)?;
    apply_in(home, plan, SCOPE)
}
pub(crate) fn apply_confirmed(home: &Path, plan: &ProjectPlan, links: &[LinkedRemoval]) -> Result<ProjectWriteResult, AppError> {
    validate_input(&plan.snapshot.input)?;
    apply_with_links(home, plan, SCOPE, links)
}
pub(crate) fn pending(home: &Path) -> Result<Option<PendingProject>, AppError> {
    let root = PathBuf::from(home_path(home)?);
    Ok(operation_in(home, &root, SOURCE, SCOPE)?.map(|op| PendingProject { project_id: op.project_id, agent_id: op.agent_id,
        paths: op.files.into_iter().map(|f| f.path).chain(op.skills.into_iter().map(|s| s.path)).collect() }))
}
pub(crate) fn resume(home: &Path) -> Result<ProjectWriteResult, AppError> {
    resume_checked(home, false)
}
pub(crate) fn resume_checked(home: &Path, _automatic: bool) -> Result<ProjectWriteResult, AppError> {
    recover_once(home, &home_path(home)?, SOURCE, SCOPE)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LinkedRemoval {
    pub agent_id: String,
    pub path: String,
    pub shared_path: String,
    pub target: String,
    pub expected_hash: String,
    pub lock: ProjectFile,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Discovery { pub names: Vec<String>, pub new_names: Vec<String> }

// 日常发现只检查目录入口与 SKILL.md 存在性，不读取正文或遍历附件。 / Discovery checks entries only, without content reads or recursive scans.
pub(crate) fn discover(home: &Path) -> Result<Discovery, AppError> {
    let root = guard(home, SCOPE.skill_prefix(SOURCE)?)?;
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Discovery { names: vec![], new_names: vec![] }),
        Err(_) => return Err(failure("readFailed", &root.to_string_lossy())),
    };
    let lock_file = read_file(home, &SCOPE.lock_path(SOURCE)?)?;
    let lock = lock_file.bytes.as_deref().map(|bytes| SCOPE.decode_lock(bytes)).transpose()?;
    let mut names = Vec::new();
    let mut new_names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|_| failure("readFailed", &root.to_string_lossy()))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') { continue; }
        let meta = fs::metadata(entry.path()).map_err(|_| failure("readFailed", &entry.path().to_string_lossy()))?;
        if !meta.is_dir() { continue; }
        match fs::metadata(entry.path().join("SKILL.md")) {
            Ok(meta) if meta.is_file() => (),
            Ok(_) => continue,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err(failure("readFailed", &entry.path().to_string_lossy())),
        }
        let library = guarded_library_path(home, &format!("skills/{name}"))?;
        let in_library = match fs::metadata(library) { Ok(meta) => meta.is_dir(), Err(e) if e.kind() == std::io::ErrorKind::NotFound => false, Err(_) => return Err(failure("readFailed", &name)) };
        if !in_library && !lock.as_ref().is_some_and(|l| l.resources.iter().any(|r| r.resource_id == format!("skill/{name}"))) { new_names.push(name.clone()); }
        names.push(name);
        if names.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    }
    names.sort(); new_names.sort();
    Ok(Discovery { names, new_names })
}

fn normalized(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for part in path.components() {
        match part { std::path::Component::ParentDir => { result.pop(); }, std::path::Component::CurDir => (), other => result.push(other.as_os_str()) }
    }
    result
}
fn points_to_shared(home: &Path, path: &str, target: &str, shared: &str) -> bool {
    let raw = Path::new(target);
    let resolved = if raw.is_absolute() { raw.to_path_buf() } else { home.join(path).parent().unwrap().join(raw) };
    normalized(&resolved) == home.join(shared)
}

// 只匹配同名、直接指向共享入口的原生软链接，不按内容或最终 Library 目标扩展删除。 / Match same-name native links to the shared entry, never equal-content or Library aliases.
pub(crate) fn inspect_links(home: &Path, plan: &ProjectPlan) -> Result<Vec<LinkedRemoval>, AppError> {
    validate_input(&plan.snapshot.input)?;
    let mut links = Vec::new();
    if !plan.skills.iter().any(|s| s.resource_id.is_none()) { return Ok(links); }
    for (agent, b) in boundaries().iter().filter(|(_, b)| b.native_agent && !b.skill_root.is_empty()) {
        let directory = guard(home, &b.skill_root)?;
        match fs::read_dir(&directory) {
            Ok(entries) => { for entry in entries { entry.map_err(|_| failure("readFailed", &b.skill_root))?; } },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err(failure("readFailed", &b.skill_root)),
        }
        for action in plan.skills.iter().filter(|s| s.resource_id.is_none()) {
            if !SCOPE.is_skill(SOURCE, &action.path) { return Err(AppError::path_out_of_bounds()); }
            let name = action.path.rsplit('/').next().unwrap();
            let path = format!("{}/{name}", b.skill_root);
            let node = skill_leaf(home, &path)?;
            let meta = match fs::symlink_metadata(&node) { Ok(meta) => meta, Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue, Err(_) => return Err(failure("readFailed", &path)) };
            if !meta.file_type().is_symlink() { continue; }
            let target = fs::read_link(&node).map_err(|_| failure("readFailed", &path))?.to_string_lossy().into_owned();
            if !points_to_shared(home, &path, &target, &action.path) { continue; }
            if read_file(home, &WriteScope::User.operation_path(agent)?)?.bytes.is_some() { return Err(failure("pendingOperation", &path)); }
            let lock = read_file(home, &WriteScope::User.lock_path(agent)?)?;
            if let Some(bytes) = &lock.bytes {
                let current = WriteScope::User.decode_lock(bytes)?;
                if current.agent_id != *agent || current.schema_version != "1.0" { return Err(failure("identityConflict", &lock.path)); }
            }
            links.push(LinkedRemoval { agent_id: agent.clone(), path: path.clone(), shared_path: action.path.clone(), target, expected_hash: skill_node_hash(home, &path)?.ok_or_else(AppError::invalid_request)?, lock });
        }
    }
    links.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(links)
}

pub(super) fn cleanup_links(home: &Path, op: &Operation) -> Result<(), AppError> {
    if op.agent_id != SOURCE { return Err(AppError::invalid_request()); }
    let mut locks = BTreeMap::new();
    let mut paths = BTreeSet::new();
    for link in &op.linked_removals {
        let b = boundary(&link.agent_id)?;
        if read_file(home, &WriteScope::User.operation_path(&link.agent_id)?)?.bytes.is_some() { return Err(failure("pendingOperation", &link.path)); }
        let name = link.shared_path.rsplit('/').next().unwrap_or_default();
        if !b.native_agent || link.path != format!("{}/{name}", b.skill_root)
            || !SCOPE.is_skill(SOURCE, &link.shared_path)
            || !op.skills.iter().any(|s| s.path == link.shared_path && s.resource_id == "__remove__")
            || !points_to_shared(home, &link.path, &link.target, &link.shared_path)
            || link.lock.path != WriteScope::User.lock_path(&link.agent_id)? || !paths.insert(&link.path)
        { return Err(AppError::invalid_request()); }
        let node = skill_leaf(home, &link.path)?;
        if let Some(hash) = skill_node_hash(home, &link.path)? {
            if hash != link.expected_hash || fs::read_link(node).map_err(|_| failure("fileChanged", &link.path))?.to_string_lossy() != link.target { return Err(failure("fileChanged", &link.path)); }
        }
        if let Some(bytes) = &link.lock.bytes {
            if link.lock.hash != Some(sha256(bytes)) { return Err(AppError::invalid_request()); }
            let mut lock: AgentLock = serde_json::from_slice(bytes).map_err(|_| AppError::invalid_request())?;
            if lock.agent_id != link.agent_id || lock.schema_version != "1.0" { return Err(AppError::invalid_request()); }
            let removed: Vec<_> = op.linked_removals.iter().filter(|l| l.agent_id == link.agent_id).collect();
            lock.outputs.retain(|output| !removed.iter().any(|l| l.path == output.path));
            lock.resources.retain(|resource| !removed.iter().any(|l| resource.resource_id == format!("skill/{}", l.shared_path.rsplit('/').next().unwrap())));
            lock.updated_at = op.created_at.clone();
            let after = encode(&lock)?;
            let operation = OperationFile { path: link.lock.path.clone(), before_hash: link.lock.hash.clone(), after_hash: Some(sha256(&after)), bytes: Some(after) };
            check(home, &operation)?;
            if let Some(previous) = locks.insert(link.lock.path.clone(), operation) {
                if encode(&previous)? != encode(locks.get(&link.lock.path).unwrap())? { return Err(AppError::invalid_request()); }
            }
        } else if read_file(home, &link.lock.path)?.bytes.is_some() { return Err(failure("fileChanged", &link.lock.path)); }
    }
    // 先保存主体及链接记录，清理中断后复用同一份备份。 / Back up shared entities and link records before resumable cleanup.
    let backup_root = format!(".ageneat/tmp/shared-removal-{}", super::super::filesystem::sha256_path_component(format!("{}:{}", op.project_id, op.created_at).as_bytes()));
    for skill in op.skills.iter().filter(|s| s.resource_id == "__remove__") {
        if let Some(hash) = skill_node_hash(home, &skill.path)? {
            if Some(hash) != skill.before_hash { return Err(failure("skillChanged", &skill.path)); }
            let source = skill_leaf(home, &skill.path)?;
            let name = skill.path.rsplit('/').next().unwrap();
            if fs::symlink_metadata(&source).map_err(|_| failure("readFailed", &skill.path))?.file_type().is_symlink() {
                let target = fs::read_link(source).map_err(|_| failure("readFailed", &skill.path))?;
                store(home, &format!("{backup_root}/{name}.link.json"), &encode(&target.to_string_lossy())?)?;
            } else {
                let destination = guard(home, &format!("{backup_root}/skills/{name}"))?;
                if !destination.exists() {
                    let stage_path = format!("{backup_root}/stage-{}", uuid::Uuid::new_v4());
                    let stage = guard(home, &stage_path)?;
                    copy_skill_tree(&source, &stage, name)?;
                    if skill_node_hash(home, &skill.path)? != skill.before_hash { return Err(failure("skillChanged", &skill.path)); }
                    fs::create_dir_all(destination.parent().unwrap()).map_err(|_| failure("writeFailed", &skill.path))?;
                    fs::rename(stage, &destination).map_err(|_| failure("writeFailed", &skill.path))?;
                }
            }
        }
    }
    if !op.linked_removals.is_empty() { store(home, &format!("{backup_root}/links.json"), &encode(&op.linked_removals)?)?; }
    for link in &op.linked_removals {
        if let Some(hash) = skill_node_hash(home, &link.path)? {
            if hash != link.expected_hash || fs::read_link(skill_leaf(home, &link.path)?).map_err(|_| failure("fileChanged", &link.path))?.to_string_lossy() != link.target { return Err(failure("fileChanged", &link.path)); }
            remove_skill_node(home, &link.path)?;
        }
    }
    for lock in locks.values() { apply_file(home, lock)?; }
    Ok(())
}
// 初始化仅登记已匹配的实际输出，不写共享目录，不覆盖已有 Lock。 / Initialization adopts matching outputs without rewriting sources or existing locks.
pub(crate) fn initialize(home: &Path) -> Result<(), AppError> {
    let lock_path = SCOPE.lock_path(SOURCE)?;
    if read_file(home, &lock_path)?.bytes.is_some() { return Ok(()); }
    let overview = read(home)?;
    if !overview.directory_exists { return Ok(()); }
    let mut resources = Vec::new();
    let mut outputs = Vec::new();
    for file in &overview.inspection.files {
        let name = file.path.rsplit('/').next().unwrap_or_default();
        let id = format!("skill/{name}");
        let Some(resource) = overview.inspection.resources.iter().find(|r| r.resource_id == id) else { continue; };
        let Some(source) = resource.files.first() else { continue; };
        let linked = overview.inspection.library_linked_skills.contains(&file.path);
        if file.target.is_some() && !linked || file.target.is_none() && file.content_hash != source.hash { continue; }
        resources.push(crate::models::preset::PresetResourceReference { resource_id: id, order: None, version: None });
        outputs.push(ProjectOutput { path: file.path.clone(), mode: Some(if linked { SkillWriteMode::Symlink } else { SkillWriteMode::Copy }),
            target: if linked { file.target.clone() } else { None }, hash: if linked { None } else { file.hash.clone() },
            expected_hash: None, owned_keys: vec![], entries: vec![], plugin_keys: vec![] });
    }
    let fresh = read(home)?;
    if encode(&fresh.inspection)? != encode(&overview.inspection)? { return Err(failure("previewExpired", &overview.path)); }
    let lock = AgentLock { api_configuration: None, schema_version: "1.0".into(), agent_id: SOURCE.into(), updated_at: chrono::Utc::now().to_rfc3339(), resources, outputs };
    let target = guard(home, &lock_path)?;
    fs::create_dir_all(target.parent().unwrap()).map_err(|_| failure("writeFailed", &lock_path))?;
    let target = guard(home, &lock_path)?;
    super::super::filesystem::write_file_if_absent(&target, &encode(&lock)?)?;
    sync_parent(&target)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("ageneat-shared-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&path).unwrap(); Self(fs::canonicalize(path).unwrap())
        }
        fn skill(&self, path: &str, body: &str) { fs::create_dir_all(self.0.join(path)).unwrap(); fs::write(self.0.join(path).join("SKILL.md"), body).unwrap(); }
        fn input(&self) -> ProjectInput { serde_json::from_value(serde_json::json!({"path":"", "agentId":SOURCE, "resources":[]})).unwrap() }
        fn plan(&self, remove: bool, mode: SkillWriteMode) -> ProjectPlan {
            let view = read(&self.0).unwrap();
            let file = &view.inspection.files[0];
            let mut input = self.input();
            if !remove { input.resources.push(crate::models::preset::PresetResourceReference { resource_id:"skill/demo".into(), order:None, version:None }); input.skill_modes.insert("skill/demo".into(), mode.clone()); }
            if view.inspection.lock.as_ref().is_none_or(|l| !l.resources.iter().any(|r| r.resource_id == "skill/demo")) {
                input.existing_resources.push(ExistingResourceDraft { kind:"skill".into(), name:"demo".into(), resource_id:"skill/demo".into(), path:file.path.clone(), expected_hash:file.hash.clone().unwrap(), content_hash:file.content_hash.clone(), action: if remove {"remove"} else {"retain"}.into() });
            } else if remove { input.removed_resources.push("skill/demo".into()); }
            ProjectPlan { snapshot:prepare(&self.0,&input).unwrap(), resources:input.resources, writes:vec![], skills:vec![ProjectSkillWrite {resource_id: if remove {None} else {Some("skill/demo".into())},path:file.path.clone(), replace:true, mode, keep_existing:false}], conflicts:vec![], retained_paths:vec![] }
        }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
    #[test]
    fn removal_creates_portable_backup_before_deleting_skill() {
        let f = Fixture::new();
        f.skill(".agents/skills/demo", "original skill");
        let plan = f.plan(true, SkillWriteMode::Copy);
        apply(&f.0, &plan).unwrap();
        assert!(!f.0.join(".agents/skills/demo").exists());
        assert!(!f.0.join(".ageneat/backups").exists());
        assert!(!fs::read_dir(f.0.join(".ageneat/tmp")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("shared-removal-")));
    }
    #[test]
    fn absent_empty_invalid_and_lock_preservation() {
        let f=Fixture::new(); initialize(&f.0).unwrap(); assert!(!f.0.join(".agents").exists()); assert!(!f.0.join(SCOPE.lock_path(SOURCE).unwrap()).exists());
        fs::create_dir_all(f.0.join(".agents/skills")).unwrap(); initialize(&f.0).unwrap();
        let path=f.0.join(SCOPE.lock_path(SOURCE).unwrap()); let before=fs::read(&path).unwrap(); initialize(&f.0).unwrap(); assert_eq!(fs::read(path).unwrap(),before);
        fs::remove_dir(f.0.join(".agents/skills")).unwrap(); fs::write(f.0.join(".agents/skills"),"bad").unwrap(); assert!(read(&f.0).is_err());
    }
    #[test]
    fn copies_imports_adopts_and_rejects_stale_or_foreign_writes() {
        let f=Fixture::new(); f.skill(".agents/skills/demo","---\nname: demo\ndescription: shared description\n---\ncontent");
        let plan=f.plan(false,SkillWriteMode::Copy);
        fs::write(f.0.join(".agents/skills/demo/SKILL.md"),"changed").unwrap(); assert!(apply(&f.0,&plan).is_err());
        let mut plan=f.plan(false,SkillWriteMode::Copy);
        let original=plan.skills[0].path.clone(); plan.skills[0].path=".codex/skills/demo".into(); assert!(apply(&f.0,&plan).is_err()); plan.skills[0].path=original;
        apply(&f.0,&plan).unwrap();
        assert!(f.0.join(".ageneat/library/skills/demo/SKILL.md").is_file()); assert!(read(&f.0).unwrap().inspection.lock.is_some()); assert!(!f.0.join(".ageneat/agents/codex").exists());
        fs::remove_file(f.0.join(SCOPE.lock_path(SOURCE).unwrap())).unwrap(); initialize(&f.0).unwrap(); assert_eq!(read(&f.0).unwrap().inspection.lock.unwrap().resources.len(),1);
        let plan=f.plan(true,SkillWriteMode::Copy); apply(&f.0,&plan).unwrap(); assert!(!f.0.join(".agents/skills/demo").exists()); assert!(f.0.join(".ageneat/library/skills/demo/SKILL.md").is_file());
    }
    #[cfg(unix)]
    #[test]
    fn external_link_import_repoints_and_removal_preserves_target() {
        let f=Fixture::new(); f.skill("external/demo","---\nname: demo\n---\nexternal"); fs::create_dir_all(f.0.join(".agents/skills")).unwrap();
        std::os::unix::fs::symlink(f.0.join("external/demo"), f.0.join(".agents/skills/demo")).unwrap();
        initialize(&f.0).unwrap(); assert!(read(&f.0).unwrap().inspection.lock.unwrap().resources.is_empty());
        apply(&f.0,&f.plan(false,SkillWriteMode::Symlink)).unwrap();
        assert_eq!(fs::canonicalize(f.0.join(".agents/skills/demo")).unwrap(), f.0.join(".ageneat/library/skills/demo"));
        assert!(f.0.join("external/demo/SKILL.md").is_file());
        fs::remove_file(f.0.join(".agents/skills/demo")).unwrap(); std::os::unix::fs::symlink("../../.ageneat/library/skills/demo",f.0.join(".agents/skills/demo")).unwrap();
        fs::remove_file(f.0.join(SCOPE.lock_path(SOURCE).unwrap())).unwrap(); initialize(&f.0).unwrap(); assert_eq!(read(&f.0).unwrap().inspection.lock.unwrap().resources.len(),1);
        apply(&f.0,&f.plan(true,SkillWriteMode::Symlink)).unwrap(); assert!(f.0.join("external/demo/SKILL.md").is_file()); assert!(f.0.join(".ageneat/library/skills/demo/SKILL.md").is_file());
    }
    #[cfg(unix)]
    #[test]
    fn first_apply_creates_missing_shared_directory_from_library() {
        let f = Fixture::new();
        f.skill(".agents/skills/demo", "---\nname: demo\n---\ncontent");
        apply(&f.0, &f.plan(false, SkillWriteMode::Copy)).unwrap();
        fs::remove_dir_all(f.0.join(".agents")).unwrap();
        fs::remove_file(f.0.join(SCOPE.lock_path(SOURCE).unwrap())).unwrap();
        let mut input = f.input();
        input.resources.push(crate::models::preset::PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None });
        input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
        let plan = ProjectPlan {
            snapshot: prepare(&f.0, &input).unwrap(), resources: input.resources, writes: vec![],
            skills: vec![ProjectSkillWrite { resource_id: Some("skill/demo".into()), path: ".agents/skills/demo".into(), replace: false, mode: SkillWriteMode::Symlink, keep_existing: false }],
            conflicts: vec![], retained_paths: vec![],
        };
        assert!(!f.0.join(".agents").exists());
        apply(&f.0, &plan).unwrap();
        assert_eq!(fs::canonicalize(f.0.join(".agents/skills/demo")).unwrap(), f.0.join(".ageneat/library/skills/demo"));
        assert_eq!(read(&f.0).unwrap().inspection.lock.unwrap().resources.len(), 1);
    }

    #[test]
    fn lightweight_discovery_counts_entries_without_reading_content() {
        let f = Fixture::new();
        assert!(discover(&f.0).unwrap().names.is_empty());
        f.skill(".agents/skills/new-skill", "invalid frontmatter is not read");
        f.skill(".agents/skills/library-only", "different");
        f.skill(".ageneat/library/skills/library-only", "library");
        fs::write(f.0.join(".agents/skills/new-skill/SKILL.md"), [0xff, 0xfe]).unwrap();
        fs::create_dir_all(f.0.join(".agents/skills/not-a-skill")).unwrap();
        let result = discover(&f.0).unwrap();
        assert_eq!(result.names, vec!["library-only", "new-skill"]);
        assert_eq!(result.new_names, vec!["new-skill"]);
        let lock = AgentLock { api_configuration: None, schema_version: "1.0".into(), agent_id: SOURCE.into(), updated_at: "now".into(), resources: vec![crate::models::preset::PresetResourceReference { resource_id: "skill/new-skill".into(), order: None, version: None }], outputs: vec![] };
        store(&f.0, &SCOPE.lock_path(SOURCE).unwrap(), &encode(&lock).unwrap()).unwrap();
        assert!(discover(&f.0).unwrap().new_names.is_empty());
        fs::remove_dir_all(f.0.join(".agents/skills/new-skill")).unwrap();
        assert_eq!(discover(&f.0).unwrap().names, vec!["library-only"]);
    }
    #[cfg(unix)]
    #[test]
    fn confirmed_links_removed_with_agent_lock_and_backup() {
        let f = Fixture::new(); f.skill(".agents/skills/demo", "demo");
        fs::create_dir_all(f.0.join(".claude/skills")).unwrap();
        std::os::unix::fs::symlink("../../.agents/skills/demo", f.0.join(".claude/skills/demo")).unwrap();
        f.skill(".codex/skills/demo", "independent copy");
        let lock: AgentLock = serde_json::from_value(serde_json::json!({"schemaVersion":"1.0","agentId":"claude","updatedAt":"before","resources":[{"resourceId":"skill/demo"},{"resourceId":"skill/keep"}],"outputs":[{"path":".claude/skills/demo","mode":"symlink","target":f.0.join(".agents/skills/demo"),"ownedKeys":[],"entries":[],"pluginKeys":[]}]})).unwrap();
        store(&f.0, &WriteScope::User.lock_path("claude").unwrap(), &encode(&lock).unwrap()).unwrap();
        let plan = f.plan(true, SkillWriteMode::Copy);
        let links = inspect_links(&f.0, &plan).unwrap();
        assert_eq!(links.len(), 1);
        assert!(apply(&f.0, &plan).is_err());
        assert!(f.0.join(".agents/skills/demo").is_dir());
        apply_confirmed(&f.0, &plan, &links).unwrap();
        assert!(fs::symlink_metadata(f.0.join(".claude/skills/demo")).is_err());
        assert!(!f.0.join(".agents/skills/demo").exists());
        assert!(f.0.join(".codex/skills/demo/SKILL.md").is_file());
        let after: AgentLock = json(&read_file(&f.0, &WriteScope::User.lock_path("claude").unwrap()).unwrap()).unwrap();
        assert_eq!(after.resources.len(), 1); assert_eq!(after.resources[0].resource_id, "skill/keep"); assert!(after.outputs.is_empty());
        assert!(!f.0.join(".ageneat/backups").exists());
    }

    #[test]
    fn failed_recovery_archives_record_and_preserves_current_files() {
        let f = Fixture::new();
        let lock = AgentLock { api_configuration: None, schema_version: "1.0".into(), agent_id: SOURCE.into(), updated_at: "now".into(), resources: vec![], outputs: vec![] };
        let bytes = encode(&lock).unwrap();
        let mut op = Operation {
            auto_recovery_attempted: false, recovery_error: None,
            linked_removals: vec![], schema_version: "1.0".into(), project_id: SOURCE.into(), agent_id: SOURCE.into(), path: f.0.to_string_lossy().into_owned(), created_at: "now".into(), files: vec![], retained: vec![], skills: vec![],
            lock: OperationFile { path: SCOPE.lock_path(SOURCE).unwrap(), before_hash: None, after_hash: Some(sha256(&bytes)), bytes: Some(bytes) },
        };
        f.skill(".agents/skills/demo", "original");
        let before_hash = skill_node_hash(&f.0, ".agents/skills/demo").unwrap();
        let backup = ".agents/skills/.ageneat-backup-test-demo";
        fs::rename(f.0.join(".agents/skills/demo"), f.0.join(backup)).unwrap();
        op.skills.push(OperationSkill { resource_id: "skill/demo".into(), path: ".agents/skills/demo".into(), stage_path: ".agents/skills/.ageneat-stage-test/demo".into(), backup_path: backup.into(), before_hash: before_hash.clone(), after_hash: sha256(b"replacement") });
        let journal = SCOPE.operation_path(SOURCE).unwrap();
        store(&f.0, &journal, &encode(&op).unwrap()).unwrap();
        store(&f.0, &op.lock.path, b"external change").unwrap();
        resume_checked(&f.0, true).unwrap();
        assert!(pending(&f.0).unwrap().is_none());
        assert_eq!(fs::read(f.0.join(&op.lock.path)).unwrap(), b"external change");
        assert_eq!(skill_node_hash(&f.0, ".agents/skills/demo").unwrap(), before_hash);
        assert!(!f.0.join(backup).exists());
        let parent = f.0.join(&journal).parent().unwrap().to_path_buf();
        assert!(!fs::read_dir(parent).unwrap().any(|entry| entry.unwrap().file_name().to_string_lossy().starts_with("failed-operation-")));
        fs::remove_file(f.0.join(&op.lock.path)).unwrap();
        op.skills.clear();
        store(&f.0, &journal, &encode(&op).unwrap()).unwrap();
        resume_checked(&f.0, true).unwrap();
        assert!(pending(&f.0).unwrap().is_none());
    }
    #[cfg(unix)]
    #[test]
    fn interrupted_link_cleanup_resumes_before_shared_removal() {
        let f = Fixture::new(); f.skill(".agents/skills/demo", "demo");
        fs::create_dir_all(f.0.join(".claude/skills")).unwrap();
        std::os::unix::fs::symlink("../../.agents/skills/demo", f.0.join(".claude/skills/demo")).unwrap();
        let plan = f.plan(true, SkillWriteMode::Copy);
        let lock = AgentLock { api_configuration: None, schema_version: "1.0".into(), agent_id: SOURCE.into(), updated_at: "now".into(), resources: vec![], outputs: vec![] };
        let bytes = encode(&lock).unwrap();
        let op = Operation {
            auto_recovery_attempted: false, recovery_error: None,
            linked_removals: inspect_links(&f.0, &plan).unwrap(), schema_version: "1.0".into(), project_id: SOURCE.into(), agent_id: SOURCE.into(), path: f.0.to_string_lossy().into_owned(), created_at: "now".into(), files: vec![], retained: vec![],
            skills: vec![OperationSkill { resource_id: "__remove__".into(), path: ".agents/skills/demo".into(), stage_path: ".agents/skills/.ageneat-empty-test/demo".into(), backup_path: ".agents/skills/.ageneat-backup-test-demo".into(), before_hash: skill_node_hash(&f.0, ".agents/skills/demo").unwrap(), after_hash: sha256(b"") }],
            lock: OperationFile { path: SCOPE.lock_path(SOURCE).unwrap(), before_hash: None, after_hash: Some(sha256(&bytes)), bytes: Some(bytes) },
        };
        store(&f.0, &SCOPE.operation_path(SOURCE).unwrap(), &encode(&op).unwrap()).unwrap();
        cleanup_links(&f.0, &op).unwrap();
        assert!(f.0.join(".agents/skills/demo/SKILL.md").is_file());
        assert!(fs::symlink_metadata(f.0.join(".claude/skills/demo")).is_err());
        assert!(pending(&f.0).unwrap().is_some());
        resume(&f.0).unwrap();
        assert!(!f.0.join(".agents/skills/demo").exists());
        assert!(pending(&f.0).unwrap().is_none());
    }
    #[cfg(unix)]
    #[test]
    fn links_changed_after_confirmation_abort_without_deleting_shared() {
        let f = Fixture::new(); f.skill(".agents/skills/demo", "demo"); f.skill("outside/demo", "outside");
        fs::create_dir_all(f.0.join(".claude/skills")).unwrap();
        let node = f.0.join(".claude/skills/demo");
        std::os::unix::fs::symlink("../../.agents/skills/demo", &node).unwrap();
        let plan = f.plan(true, SkillWriteMode::Copy);
        let links = inspect_links(&f.0, &plan).unwrap();
        fs::remove_file(&node).unwrap(); std::os::unix::fs::symlink(f.0.join("outside/demo"), &node).unwrap();
        assert!(apply_confirmed(&f.0, &plan, &links).is_err());
        assert!(f.0.join(".agents/skills/demo/SKILL.md").is_file());
        assert_eq!(fs::canonicalize(node).unwrap(), f.0.join("outside/demo"));
        assert!(inspect_links(&f.0, &plan).unwrap().is_empty());
    }
    #[cfg(unix)]
    #[test]
    fn rejects_broken_links_but_reads_directory_aliases() {
        let f=Fixture::new(); fs::create_dir_all(f.0.join(".agents/skills")).unwrap(); std::os::unix::fs::symlink("/nonexistent-shared-skill",f.0.join(".agents/skills/demo")).unwrap(); assert!(read(&f.0).is_err());
        fs::remove_dir_all(f.0.join(".agents/skills")).unwrap(); f.skill("outside","test"); std::os::unix::fs::symlink(f.0.join("outside"),f.0.join(".agents/skills")).unwrap(); assert!(read(&f.0).is_ok());
    }
}

pub(super) fn clear_removal_staging(home: &Path, op: &Operation) -> Result<(), AppError> {
    let relative = format!(".ageneat/tmp/shared-removal-{}", super::super::filesystem::sha256_path_component(format!("{}:{}", op.project_id, op.created_at).as_bytes()));
    let path = guard(home, &relative)?;
    if path.exists() { let _ = fs::remove_dir_all(path); }
    Ok(())
}
