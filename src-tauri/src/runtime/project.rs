#[path = "project_instruction_files.rs"]
mod instruction_files;
#[path = "project_reference_cleanup.rs"]
pub(crate) mod reference_cleanup;
use super::link_inspection;
#[path = "project_auto_relink.rs"]
pub(crate) mod auto_relink;
#[path = "project_skill_read.rs"]
mod skill_read;
#[path = "project_auto_manage.rs"]
pub(crate) mod auto_manage;
#[path = "project_preview.rs"]
pub(crate) mod preview;
#[path = "project_resource_discovery.rs"]
pub(crate) mod resource_discovery;
#[path = "project_auto_import.rs"]
pub(crate) mod auto_import;
#[path = "project_existing.rs"]
mod existing;
#[path = "shared_skills.rs"]
pub(crate) mod shared_skills;

pub(crate) fn inspect_existing(home: &std::path::Path, path: &str, agent: &str) -> Result<crate::models::project::ProjectResourceInspection, crate::errors::AppError> { existing::inspect(home, path, agent) }
use super::{
    filesystem::{replace_file_atomically_with_mode, sha256},
    skill_checksum::{add_file_record as add_skill_file_record, finish as finish_skill_checksum},
    library::{guarded_library_path, read_library_at_home},
    path_guard::{boundaries, boundary, is_safe_relative_path},
};
use crate::{errors::AppError, models::project::*};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_FILES: usize = 5000;
const SKILL_STAGE_PREFIX: &str = ".ageneat-stage-";

pub(crate) fn failure(reason: &str, path: &str) -> AppError {
    let mut error = AppError::precondition_failed();
    error.params.insert("reason".into(), reason.into());
    error.params.insert("path".into(), path.into());
    error
}

pub(super) fn guard(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(relative) || relative.chars().any(char::is_control) {
        return Err(AppError::path_out_of_bounds());
    }
    let mut path = root.to_path_buf();
    for part in Path::new(relative).components() {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(failure("unsafePath", relative));
            }
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(failure("readFailed", relative)),
        }
    }
    Ok(path)
}
pub(super) fn project_root(home: &Path, path: &str) -> Result<PathBuf, AppError> {
    if !Path::new(path).is_absolute() {
        return Err(failure("invalidFolder", path));
    }
    // 目录缺失与读取失败分开，避免过滤权限问题。 / Separate missing paths from read failures to avoid hiding permission errors.
    let root = fs::canonicalize(path).map_err(|error| failure(
        if error.kind() == std::io::ErrorKind::NotFound { "missingFolder" } else { "readFailed" }, path,
    ))?;
    let home = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    // Home 仅允许用户级配置；别名也按真实路径判断。 / Home is user-scope only, including canonical aliases.
    if root == home { return Err(failure("homeFolder", path)); }
    if !root.is_dir()
        || root.parent().is_none()
        || root.starts_with(home.join(".ageneat"))
        || boundaries()
            .values()
            .any(|scope| root.starts_with(home.join(&scope.scan_root)))
    {
        return Err(failure("invalidFolder", path));
    }
    Ok(root)
}
pub(crate) fn validate_project_folder(home: &Path, path: &str) -> Result<(), AppError> {
    project_root(home, path).map(|_| ())
}

pub(crate) fn clear_all_project_ageneat(
    home: &Path,
) -> Result<ProjectAgeneatCleanupResult, AppError> {
    let directory = guard(home, ".ageneat/projects")?;
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ProjectAgeneatCleanupResult::default());
        }
        Err(_) => return Err(AppError::operation_failed()),
    };
    let mut roots = BTreeSet::new();
    for entry in entries
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| AppError::operation_failed())?
    {
        if roots.len() >= MAX_FILES {
            return Err(AppError::precondition_failed());
        }
        let id = entry.file_name().to_string_lossy().into_owned();
        if uuid::Uuid::parse_str(&id).is_err() {
            continue;
        }
        let file = read_file(home, &info_path(&id)?)?;
        if file.bytes.is_none() {
            continue;
        }
        let info: ProjectInfo = json(&file)?;
        if info.project_id != id {
            return Err(AppError::precondition_failed());
        }
        if !Path::new(&info.path).exists() {
            continue;
        }
        roots.insert(project_root(home, &info.path)?);
    }
    let mut result = ProjectAgeneatCleanupResult::default();
    for root in roots {
        let path = root.join(".ageneat");
        let removal = match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                crate::platform::remove_directory_symlink(&path)
            }
            Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(&path),
            Ok(_) => Err(std::io::Error::other("project .ageneat is not a directory")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => Err(error),
        };
        if removal.is_ok() {
            result
                .removed_paths
                .push(path.to_string_lossy().into_owned());
        } else {
            result
                .failed_paths
                .push(path.to_string_lossy().into_owned());
        }
    }
    Ok(result)
}

pub(super) fn read_file(root: &Path, relative: &str) -> Result<ProjectFile, AppError> {
    read_file_at(guard(root, relative)?, relative)
}

// 原生只读配置可沿链接读取，Ageneat 元数据与写入仍走严格校验。 / Native read-only configs may follow links; metadata and mutations stay guarded.
pub(super) fn read_native_file(root: &Path, relative: &str, agent: &str, scope: WriteScope) -> Result<ProjectFile, AppError> {
    if !scope.allowed(agent, relative) { return Err(AppError::path_out_of_bounds()); }
    read_file_at(super::path_guard::read_only_path(root, relative)?, relative)
}

fn read_file_at(path: PathBuf, relative: &str) -> Result<ProjectFile, AppError> {
    match fs::metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ProjectFile { direct_target: None, content_hash: None,
            target: None,
            path: relative.into(),
            bytes: None,
            hash: None,
            directory: false,
        }),
        Err(_) => Err(failure("readFailed", relative)),
        Ok(meta) => {
            if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
                return Err(failure("invalidFile", relative));
            }
            let mut bytes = Vec::new();
            fs::File::open(path)
                .map_err(|_| failure("readFailed", relative))?
                .take(MAX_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| failure("readFailed", relative))?;
            if bytes.len() > MAX_BYTES {
                return Err(failure("tooLarge", relative));
            }
            Ok(ProjectFile { direct_target: None, content_hash: None,
                target: None,
                path: relative.into(),
                hash: Some(sha256(&bytes)),
                bytes: Some(bytes),
                directory: false,
            })
        }
    }
}
fn json<T: serde::de::DeserializeOwned>(file: &ProjectFile) -> Result<T, AppError> {
    serde_json::from_slice(file.bytes.as_deref().ok_or_else(AppError::not_found)?)
        .map_err(|_| failure("invalidFile", &file.path))
}
fn encode<T: Serialize>(value: &T) -> Result<Vec<u8>, AppError> {
    serde_json::to_vec_pretty(value).map_err(|_| AppError::operation_failed())
}
fn store(root: &Path, relative: &str, bytes: &[u8]) -> Result<(), AppError> {
    let path = guard(root, relative)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| failure("writeFailed", relative))?;
    let path = guard(root, relative)?;
    replace_file_atomically_with_mode(&path, bytes, Some(0o600))?;
    sync_parent(&path)
}
fn sync_parent(path: &Path) -> Result<(), AppError> {
    crate::platform::filesystem::sync_parent(path)
        .map_err(|_| failure("writeFailed", &path.to_string_lossy()))
}
fn info_path(id: &str) -> Result<String, AppError> {
    if uuid::Uuid::parse_str(id).is_err() {
        return Err(AppError::invalid_request());
    }
    Ok(format!(".ageneat/projects/{id}/project.json"))
}
fn operation_path(id: &str) -> Result<String, AppError> {
    info_path(id)?;
    Ok(format!(".ageneat/tmp/projects/{id}/operation.json"))
}
fn lock_path(agent: &str) -> Result<String, AppError> {
    Ok(format!(
        ".ageneat/{}/project-lock.json",
        boundary(agent)?.directory
    ))
}

// 两种入口共用执行器，用户级仅开放 Adapter 声明的 Home 相对路径。 / Both entries share execution; user writes are restricted to declared Home-relative paths.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum WriteScope {
    Project,
    User,
    Shared,
}
impl WriteScope {
    fn root(self, home: &Path, path: &str) -> Result<PathBuf, AppError> {
        if self == Self::Project {
            return project_root(home, path);
        }
        let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
        // 比较真实目录，避免 Windows 扩展路径前缀造成误拒绝。 / Compare real directories to accept Windows extended-path spelling.
        if !Path::new(path).is_absolute()
            || fs::canonicalize(path).map_err(|_| AppError::path_out_of_bounds())? != root {
            return Err(AppError::path_out_of_bounds());
        }
        Ok(root)
    }
    fn identity(
        self,
        home: &Path,
        root: &Path,
        agent: &str,
        create: bool,
    ) -> Result<Option<ProjectInfo>, AppError> {
        if self == Self::Project {
            return identity(home, root, create);
        }
        let b = boundary(agent)?;
        if (self == Self::Shared) != b.shared_lock_path.is_some() { return Err(AppError::unsupported()); }
        Ok(Some(ProjectInfo {
            project_id: agent.into(),
            name: agent.into(),
            path: root.to_string_lossy().into(),
        }))
    }
    fn files(self, agent: &str) -> Result<&'static [String], AppError> {
        let b = boundary(agent)?;
        Ok(if self != Self::Project {
            &b.user_files
        } else {
            &b.project_files
        })
    }
    fn skill_prefix(self, agent: &str) -> Result<&'static str, AppError> {
        let b = boundary(agent)?;
        if self != Self::Project {
            Ok(&b.skill_root)
        } else {
            b.project_skill_root
                .as_deref()
                .ok_or_else(AppError::unsupported)
        }
    }
    // 发现包含兼容目录，新增写入仍由 skill_prefix 限定原生目录。 / Discover compatible roots; skill_prefix still limits new writes to the native root.
    fn discovery_skill_roots(self, agent: &str) -> Result<Vec<&'static str>, AppError> {
        let mut roots = vec![self.skill_prefix(agent)?];
        if self == Self::Project { roots.extend(boundary(agent)?.project_compatible_skill_roots.iter().map(String::as_str)); }
        Ok(roots)
    }
    fn skill_root(self, agent: &str, path: &str) -> Option<String> {
        self.discovery_skill_roots(agent).ok()?.into_iter().find_map(|root| {
            let name = path.strip_prefix(&format!("{root}/"))?.split('/').next()?;
            (!name.is_empty()).then(|| format!("{root}/{name}"))
        })
    }
    fn is_skill(self, agent: &str, path: &str) -> bool {
        self.skill_root(agent, path).as_deref() == Some(path)
    }
    fn allowed(self, agent: &str, path: &str) -> bool {
        is_safe_relative_path(path)
            && !path.chars().any(char::is_control)
            && (self
                .files(agent)
                .is_ok_and(|files| files.iter().any(|file| file == path))
                || self.skill_root(agent, path).is_some() || instruction_files::allowed(self, agent, path))
    }
    fn writable(self, agent: &str, path: &str) -> bool {
        self.allowed(agent, path) && (self.skill_root(agent, path).is_none()
            || self.skill_prefix(agent).is_ok_and(|root| path.starts_with(&format!("{root}/"))))
    }
    fn lock_path(self, agent: &str) -> Result<String, AppError> {
        if self == Self::Project {
            return lock_path(agent);
        }
        if self == Self::Shared {
            let path = boundary(agent)?.shared_lock_path.as_deref().ok_or_else(AppError::unsupported)?;
            if !is_safe_relative_path(path) || !path.starts_with(".ageneat/agents/") { return Err(AppError::path_out_of_bounds()); }
            return Ok(path.into());
        }
        Ok(format!(
            ".ageneat/agents/{}/agent-lock.json",
            boundary(agent)?.directory
        ))
    }
    fn operation_path(self, id: &str) -> Result<String, AppError> {
        if self == Self::Project {
            return operation_path(id);
        }
        if self == Self::Shared {
            return Ok(format!(".ageneat/tmp/agents/{}/operation.json", Path::new(&self.lock_path(id)?).parent().unwrap().file_name().unwrap().to_string_lossy()));
        }
        Ok(format!(
            ".ageneat/tmp/agents/{}/operation.json",
            boundary(id)?.directory
        ))
    }
    fn decode_lock(self, bytes: &[u8]) -> Result<ProjectLock, AppError> {
        if self == Self::Project {
            return serde_json::from_slice(bytes).map_err(|_| AppError::invalid_request());
        }
        let lock: AgentLock =
            serde_json::from_slice(bytes).map_err(|_| AppError::invalid_request())?;
        Ok(ProjectLock { api_configuration: lock.api_configuration,
            schema_version: lock.schema_version,
            project_id: lock.agent_id.clone(),
            agent_id: lock.agent_id,
            updated_at: lock.updated_at,
            resources: lock.resources,
            outputs: lock.outputs,
            git_ignore_mode: None,
            git_ignore_entries: vec![],
        })
    }
    fn encode_lock(self, lock: &ProjectLock) -> Result<Vec<u8>, AppError> {
        if self == Self::Project {
            return encode(lock);
        }
        encode(&AgentLock { api_configuration: lock.api_configuration.clone(),
            schema_version: lock.schema_version.clone(),
            agent_id: lock.agent_id.clone(),
            updated_at: lock.updated_at.clone(),
            resources: lock.resources.clone(),
            outputs: lock.outputs.clone(),
        })
    }
}

pub(crate) fn read_agent_lock(home: &Path, agent: &str) -> Result<Option<AgentLock>, AppError> {
    let file = read_file(home, &WriteScope::User.lock_path(agent)?)?;
    if file.bytes.is_none() {
        return Ok(None);
    }
    let lock: AgentLock = json(&file)?;
    if lock.agent_id != agent || lock.schema_version != "1.0" {
        return Err(failure("identityConflict", &file.path));
    }
    for output in &lock.outputs {
        if !WriteScope::User.allowed(agent, &output.path) {
            return Err(AppError::path_out_of_bounds());
        }
    }
    Ok(Some(lock))
}
// 缺失时仅创建空 Lock，不扫描或接管原生资源。 / Create only a missing empty lock, without scanning or adopting native resources.
pub(crate) fn ensure_agent_lock(home: &Path, agent: &str) -> Result<AgentLock, AppError> {
    if let Some(mut lock) = read_agent_lock(home, agent)? {
        if pending_agent(home, agent)?.is_some() { return Ok(lock); }
        let before = encode(&lock)?;
        let mut removed = std::collections::HashSet::new();
        // 仅清除用户级保护归属，不改原生配置。 / Clear protected user ownership only, preserving native files.
        let mut empty_paths = std::collections::HashSet::new();
        for output in &mut lock.outputs {
            let before_count = output.entries.len() + output.owned_keys.len() + output.plugin_keys.len();
            output.plugin_keys.clear();
            output.entries.retain(|entry| {
                let protected = entry.key_path.get(1).is_some_and(|name| super::resource_policy::is_read_only(agent, "mcp", name));
                if protected { removed.insert(entry.resource_id.clone()); }
                !protected
            });
            output.owned_keys.retain(|name| !super::resource_policy::is_read_only(agent, "mcp", name));
            if before_count > 0 && output.entries.is_empty() && output.owned_keys.is_empty() && output.plugin_keys.is_empty() { empty_paths.insert(output.path.clone()); }
        }
        lock.resources.retain(|reference| !removed.contains(&reference.resource_id) && !reference.resource_id.starts_with("plugin/"));
        lock.outputs.retain(|output| !empty_paths.contains(&output.path));
        if encode(&lock)? != before {
            lock.updated_at = chrono::Utc::now().to_rfc3339();
            store(home, &WriteScope::User.lock_path(agent)?, &encode(&lock)?)?;
        }
        return Ok(lock);
    }
    let relative = WriteScope::User.lock_path(agent)?;
    let lock = AgentLock { api_configuration: None,
        schema_version: "1.0".into(), agent_id: agent.into(),
        updated_at: chrono::Utc::now().to_rfc3339(), resources: vec![], outputs: vec![],
    };
    let path = guard(home, &relative)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| failure("writeFailed", &relative))?;
    let path = guard(home, &relative)?;
    super::filesystem::write_file_if_absent(&path, &encode(&lock)?)?;
    sync_parent(&path)?;
    read_agent_lock(home, agent)?.ok_or_else(AppError::not_found)
}

pub(crate) fn user_snapshot(
    home: &Path,
    input: &AgentConfigurationInput,
) -> Result<ProjectSnapshot, AppError> {
    let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    snapshot_in(
        home,
        &ProjectInput { existing_resources: input.existing_resources.clone(), plugin_removal: None, plugin_state: input.plugin_state.clone(), removed_resources: input.removed_resources.clone(), instruction: input.instruction.clone(), instruction_files: input.instruction_files.clone(),
            skill_modes: input.skill_modes.clone(),
            path: root.to_string_lossy().into(),
            agent_id: input.agent_id.clone(),
            resources: input.resources.clone(),
            git_ignore_mode: None,
        },
        WriteScope::User,
    )
}

// 初始化登记与配置应用分离：读取快照不会清理文件，提交仅创建 Lock。 / Adoption reads without cleanup and only creates a lock.
pub(crate) fn initial_agent_lock_snapshot(home: &Path, input: &AgentConfigurationInput) -> Result<ProjectSnapshot, AppError> {
    let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    configuration_snapshot(home, &ProjectInput { existing_resources: vec![], plugin_removal: None, plugin_state: None, removed_resources: vec![], instruction: None, instruction_files: vec![],
        skill_modes: Default::default(),
        path: root.to_string_lossy().into(), agent_id: input.agent_id.clone(),
        resources: input.resources.clone(), git_ignore_mode: None,
    }, WriteScope::User, true)
}

pub(crate) fn create_initial_agent_lock(home: &Path, request: &InitialAgentLockRequest) -> Result<(), AppError> {
    use crate::models::initialization::InitializationStage;
    if super::initialization::get_initialization_status_at_home(home)?.status == InitializationStage::Done {
        return Err(AppError::precondition_failed());
    }
    let scope = WriteScope::User;
    let lock_path = scope.lock_path(&request.agent_id)?;
    if read_file(home, &lock_path)?.bytes.is_some() { return Ok(()); }
    if request.plans.len() > MAX_FILES { return Err(AppError::invalid_request()); }
    let mut resources = Vec::new();
    let mut ids = BTreeSet::new();
    let mut outputs: BTreeMap<String, ProjectOutput> = BTreeMap::new();
    for plan in &request.plans {
        if plan.snapshot.input.agent_id != request.agent_id || plan.snapshot.lock.is_some()
            || !plan.conflicts.is_empty() || !plan.retained_paths.is_empty()
            || encode(&plan.resources)? != encode(&plan.snapshot.input.resources)?
        { return Err(AppError::invalid_request()); }
        let fresh = initial_agent_lock_snapshot(home, &AgentConfigurationInput { existing_resources: vec![], plugin_state: None, removed_resources: vec![], instruction: None, instruction_files: vec![],
            skill_modes: Default::default(),
            agent_id: request.agent_id.clone(), resources: plan.snapshot.input.resources.clone(),
        })?;
        if encode(&fresh)? != encode(&plan.snapshot)? { return Err(failure("previewExpired", &fresh.input.path)); }
        if plan.writes.is_empty() && plan.skills.is_empty() { return Err(AppError::invalid_request()); }
        for reference in plan.resources.iter().filter(|reference| !reference.resource_id.starts_with("instruction/") && !reference.resource_id.starts_with("plugin/")) {
            if !ids.insert(reference.resource_id.clone()) { return Err(AppError::invalid_request()); }
            resources.push(reference.clone());
        }
        for write in &plan.writes {
            if !scope.files(&request.agent_id)?.contains(&write.path) { return Err(AppError::path_out_of_bounds()); }
            let current = fresh.files.iter().find(|file| file.path == write.path).ok_or_else(AppError::invalid_request)?;
            if current.hash.is_none() || current.bytes != write.bytes {
                return Err(AppError::precondition_failed());
            }
            if super::path_guard::boundary(&request.agent_id)?
                .instruction_files
                .contains(&write.path)
            {
                continue;
            }
            let boundary = super::path_guard::boundary(&request.agent_id)?;
            if boundary.plugin_config_path.as_deref() == Some(&write.path) && !boundary.mcp_config_paths.contains(&write.path) { continue; }
            if boundary.plugin_config_path.as_deref() == Some(&write.path) && write.entries.is_empty() && write.owned_keys.is_empty() { continue; }
            let output = outputs.entry(write.path.clone()).or_insert(ProjectOutput {
                plugin_keys: vec![],
                mode: None,
                target: None,
                expected_hash: None,
                entries: vec![],
                path: write.path.clone(),
                hash: if write.track_hash {
                    current.hash.clone()
                } else {
                    None
                },
                owned_keys: vec![],
            });
            if write.track_hash { output.hash = current.hash.clone(); }
            if output.hash.is_some() && output.hash != current.hash { return Err(AppError::precondition_failed()); }
            validate_entry_write(true, &request.agent_id, current, write, None, &plan.resources)?;
            for entry in &write.entries {
                if entry_at(&entry_document(&write.path, current.bytes.as_deref())?, &entry.key_path) != Some(&entry.value) { return Err(AppError::precondition_failed()); }
                if !output.entries.iter().any(|existing| existing.resource_id == entry.resource_id) { output.entries.push(entry.clone()); }
            }
            for key in &write.owned_keys {
                if !output.owned_keys.contains(key) { output.owned_keys.push(key.clone()); }
            }
        }
        for skill in &plan.skills {
            let id = skill
                .resource_id
                .as_ref()
                .ok_or_else(AppError::invalid_request)?;
            let expected = format!(
                "{}/{}",
                scope.skill_prefix(&request.agent_id)?,
                id.strip_prefix("skill/")
                    .ok_or_else(AppError::invalid_request)?
            );
            if skill.path != expected {
                return Err(AppError::path_out_of_bounds());
            }
            let current = fresh
                .files
                .iter()
                .find(|file| file.path == skill.path && file.directory)
                .ok_or_else(AppError::invalid_request)?;
            let source = fresh
                .resources
                .iter()
                .find(|resource| &resource.resource_id == id && resource.kind == "skill")
                .and_then(|resource| resource.files.first())
                .ok_or_else(AppError::invalid_request)?;
            if current.hash.is_none() || current.hash != source.hash {
                return Err(AppError::precondition_failed());
            }
            outputs.insert(
                skill.path.clone(),
                ProjectOutput {
                    plugin_keys: vec![],
                    mode: Some(SkillWriteMode::Copy),
                    target: None,
                    expected_hash: None,
                    entries: vec![],
                    path: skill.path.clone(),
                    hash: current.hash.clone(),
                    owned_keys: vec![],
                },
            );
        }
    }
    let lock = AgentLock { api_configuration: None, schema_version: "1.0".into(), agent_id: request.agent_id.clone(), updated_at: chrono::Utc::now().to_rfc3339(), resources, outputs: outputs.into_values().collect() };
    let path = guard(home, &lock_path)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| failure("writeFailed", &lock_path))?;
    let path = guard(home, &lock_path)?;
    super::filesystem::write_file_if_absent(&path, &encode(&lock)?)?;
    sync_parent(&path)
}

fn git_ignore_path(mode: &ProjectGitIgnoreMode) -> &'static str {
    match mode {
        ProjectGitIgnoreMode::Gitignore => ".gitignore",
        ProjectGitIgnoreMode::GitInfoExclude => ".git/info/exclude",
    }
}

fn is_git_ignore_path(path: &str) -> bool {
    matches!(path, ".gitignore" | ".git/info/exclude")
}

fn git_ignore_pattern(path: &str) -> String {
    format!(
        "/{}",
        path.replace('\\', "\\\\")
            .replace('*', "\\*")
            .replace('?', "\\?")
            .replace('[', "\\[")
            .replace(']', "\\]")
            .replace(' ', "\\ ")
    )
}

fn update_git_ignore_entries(text: String, remove: &BTreeSet<String>, add: &BTreeSet<String>) -> (String, BTreeSet<String>) {
    let mut output = text
        .split_inclusive('\n')
        .filter(|line| !remove.contains(line.trim_end_matches(['\r', '\n'])))
        .collect::<String>();
    let mut existing = output
        .lines()
        .map(|line| line.trim_end_matches('\r').to_owned())
        .collect::<BTreeSet<_>>();
    let mut added = BTreeSet::new();
    for entry in add {
        if existing.insert(entry.clone()) {
            if !output.is_empty() && !output.ends_with('\n') {
                output.push('\n');
            }
            output.push_str(entry);
            output.push('\n');
            added.insert(entry.clone());
        }
    }
    (output, added)
}

pub(crate) fn is_managed(path: &str, agent_id: &str) -> Result<bool, AppError> {
    Ok(read_lock(path, agent_id)?.is_some())
}

pub(crate) fn launch_initial_session(home: &Path, path: &str, agent_id: &str) -> Result<(), AppError> {
    let root = project_root(home, path)?;
    let root_path = root.to_string_lossy().into_owned();
    if !is_managed(&root_path, agent_id)? {
        return Err(AppError::precondition_failed());
    }
    let scope = boundary(agent_id)?;
    let executable = scope.resume_executable.as_ref().ok_or_else(AppError::unsupported)?;
    if scope.initial_args.is_empty() {
        return Err(AppError::unsupported());
    }
    crate::platform::terminal::launch("system", &crate::runtime::session::TerminalCommand {
        cwd: root_path,
        executable: executable.clone(),
        args: scope.initial_args.clone(),
    })
}

pub(crate) fn launch_new_session(home: &Path, request: &ProjectNewSessionRequest) -> Result<(), AppError> {
    let root = project_root(home, &request.path)?;
    let scope = boundary(&request.agent_id)?;
    let executable = scope.new_executable.as_ref().ok_or_else(AppError::unsupported)?;
    crate::platform::terminal::launch("system", &crate::runtime::session::TerminalCommand {
        cwd: root.to_string_lossy().into_owned(),
        executable: executable.clone(),
        args: scope.new_args.clone(),
    })
}

pub(crate) fn read_lock(path: &str, agent_id: &str) -> Result<Option<ProjectLock>, AppError> {
    let root = Path::new(path);
    if !root.is_absolute() {
        return Err(AppError::invalid_request());
    }
    if !root.exists() {
        return Ok(None);
    }
    for ancestor in root.ancestors() {
        if fs::symlink_metadata(ancestor)
            .map_err(|_| AppError::scan_failed())?
            .file_type()
            .is_symlink()
        {
            return Err(AppError::path_out_of_bounds());
        }
    }
    // 只读当前 Agent 的固定 lock 文件，不扫描项目内容。 / Read only the current Agent's fixed lock file, never scan project content.
    let file = read_file(root, &lock_path(agent_id)?)?;
    if file.bytes.is_none() {
        return Ok(None);
    }
    let lock: ProjectLock = json(&file)?;
    if lock.agent_id != agent_id {
        return Ok(None);
    }
    if lock.schema_version != "1.0" || uuid::Uuid::parse_str(&lock.project_id).is_err() {
        return Err(AppError::invalid_request());
    }
    Ok(Some(lock))
}

// 展示检查只读目标，不创建项目身份、不清理暂存目录。 / Display inspection reads targets without creating identity or cleaning staging directories.
pub(crate) fn inspect_configuration(home: &Path, path: &str, agent: &str, scope: WriteScope) -> Result<Vec<ProjectFile>, AppError> {
    inspect_configuration_filtered(home, path, agent, scope, true)
}

// Plugin 展示不读取 Skill 内容；编辑器仍使用完整检查。 / Plugin display skips Skill content; editors retain full inspection.
pub(crate) fn inspect_configuration_filtered(home: &Path, path: &str, agent: &str, scope: WriteScope, include_skills: bool) -> Result<Vec<ProjectFile>, AppError> {
    // 用户级检查固定使用系统 Home，不接受前端指定根目录。 / User inspection uses the system home, never a frontend-supplied root.
    let root = match scope {
        WriteScope::User | WriteScope::Shared => fs::canonicalize(home).map_err(|_| AppError::operation_failed())?,
        WriteScope::Project => scope.root(home, path)?,
    };
    let lock_file = read_file(&root, &scope.lock_path(agent)?)?;
    let lock = lock_file.bytes.as_deref().map(|bytes| scope.decode_lock(bytes)).transpose()?;
    if lock.as_ref().is_some_and(|lock| lock.agent_id != agent || lock.schema_version != "1.0" || lock.outputs.len() > MAX_FILES) { return Err(AppError::invalid_request()); }
    let boundary = super::path_guard::boundary(agent)?;
    let instructions = if scope == WriteScope::User {
        &boundary.instruction_files
    } else {
        &boundary.project_instruction_files
    };
    let mut paths = lock
        .as_ref()
        .map(|lock| {
            lock.outputs
                .iter()
                .map(|output| output.path.clone())
                .collect::<BTreeSet<_>>()
        })
        .unwrap_or_default();
    paths.extend(
        instructions
            .iter()
            .filter(|path| scope.allowed(agent, path))
            .cloned(),
    );
    instruction_files::collect(&root, scope, agent, &mut paths)?;
    // 项目 Plugin 概览读取原生内容，不依赖 Lock 条目。 / Project plugin overview reads native content independently of lock entries.
    let plugin_path = if scope == WriteScope::Project {
        boundary.plugin_config_path.as_ref()
    } else {
        None
    };
    if let Some(path) = plugin_path.filter(|path| scope.allowed(agent, path)) {
        paths.insert(path.clone());
    }

    paths
        .iter()
        .filter(|path| include_skills || !scope.is_skill(agent, path))
        .map(|path| {
            if !scope.allowed(agent, path) {
                return Err(AppError::path_out_of_bounds());
            }
            if scope.is_skill(agent, path) {
                skill_read::file(home, &root, path)
            } else {
                let file = read_native_file(&root, path, agent, scope)?;
                let has_entries = lock.as_ref().is_some_and(|lock| {
                    lock.outputs
                        .iter()
                        .any(|output| output.path == *path && !output.entries.is_empty())
                });
                Ok(
                    if instructions.contains(path) || instruction_files::allowed(scope, agent, path) || has_entries || plugin_path == Some(path) {
                        file
                    } else {
                        ProjectFile { content_hash: None,
                            bytes: None,
                            ..file
                        }
                    },
                )
            }
        })
        .collect()
}

pub(crate) fn git_info_exclude_available(home: &Path, path: &str) -> Result<bool, AppError> {
    let root = project_root(home, path)?;
    Ok(guard(&root, ".git")?.is_dir())
}

fn output_changed(home: &Path, root: &Path, agent: &str, output: &ProjectOutput) -> Result<bool, AppError> {
    if !allowed(agent, &output.path) {
        return Err(AppError::path_out_of_bounds());
    }
    if is_skill_directory_output(agent, &output.path) {
        if output.mode == Some(SkillWriteMode::Symlink) { return Ok(!skill_output_matches(home, root, output)?); }
        return Ok(skill_node_hash(root, &output.path)?.as_deref() != output.expected_hash.as_deref().or(output.hash.as_deref()));
    }
    let file = read_file(root, &output.path)?;
    if file.bytes.is_some() && !output.entries.is_empty() {
        let document = entry_document(&output.path, file.bytes.as_deref())?;
        if output.entries.iter().any(|entry| entry_at(&document, &entry.key_path).is_some_and(|value| value != &entry.value)) { return Ok(true); }
    }
    Ok(output.hash.is_some() && file.bytes.is_some()
        && (file.hash.as_deref() != output.expected_hash.as_deref().or(output.hash.as_deref())))
}

fn remove_output(root: &Path, agent: &str, output: &ProjectOutput) -> Result<(), AppError> {
    if !allowed(agent, &output.path) {
        return Err(AppError::path_out_of_bounds());
    }
    if is_skill_directory_output(agent, &output.path) { return remove_skill_node(root, &output.path); }
    // 条目状态不拥有整个共享配置文件。 / Entry state does not own the entire shared configuration file.
    if output.hash.is_none() { return Ok(()); }
    let path = guard(root, &output.path)?;
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(failure("writeFailed", &output.path)),
    };
    if is_skill_directory_output(agent, &output.path) {
        if !metadata.is_dir() {
            return Err(failure("invalidFile", &output.path));
        }
        fs::remove_dir_all(&path).map_err(|_| failure("writeFailed", &output.path))?;
    } else {
        if !metadata.is_file() {
            return Err(failure("invalidFile", &output.path));
        }
        fs::remove_file(&path).map_err(|_| failure("writeFailed", &output.path))?;
    }
    sync_parent(&path)
}

fn remove_lock(root: &Path, agent: &str) -> Result<(), AppError> {
    let relative = lock_path(agent)?;
    let path = guard(root, &relative)?;
    match fs::remove_file(&path) {
        Ok(()) => sync_parent(&path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(failure("writeFailed", &relative)),
    }
}

fn any_project_lock(root: &Path) -> Result<bool, AppError> {
    for (agent, scope) in boundaries() {
        if scope.project_files.is_empty() {
            continue;
        }
        if read_file(root, &lock_path(agent)?)?.bytes.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn inspect_clear(home: &Path, request: &ProjectClearRequest) -> Result<ProjectClearCheck, AppError> {
    let root = project_root(home, &request.path)?;
    let path = root.to_string_lossy().into_owned();
    let lock = read_lock(&path, &request.agent_id)?.ok_or_else(AppError::not_found)?;
    let mut modified_paths = Vec::new();
    for output in &lock.outputs {
        if output_changed(home, &root, &request.agent_id, output)? {
            modified_paths.push(output.path.clone());
        }
    }
    modified_paths.sort();
    let lock_hash = read_file(&root, &lock_path(&request.agent_id)?)?.hash.ok_or_else(AppError::not_found)?;
    let scope = boundary(&request.agent_id)?;
    let mut files = Vec::new();
    for output in &lock.outputs {
        if output.hash.is_none() && (scope.plugin_config_path.as_deref() == Some(&output.path) || scope.mcp_config_paths.contains(&output.path)) {
            files.push(read_file(&root, &output.path)?);
        }
    }
    Ok(ProjectClearCheck { modified_paths, lock_hash, outputs: lock.outputs, files })
}

#[cfg(test)]
pub(crate) fn clear(home: &Path, request: &ProjectClearRequest, mode: ProjectClearMode) -> Result<ProjectClearResult, AppError> {
    clear_with_plan(home, request, mode, None)
}

// 原生端独立验证条目归属及快照，禁止删除共享文件中的未纳管配置。 / Independently validate ownership and snapshots; preserve unmanaged shared configuration.
fn validate_clear_writes(root: &Path, agent: &str, lock: &ProjectLock, plan: Option<&ProjectClearPlan>) -> Result<Vec<ProjectClearWrite>, AppError> {
    let scope = boundary(agent)?;
    if let Some(plan) = plan {
        if read_file(root, &lock_path(agent)?)?.hash.as_deref() != Some(&plan.lock_hash) { return Err(failure("previewExpired", &lock_path(agent)?)); }
    }
    let writes = plan.map(|p| p.writes.as_slice()).unwrap_or_default();
    let mut checked = BTreeSet::new();
    for output in &lock.outputs {
        if output.hash.is_some() { continue; }
        let is_mcp = scope.mcp_config_paths.contains(&output.path);
        let is_plugin = scope.plugin_config_path.as_deref() == Some(&output.path);
        if !is_mcp && !is_plugin { continue; }
        let plugin_keys = if is_plugin { if is_mcp { &output.plugin_keys } else { &output.owned_keys } } else { &output.plugin_keys[..0] };
        if output.entries.is_empty() && plugin_keys.is_empty() { continue; }
        let current = read_file(root, &output.path)?;
        if current.bytes.is_none() { continue; }
        let write = writes.iter().find(|w| w.path == output.path).ok_or_else(AppError::invalid_request)?;
        if current.hash.as_deref() != Some(&write.expected_hash) { return Err(failure("previewExpired", &output.path)); }
        if write.bytes.len() > MAX_BYTES { return Err(AppError::invalid_request()); }
        let mut expected = entry_document(&output.path, current.bytes.as_deref())?;
        let mut keys: Vec<Vec<String>> = output.entries.iter().map(|entry| entry.key_path.clone()).collect();
        for key in plugin_keys {
            keys.push(vec![scope.plugin_config_key.clone().ok_or_else(AppError::invalid_request)?, key.clone()]);
        }
        for key in keys {
            if key.len() != 2 || key[1].is_empty() || !(is_mcp && scope.mcp_config_key.as_ref() == Some(&key[0]) || is_plugin && scope.plugin_config_key.as_ref() == Some(&key[0])) { return Err(AppError::invalid_request()); }
            if let Some(group) = expected.get_mut(&key[0]) {
                group.as_object_mut().ok_or_else(AppError::invalid_request)?.remove(&key[1]);
            }
        }
        if entry_document(&output.path, Some(&write.bytes))? != expected { return Err(AppError::invalid_request()); }

        checked.insert(output.path.clone());
    }
    if writes.len() != checked.len() || writes.iter().any(|w| !checked.contains(&w.path)) { return Err(AppError::invalid_request()); }
    Ok(writes.to_vec())
}

pub(crate) fn clear_with_plan(home: &Path, request: &ProjectClearRequest, mode: ProjectClearMode, plan: Option<&ProjectClearPlan>) -> Result<ProjectClearResult, AppError> {
    let root = project_root(home, &request.path)?;
    let path = root.to_string_lossy().into_owned();
    let lock = read_lock(&path, &request.agent_id)?.ok_or_else(AppError::not_found)?;
    let mut failed_paths = Vec::new();
    if !matches!(mode, ProjectClearMode::RecordsOnly) {
        let writes = validate_clear_writes(&root, &request.agent_id, &lock, plan)?;
        for write in writes {
            let destination = guard(&root, &write.path)?;
            if replace_file_atomically_with_mode(&destination, &write.bytes, None).is_err() { failed_paths.push(write.path); }
        }
        for output in &lock.outputs {
            if remove_output(&root, &request.agent_id, output).is_err() { failed_paths.push(output.path.clone()); }
        }
    }
    // 清理失败时保留管理记录，便于重试剩余资源。 / Keep ownership records on partial failure so cleanup can be retried.
    if !failed_paths.is_empty() { failed_paths.sort(); failed_paths.dedup(); return Ok(ProjectClearResult { failed_paths }); }
    let lock_relative = lock_path(&request.agent_id)?;
    if remove_lock(&root, &request.agent_id).is_err() {
        failed_paths.push(lock_relative.clone());
    }
    if !failed_paths.iter().any(|path| path == &lock_relative) && !any_project_lock(&root)? {
        let info = guard(home, &info_path(&lock.project_id)?)?;
        let directory = info.parent().ok_or_else(AppError::operation_failed)?.to_path_buf();
        match fs::remove_file(&info) {
            Ok(()) => sync_parent(&info)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(failure("writeFailed", &info_path(&lock.project_id)?)),
        }
        match fs::remove_dir(&directory) {
            Ok(()) => sync_parent(&directory)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(failure("writeFailed", &directory.to_string_lossy())),
        }
    }
    if !failed_paths.iter().any(|path| path == &lock_relative) {
        let lock_file = guard(&root, &lock_relative)?;
        if let Some(parent) = lock_file.parent() {
            if parent.read_dir().is_ok_and(|mut entries| entries.next().is_none()) { fs::remove_dir(parent).map_err(|_| failure("writeFailed", &lock_relative))?; }
        }
        let metadata_root = guard(&root, ".ageneat")?;
        if metadata_root.read_dir().is_ok_and(|mut entries| entries.next().is_none()) { fs::remove_dir(&metadata_root).map_err(|_| failure("writeFailed", ".ageneat"))?; }
    }
    failed_paths.sort();
    failed_paths.dedup();
    Ok(ProjectClearResult { failed_paths })
}
pub(super) fn identity(home: &Path, root: &Path, create: bool) -> Result<Option<ProjectInfo>, AppError> {
    let path = root.to_string_lossy().into_owned();
    let directory = guard(home, ".ageneat/projects")?;
    if directory.exists() {
        let entries = fs::read_dir(directory)
            .map_err(|_| AppError::operation_failed())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| AppError::operation_failed())?;
        if entries.len() > MAX_FILES {
            return Err(AppError::precondition_failed());
        }
        for entry in entries {
            let id = entry.file_name().to_string_lossy().into_owned();
            if uuid::Uuid::parse_str(&id).is_err() {
                continue;
            }
            let file = read_file(home, &info_path(&id)?)?;
            if file.bytes.is_none() {
                continue;
            }
            let info: ProjectInfo = json(&file)?;
            if info.project_id != id {
                return Err(AppError::precondition_failed());
            }
            if info.path == path {
                return Ok(Some(info));
            }
        }
    }
    let mut found = BTreeSet::new();
    for (agent, scope) in boundaries() {
        if scope.project_files.is_empty() {
            continue;
        }
        let file = read_file(root, &lock_path(agent)?)?;
        if file.bytes.is_some() {
            let lock: ProjectLock = json(&file)?;
            found.insert(lock.project_id);
        }
    }
    if found.len() > 1 {
        return Err(failure("identityConflict", &path));
    }
    let id = if let Some(id) = found.into_iter().next() {
        let old = read_file(home, &info_path(&id)?)?;
        if old.bytes.is_some() {
            let old: ProjectInfo = json(&old)?;
            if Path::new(&old.path).exists()
                || read_file(home, &operation_path(&id)?)?.bytes.is_some()
            {
                return Err(failure("identityConflict", &path));
            }
        }
        id
    } else {
        if !create {
            return Ok(None);
        }
        uuid::Uuid::new_v4().to_string()
    };
    let info = ProjectInfo {
        project_id: id,
        name: root.file_name().unwrap().to_string_lossy().into_owned(),
        path,
    };
    if create {
        store(home, &info_path(&info.project_id)?, &encode(&info)?)?;
    }
    Ok(Some(info))
}
fn allowed(agent: &str, path: &str) -> bool { WriteScope::Project.allowed(agent, path) }
fn is_skill_directory_output(agent: &str, path: &str) -> bool { WriteScope::Project.is_skill(agent, path) }

fn cleanup_stale_skill_stages(root: &Path, agent: &str, write_scope: WriteScope) -> Result<(), AppError> {
    let Ok(skill_root) = write_scope.skill_prefix(agent) else { return Ok(()); };
    let directory = guard(root, skill_root)?;
    if !directory.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(&directory)
        .map_err(|_| failure("readFailed", skill_root))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| failure("readFailed", skill_root))?
    {
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with(SKILL_STAGE_PREFIX) {
            continue;
        }
        let path = entry.path();
        if fs::symlink_metadata(&path)
            .map_err(|_| failure("readFailed", skill_root))?
            .is_dir()
        {
            fs::remove_dir_all(path).map_err(|_| failure("writeFailed", skill_root))?;
        }
    }
    Ok(())
}

fn skill_hash_from_entries(
    root: &str,
    entries: impl IntoIterator<Item = (String, String)>,
) -> Result<String, AppError> {
    let prefix = format!("{root}/");
    let mut records = BTreeMap::new();
    for (path, hash) in entries {
        let relative = path
            .strip_prefix(&prefix)
            .ok_or_else(AppError::invalid_request)?;
        add_skill_file_record(&mut records, relative, &hash)?;
    }
    if records.is_empty() {
        return Err(AppError::invalid_request());
    }
    Ok(finish_skill_checksum(records))
}

fn collect_skill_hash_records(
    root: &Path,
    base: &str,
    relative: &str,
    records: &mut BTreeMap<String, String>,
    exclude_resource_meta: bool,
) -> Result<(), AppError> {
    let directory = guard(root, relative)?;
    let mut entries = fs::read_dir(&directory)
        .map_err(|_| failure("readFailed", relative))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| failure("readFailed", relative))?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let name = entry
            .file_name()
            .to_str()
            .ok_or_else(AppError::invalid_request)?
            .to_owned();
        let path = format!("{relative}/{name}");
        if exclude_resource_meta && relative == base && name == "resource-meta.json" {
            continue;
        }
        let absolute = guard(root, &path)?;
        let metadata = fs::metadata(&absolute).map_err(|_| failure("readFailed", &path))?;
        let child = path
            .strip_prefix(&format!("{base}/"))
            .ok_or_else(AppError::invalid_request)?;
        if metadata.is_dir() {
            records.insert(child.into(), format!("directory:{child}"));
            collect_skill_hash_records(root, base, &path, records, exclude_resource_meta)?;
        } else if metadata.is_file() {
            let file_hash = hash_skill_file(&absolute, &path)?;
            add_skill_file_record(records, child, &file_hash)?;
        } else {
            return Err(failure("invalidFile", &path));
        }
    }
    Ok(())
}

fn hash_skill_file(path: &Path, relative: &str) -> Result<String, AppError> {
    let mut file = fs::File::open(path).map_err(|_| failure("readFailed", relative))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|_| failure("readFailed", relative))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("sha256:{:x}", hasher.finalize()))
}

fn skill_directory_hash(root: &Path, directory: &str) -> Result<Option<String>, AppError> {
    let path = guard(root, directory)?;
    if !path.exists() {
        return Ok(None);
    }
    if !fs::metadata(&path)
        .map_err(|_| failure("readFailed", directory))?
        .is_dir()
    {
        return Err(failure("invalidFile", directory));
    }
    let mut records = BTreeMap::new();
    collect_skill_hash_records(root, directory, directory, &mut records, false)?;
    Ok(Some(finish_skill_checksum(records)))
}

fn skill_source_hash(root: &Path, directory: &str) -> Result<Option<String>, AppError> {
    let path = guard(root, directory)?;
    if !path.exists() {
        return Ok(None);
    }
    if !fs::metadata(&path)
        .map_err(|_| failure("readFailed", directory))?
        .is_dir()
    {
        return Err(failure("invalidFile", directory));
    }
    let mut records = BTreeMap::new();
    collect_skill_hash_records(root, directory, directory, &mut records, true)?;
    if records.is_empty() {
        return Err(failure("missingResource", directory));
    }
    Ok(Some(finish_skill_checksum(records)))
}

// 只允许 Skill 末级链接；父目录仍拒绝链接，绝不沿链接删除本体。 / Only a Skill leaf may be a link; parents remain guarded and removal never follows it.
fn skill_leaf(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(relative) { return Err(AppError::path_out_of_bounds()); }
    let (parent, name) = relative.rsplit_once('/').ok_or_else(AppError::invalid_request)?;
    Ok(guard(root, parent)?.join(name))
}
fn skill_node_hash(root: &Path, relative: &str) -> Result<Option<String>, AppError> {
    let path = skill_leaf(root, relative)?;
    if fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) {
        let target = fs::read_link(&path).map_err(|_| failure("readFailed", relative))?;
        return Ok(Some(super::filesystem::symlink_target_hash(&target)));
    }
    skill_directory_hash(root, relative)
}
// 返回最终目标；直接目标另行读取，节点哈希仅统一 Windows 前缀。 / Return resolved targets separately; node hashes only normalize Windows prefixes.
pub(crate) fn resolved_skill_target(home: &Path, path: &Path) -> std::io::Result<String> {
    let target = link_inspection::resolve_target(path)?;
    Ok(skill_target_label(home, &target))
}
fn skill_target_label(home: &Path, target: &Path) -> String {
    // canonicalize 可在 Windows 返回扩展路径；两端使用相同基准。 / Canonical paths may use Windows verbatim prefixes; compare the same bases.
    let canonical_home = fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf());
    let relative = target.strip_prefix(&canonical_home).or_else(|_| target.strip_prefix(home)).ok();
    if let Some(relative) = relative.filter(|path| path.starts_with(".ageneat/library")) {
        super::filesystem::path_to_manifest_string(relative)
    } else { target.to_string_lossy().into_owned() }
}
fn skill_file(home: &Path, root: &Path, relative: &str) -> Result<ProjectFile, AppError> {
    let path = skill_leaf(root, relative)?;
    let node = link_inspection::inspect_node(&path).ok();
    let target = if let Some(node) = node.as_ref().filter(|node| node.is_symlink()) {
        Some(skill_target_label(home, &node.resolved_target().map_err(|_| failure("readFailed", relative))?))
    } else { None };
    if let Some(target) = target.as_deref().filter(|target| target.starts_with(".ageneat/library/skills/")) {
        if !library_skill_target(home, target)?.is_dir() { return Err(failure("missingResource", relative)); }
    }
    Ok(ProjectFile { direct_target: node.as_ref().filter(|node| node.is_symlink()).and_then(|node| node.direct_target().ok()).map(|target| skill_target_label(home, &target)), content_hash: None, path: relative.into(), bytes: None, hash: skill_node_hash(root, relative)?, directory: true, target })
}
fn library_skill_target(home: &Path, target: &str) -> Result<PathBuf, AppError> {
    let relative = target.strip_prefix(".ageneat/library/skills/").ok_or_else(AppError::path_out_of_bounds)?;
    if relative.is_empty() { return Err(AppError::path_out_of_bounds()); }
    guarded_library_path(home, &format!("skills/{relative}"))
}
fn skill_output_matches(home: &Path, root: &Path, output: &ProjectOutput) -> Result<bool, AppError> {
    let current = skill_file(home, root, &output.path)?;
    if output.mode == Some(SkillWriteMode::Symlink) {
        let target = output.target.as_deref().ok_or_else(AppError::invalid_request)?;
        library_skill_target(home, target)?;
        return Ok(current.target.as_deref() == Some(target));
    }
    Ok(current.target.is_none() && current.hash == output.hash)
}
fn remove_skill_node(root: &Path, relative: &str) -> Result<(), AppError> {
    let path = skill_leaf(root, relative)?;
    let meta = match fs::symlink_metadata(&path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(failure("readFailed", relative)),
    };
    if meta.file_type().is_symlink() { crate::platform::remove_directory_symlink(&path) } else { fs::remove_dir_all(&path) }
        .map_err(|_| failure("writeFailed", relative))?;
    sync_parent(&path)
}

fn operation_skill_hash(
    root: &str,
    files: &[OperationFile],
    agent: &str,
    write_scope: WriteScope,
) -> Result<String, AppError> {
    skill_hash_from_entries(
        root,
        files.iter().filter_map(|file| {
            (write_scope.skill_root(agent, &file.path).as_deref() == Some(root)).then(|| {
                file.after_hash
                    .as_ref()
                    .map(|hash| (file.path.clone(), hash.clone()))
            })?
        }),
    )
}

fn verify_skill_outputs(
    home: &Path,
    root: &Path,
    agent: &str,
    outputs: &[ProjectOutput],
    write_scope: WriteScope,
) -> Result<(), AppError> {
    for output in outputs
        .iter()
        .filter(|output| write_scope.is_skill(agent, &output.path))
    {
        if !skill_output_matches(home, root, output)? {
            return Err(failure("skillChanged", &output.path));
        }
    }
    Ok(())
}

pub(crate) fn snapshot(home: &Path, input: &ProjectInput) -> Result<ProjectSnapshot, AppError> { snapshot_in(home, input, WriteScope::Project) }
fn snapshot_in(home: &Path, input: &ProjectInput, write_scope: WriteScope) -> Result<ProjectSnapshot, AppError> {
    configuration_snapshot(home, input, write_scope, false)
}

fn configuration_snapshot(home: &Path, input: &ProjectInput, write_scope: WriteScope, read_only: bool) -> Result<ProjectSnapshot, AppError> {
    configuration_snapshot_filtered(home, input, write_scope, read_only, false)
}

fn configuration_snapshot_filtered(home: &Path, input: &ProjectInput, write_scope: WriteScope, read_only: bool, unmanaged_only: bool) -> Result<ProjectSnapshot, AppError> {
    let scope = boundary(&input.agent_id)?;
    if write_scope == WriteScope::Shared { shared_skills::validate_input(input)?; }
    if write_scope == WriteScope::User && input.git_ignore_mode.is_some() { return Err(AppError::invalid_request()); }
    if write_scope.files(&input.agent_id)?.is_empty() && write_scope != WriteScope::Shared {
        return Err(AppError::unsupported());
    }
    let root = write_scope.root(home, &input.path)?;
    // 发现使用临时身份，不因打开编辑页写入项目登记。 / Discovery uses a transient identity without registering the project.
    let info = write_scope.identity(home, &root, &input.agent_id, !read_only)?.unwrap_or_else(|| ProjectInfo {
        project_id: uuid::Uuid::new_v4().to_string(), name: root.file_name().unwrap_or_default().to_string_lossy().into_owned(), path: root.to_string_lossy().into_owned(),
    });
    if read_file(home, &write_scope.operation_path(&info.project_id)?)?
        .bytes
        .is_some()
    {
        return Err(failure("pendingOperation", &input.path));
    }
    if !read_only { cleanup_stale_skill_stages(&root, &input.agent_id, write_scope)?; }
    let mut input = input.clone();
    input.path = info.path;
    let lock_file = read_file(&root, &write_scope.lock_path(&input.agent_id)?)?;
    let lock: Option<ProjectLock> = if lock_file.bytes.is_some() {
        Some(write_scope.decode_lock(lock_file.bytes.as_deref().unwrap()).map_err(|_| failure("invalidFile", &lock_file.path))?)
    } else {
        None
    };
    if let Some(lock) = &lock {
        if lock.project_id != info.project_id
            || lock.agent_id != input.agent_id
            || lock.schema_version != "1.0"
        {
            return Err(failure("identityConflict", &input.path));
        }
    }

    existing::validate(home, &root, &input, lock.as_ref(), write_scope)?;
    if input.resources.len() > MAX_FILES {
        return Err(AppError::invalid_request());
    }
    if input.skill_modes.keys().any(|id| !id.starts_with("skill/") || !input.resources.iter().any(|item| &item.resource_id == id)) { return Err(AppError::invalid_request()); }
    let catalog = read_library_at_home(home)?;
    let mut resources = Vec::new();
    let mut ids = BTreeSet::new();
    let mut orders = BTreeSet::new();
    let mut budget = MAX_BYTES;
    for reference in &mut input.resources {
        if !catalog.resources.iter().any(|r| r.id == reference.resource_id) {
            let draft = input.existing_resources.iter().find(|d| d.resource_id == reference.resource_id).ok_or_else(|| failure("missingResource", &reference.resource_id))?;
            if !ids.insert(reference.resource_id.clone()) || reference.order.is_some() || reference.version.is_some() { return Err(AppError::invalid_request()); }
            resources.push(existing::virtual_resource(home, &root, &input.agent_id, draft, write_scope)?);
            continue;
        }
        let resource = catalog
            .resources
            .iter()
            .find(|r| r.id == reference.resource_id)
            .ok_or_else(|| failure("missingResource", &reference.resource_id))?;
        if write_scope == WriteScope::User && resource.access == "readOnly" { return Err(AppError::precondition_failed().with_reason("readOnlyResource")); }
        if !ids.insert(reference.resource_id.clone())
            || resource.kind == "preset"
            || (resource.kind == "instruction") != reference.order.is_some()
            || (resource.kind != "plugin" && reference.version.is_some())
        {
            return Err(AppError::invalid_request());
        }
        if let Some(order) = reference.order {
            if !orders.insert(order) {
                return Err(AppError::invalid_request());
            }
        }
        if resource.kind == "plugin"
            && (!resource
                .id
                .starts_with(&format!("plugin/{}/", scope.directory))
                || reference
                    .version
                    .as_ref()
                    .zip(resource.version.as_ref())
                    .is_some_and(|(a, b)| a != b))
        {
            return Err(failure("missingResource", &resource.id));
        }
        if resource.kind == "plugin" {
            reference.version = resource.version.clone();
        }
        let relative = resource
            .path
            .strip_prefix("~/.ageneat/library/")
            .ok_or_else(AppError::invalid_request)?;
        let library = home.join(".ageneat/library");
        guarded_library_path(home, relative)?;
        let mut files = Vec::new();
        if resource.kind == "skill" {
            let skill = guarded_library_path(home, relative)?;
            let skill_md = skill.join("SKILL.md");
            if !skill.is_dir()
                || !fs::metadata(&skill_md)
                    .map_err(|_| failure("missingResource", &resource.id))?
                    .is_file()
            {
                return Err(failure("missingResource", &resource.id));
            }
            files.push(ProjectFile { direct_target: None, content_hash: None,
                target: None,
                path: format!(".ageneat/library/{relative}"),
                bytes: None,
                hash: skill_source_hash(&library, relative)?,
                directory: true,
            });
        } else {
            let path = if resource.kind == "instruction" {
                relative.to_owned()
            } else {
                format!("{relative}/resource-meta.json")
            };
            let mut file = read_file(&library, &path)?;
            budget = budget
                .checked_sub(file.bytes.as_ref().map_or(0, Vec::len))
                .ok_or_else(AppError::invalid_request)?;
            file.path = if resource.kind == "instruction" {
                "content.md"
            } else {
                "resource-meta.json"
            }
            .into();
            files.push(file);
        }
        resources.push(ProjectResource {
            resource_id: resource.id.clone(),
            kind: resource.kind.clone(),
            files,
        });
    }
    let mut paths: BTreeSet<String> = write_scope.files(&input.agent_id)?.iter().cloned().collect();
    instruction_files::snapshot_paths(&input, write_scope, &mut paths)?;
    let mut skill_directories = BTreeSet::new();
    if let Some(lock) = &lock {
        for output in &lock.outputs {
            if !write_scope.allowed(&input.agent_id, &output.path) {
                return Err(AppError::path_out_of_bounds());
            }
            if let Some(root) = write_scope.skill_root(&input.agent_id, &output.path) {
                if !unmanaged_only { skill_directories.insert(root); }
            } else {
                paths.insert(output.path.clone());
            }
        }
    }
    for resource in &resources {
        if resource.kind == "skill" {
            let prefix = format!(
                "{}/{}",
                write_scope.skill_prefix(&input.agent_id)?,
                resource
                    .resource_id
                    .strip_prefix("skill/")
                    .ok_or_else(AppError::invalid_request)?
            );
            skill_directories.insert(prefix.clone());
        }
    }
    let git_info_exclude_available = write_scope == WriteScope::Project && guard(&root, ".git")?.is_dir();
    if input.git_ignore_mode == Some(ProjectGitIgnoreMode::GitInfoExclude) && !git_info_exclude_available {
        return Err(failure("gitInfoExcludeUnavailable", ".git"));
    }
    for mode in [input.git_ignore_mode.as_ref(), lock.as_ref().and_then(|value| value.git_ignore_mode.as_ref())].into_iter().flatten() {
        if mode != &ProjectGitIgnoreMode::GitInfoExclude || git_info_exclude_available {
            paths.insert(git_ignore_path(mode).into());
        }
    }
    let mut files = Vec::new();
    for path in paths {
        let file = if read_only && write_scope.allowed(&input.agent_id, &path) { read_native_file(&root, &path, &input.agent_id, write_scope)? } else { read_file(&root, &path)? };
        budget = budget
            .checked_sub(file.bytes.as_ref().map_or(0, Vec::len))
            .ok_or_else(|| failure("tooLarge", &path))?;
        files.push(file);
    }
    skill_directories.extend(input.existing_resources.iter().filter(|d| d.kind == "skill").map(|d| d.path.clone()));
    for directory in skill_directories {
        files.push(if read_only { skill_read::file(home, &root, &directory)? } else { skill_file(home, &root, &directory)? });
    }
    if files.len() > MAX_FILES {
        return Err(AppError::invalid_request());
    }
    Ok(ProjectSnapshot {
        input,
        project_id: info.project_id,
        files,
        resources,
        lock,
        lock_hash: lock_file.hash,
    })
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OperationFile {
    path: String,
    before_hash: Option<String>,
    bytes: Option<Vec<u8>>,
    after_hash: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OperationSkill {
    resource_id: String,
    path: String,
    stage_path: String,
    backup_path: String,
    before_hash: Option<String>,
    after_hash: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Operation {
    // 执行前持久化，避免重启后无限自动恢复。 / Persist before execution to prevent automatic recovery loops across restarts.
    #[serde(default)]
    auto_recovery_attempted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recovery_error: Option<serde_json::Value>,
    #[serde(default)]
    linked_removals: Vec<shared_skills::LinkedRemoval>,
    schema_version: String,
    project_id: String,
    agent_id: String,
    path: String,
    created_at: String,
    files: Vec<OperationFile>,
    #[serde(default)]
    skills: Vec<OperationSkill>,
    lock: OperationFile,
    #[serde(default)]
    retained: Vec<ProjectFile>,
}

#[derive(Default)]
struct StagedSkillDirectories {
    parents: BTreeSet<PathBuf>,
    retained: bool,
}

impl StagedSkillDirectories {
    fn remember(&mut self, root: &Path, stage_path: &str) -> Result<(), AppError> {
        let parent = skill_leaf(root, stage_path)?
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(AppError::invalid_request)?;
        self.parents.insert(parent);
        Ok(())
    }

    fn retain_for_recovery(&mut self) {
        self.retained = true;
    }
}

impl Drop for StagedSkillDirectories {
    fn drop(&mut self) {
        if self.retained {
            return;
        }
        for directory in &self.parents {
            let _ = fs::remove_dir_all(directory);
        }
    }
}

fn operation(home: &Path, root: &Path) -> Result<Option<Operation>, AppError> { operation_in(home, root, "", WriteScope::Project) }
fn operation_in(home: &Path, root: &Path, agent: &str, write_scope: WriteScope) -> Result<Option<Operation>, AppError> {
    let Some(info) = write_scope.identity(home, root, agent, false)? else {
        return Ok(None);
    };
    let file = read_file(home, &write_scope.operation_path(&info.project_id)?)?;
    if file.bytes.is_none() {
        return Ok(None);
    }
    let op: Operation = json(&file)?;
    if op.schema_version != "1.0"
        || op.project_id != info.project_id
        || Path::new(&op.path) != root
        || op.lock.path != write_scope.lock_path(&op.agent_id)?
    {
        return Err(AppError::invalid_request());
    }
    let mut seen = BTreeSet::new();
    let mut budget = MAX_BYTES;
    for file in op.files.iter().chain(std::iter::once(&op.lock)) {
        if file.path != op.lock.path
            && !(write_scope == WriteScope::Project && is_git_ignore_path(&file.path))
            && !write_scope.writable(&op.agent_id, &file.path)
        {
            return Err(AppError::path_out_of_bounds());
        }
        if !seen.insert(&file.path) || file.after_hash != file.bytes.as_deref().map(sha256) {
            return Err(AppError::invalid_request());
        }
        budget = budget
            .checked_sub(file.bytes.as_ref().map_or(0, Vec::len))
            .ok_or_else(AppError::invalid_request)?;
    }
    if seen.len() > MAX_FILES + 2 {
        return Err(AppError::invalid_request());
    }
    for skill in &op.skills {
        if !write_scope.is_skill(&op.agent_id, &skill.path)
            || !write_scope.allowed(&op.agent_id, &skill.stage_path)
            || !write_scope.allowed(&op.agent_id, &skill.backup_path)
            || skill.resource_id.is_empty()
            || skill.after_hash.is_empty()
        {
            return Err(AppError::invalid_request());
        }
    }
    let lock = write_scope.decode_lock(
        op.lock
            .bytes
            .as_deref()
            .ok_or_else(AppError::invalid_request)?,
    )
    ?;
    if lock.schema_version != "1.0"
        || lock.project_id != op.project_id
        || lock.agent_id != op.agent_id
    {
        return Err(AppError::invalid_request());
    }
    for retained in &op.retained {
        if !write_scope.allowed(&op.agent_id, &retained.path)
            || !seen.insert(&retained.path)
            || op.skills.iter().any(|skill| skill.path == retained.path)
            || op.files.iter().any(|file| write_scope.skill_root(&op.agent_id, &file.path).as_deref() == Some(&retained.path))
            || !lock.outputs.iter().any(|output| output.path == retained.path)
        { return Err(AppError::invalid_request()); }
        let current = if retained.directory {
            skill_node_hash(root, &retained.path)?
        } else { read_file(root, &retained.path)?.hash };
        if current.is_none() || current != retained.hash {
            return Err(failure("fileChanged", &retained.path));
        }
    }
    let boundary = super::path_guard::boundary(&op.agent_id)?;
    let instruction_paths = if write_scope == WriteScope::User { &boundary.instruction_files } else { &boundary.project_instruction_files };
    let mut output_paths = BTreeSet::new();
    for output in &lock.outputs {
        if output.hash.is_none() && output.mode != Some(SkillWriteMode::Symlink) && !boundaries().get(&op.agent_id).is_some_and(|boundary| boundary.plugin_config_path.as_deref() == Some(&output.path) || boundary.mcp_config_paths.contains(&output.path)) { return Err(AppError::invalid_request()); }
        if output.mode == Some(SkillWriteMode::Symlink) {
            let target = output.target.as_deref().ok_or_else(AppError::invalid_request)?;
            let expected = library_skill_target(home, target)?;
            if !write_scope.is_skill(&op.agent_id, &output.path) || output.hash.is_some() || output.expected_hash.is_some() { return Err(AppError::invalid_request()); }
            for skill in op.skills.iter().filter(|skill| skill.path == output.path) {
                if skill.after_hash != super::filesystem::symlink_target_hash(&expected) { return Err(AppError::invalid_request()); }
            }
        }
        let valid = if op.retained.iter().any(|file| file.path == output.path) { true } else if write_scope.is_skill(&op.agent_id, &output.path) {
            op.skills
                .iter()
                .any(|skill| skill.path == output.path && (output.mode == Some(SkillWriteMode::Symlink) || Some(&skill.after_hash) == output.hash.as_ref()))
                || operation_skill_hash(&output.path, &op.files, &op.agent_id, write_scope)
                    .is_ok_and(|hash| Some(hash) == output.hash)
                || (write_scope == WriteScope::User
                    && !op.skills.iter().any(|skill| skill.path == output.path)
                    && !op.files.iter().any(|file| write_scope.skill_root(&op.agent_id, &file.path).as_deref() == Some(&output.path))
                    && skill_directory_hash(root, &output.path)?.as_deref() == output.hash.as_deref())
        } else {
            op.files.iter().any(|file| {
                file.path == output.path
                    && (output.hash.is_none() || file.after_hash == output.hash)
            })
        };
        if !write_scope.allowed(&op.agent_id, &output.path) || !output_paths.insert(&output.path) || !valid {
            return Err(AppError::invalid_request());
        }
    }
    if op.files.iter().any(|file| {
        let covered = instruction_paths.contains(&file.path) || instruction_files::allowed(write_scope, &op.agent_id, &file.path) || ((boundary.plugin_config_path.as_deref() == Some(&file.path) || boundary.mcp_config_paths.contains(&file.path))) || output_paths.contains(&file.path)
            || write_scope.skill_root(&op.agent_id, &file.path)
                .is_some_and(|root| output_paths.contains(&root));
        !(write_scope == WriteScope::Project && is_git_ignore_path(&file.path)) && file.bytes.is_some() && !covered
    }) {
        return Err(AppError::invalid_request());
    }
    Ok(Some(op))
}
pub(crate) fn pending(home: &Path, path: &str) -> Result<Option<PendingProject>, AppError> {
    let root = project_root(home, path)?;
    Ok(operation(home, &root)?.map(|op| PendingProject {
        project_id: op.project_id,
        agent_id: op.agent_id,
        paths: op
            .files
            .into_iter()
            .map(|f| f.path)
            .chain(op.skills.into_iter().map(|skill| skill.path))
            .chain(std::iter::once(op.lock.path))
            .collect(),
    }))
}
pub(crate) fn pending_agent(home: &Path, agent: &str) -> Result<Option<PendingProject>, AppError> {
    let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    Ok(operation_in(home, &root, agent, WriteScope::User)?.map(|op| PendingProject {
        project_id: op.project_id, agent_id: op.agent_id,
        paths: op.files.into_iter().map(|file| file.path).chain(op.skills.into_iter().map(|skill| skill.path)).chain(std::iter::once(op.lock.path)).collect(),
    }))
}
fn matches(file: &ProjectFile, hash: &Option<String>) -> bool {
    &file.hash == hash
}
fn check(root: &Path, file: &OperationFile) -> Result<bool, AppError> {
    let current = read_file(root, &file.path)?;
    if matches(&current, &file.after_hash) {
        return Ok(true);
    }
    if matches(&current, &file.before_hash) {
        return Ok(false);
    }
    Err(failure("fileChanged", &file.path))
}
fn apply_file(root: &Path, file: &OperationFile) -> Result<(), AppError> {
    if check(root, file)? {
        return Ok(());
    }
    let before = read_file(root, &file.path)?;
    super::resource_policy::ensure_config_unchanged(&file.path, before.bytes.as_deref(), file.bytes.as_deref())?;
    if let Some(bytes) = &file.bytes {
        store(root, &file.path, bytes)?;
    } else {
        let target = guard(root, &file.path)?;
        fs::remove_file(&target).map_err(|_| failure("writeFailed", &file.path))?;
        sync_parent(&target)?;
    }
    if !matches(
        &read_file(root, &file.path)?,
        &file.after_hash,
    ) {
        return Err(failure("writeFailed", &file.path));
    }
    Ok(())
}
fn copy_skill_tree(source: &Path, destination: &Path, relative: &str) -> Result<(), AppError> {
    let metadata = fs::symlink_metadata(source).map_err(|_| failure("readFailed", relative))?;
    if metadata.file_type().is_symlink() {
        return Err(failure("unsafePath", relative));
    }
    if metadata.is_dir() {
        fs::create_dir_all(destination).map_err(|_| failure("writeFailed", relative))?;
        let mut entries = fs::read_dir(source)
            .map_err(|_| failure("readFailed", relative))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| failure("readFailed", relative))?;
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let name = entry
                .file_name()
                .to_str()
                .ok_or_else(AppError::invalid_request)?
                .to_owned();
            if relative.is_empty() && name == "resource-meta.json" {
                continue;
            }
            let child = if relative.is_empty() {
                name
            } else {
                format!("{relative}/{name}")
            };
            copy_skill_tree(
                &entry.path(),
                &destination.join(child.rsplit('/').next().unwrap()),
                &child,
            )?;
        }
        return Ok(());
    }
    if !metadata.is_file() {
        return Err(failure("invalidFile", relative));
    }
    let mut input = fs::File::open(source).map_err(|_| failure("readFailed", relative))?;
    let mut output = fs::File::create(destination).map_err(|_| failure("writeFailed", relative))?;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = input
            .read(&mut buffer)
            .map_err(|_| failure("readFailed", relative))?;
        if count == 0 {
            break;
        }
        output
            .write_all(&buffer[..count])
            .map_err(|_| failure("writeFailed", relative))?;
    }
    output
        .sync_all()
        .map_err(|_| failure("writeFailed", relative))?;
    crate::platform::filesystem::preserve_copy_permissions(&metadata, destination)
        .map_err(|_| failure("writeFailed", relative))?;
    Ok(())
}

fn stage_skill(
    home: &Path,
    root: &Path,
    agent: &str,
    resource_id: &str,
    target: &str,
    sequence: &str,
    write_scope: WriteScope,
    mode: &SkillWriteMode,
) -> Result<(String, String), AppError> {
    let catalog = read_library_at_home(home)?;
    let resource = catalog
        .resources
        .iter()
        .find(|resource| resource.id == resource_id && resource.kind == "skill")
        .ok_or_else(|| failure("missingResource", resource_id))?;
    let relative = resource
        .path
        .strip_prefix("~/.ageneat/library/")
        .ok_or_else(AppError::invalid_request)?;
    let source = guarded_library_path(home, relative)?;
    let expected = skill_source_hash(&home.join(".ageneat/library"), relative)?
        .ok_or_else(|| failure("missingResource", resource_id))?;
    let name = target
        .rsplit('/')
        .next()
        .ok_or_else(AppError::invalid_request)?;
    let parent = target
        .rsplit_once('/')
        .map(|(parent, _)| parent)
        .ok_or_else(AppError::invalid_request)?;
    let stage_parent = format!("{parent}/.ageneat-stage-{sequence}");
    let stage = format!("{stage_parent}/{name}");
    let stage_path = guard(root, &stage)?;
    if stage_path.exists() {
        fs::remove_dir_all(&stage_path).map_err(|_| failure("writeFailed", &stage))?;
    }
    let prepared = (|| -> Result<(), AppError> {
        if *mode == SkillWriteMode::Symlink {
            fs::create_dir_all(stage_path.parent().unwrap()).map_err(|_| failure("writeFailed", &stage))?;
            crate::platform::create_directory_symlink(&source, &stage_path).map_err(|error| crate::errors::AppError::filesystem(crate::errors::FilesystemOperation::Write, &stage_path, &error))?;
            return Ok(());
        }
        copy_skill_tree(&source, &stage_path, "")?;
        let actual =
            skill_directory_hash(root, &stage)?.ok_or_else(|| failure("writeFailed", &stage))?;
        if actual != expected {
            return Err(failure("writeFailed", target));
        }
        Ok(())
    })();
    if let Err(error) = prepared {
        let _ = fs::remove_dir_all(&stage_path);
        if let Some(parent) = stage_path.parent() {
            let _ = fs::remove_dir(parent);
        }
        return Err(error);
    }
    if !write_scope.allowed(agent, &stage) {
        return Err(AppError::path_out_of_bounds());
    }
    let backup = format!("{parent}/.ageneat-backup-{sequence}-{name}");
    Ok((stage, backup))
}

fn apply_skill(root: &Path, skill: &OperationSkill) -> Result<(), AppError> {
    let current = skill_node_hash(root, &skill.path)?;
    if skill.resource_id == "__remove__" {
        if current.is_none() {
            return Ok(());
        }
        if current != skill.before_hash {
            return Err(failure("skillChanged", &skill.path));
        }
        remove_skill_node(root, &skill.path)?;
        return Ok(());
    }
    if current.as_deref() == Some(&skill.after_hash) {
        let backup = skill_leaf(root, &skill.backup_path)?;
        if fs::symlink_metadata(&backup).is_ok() {
            remove_skill_node(root, &skill.backup_path)?;
        }
        let stage_parent = skill_leaf(root, &skill.stage_path)?
            .parent()
            .map(Path::to_path_buf);
        if let Some(stage_parent) = stage_parent.filter(|path| path.exists()) {
            let _ = fs::remove_dir(stage_parent);
        }
        return Ok(());
    }
    let backup = skill_leaf(root, &skill.backup_path)?;
    if current != skill.before_hash {
        if !(current.is_none()
            && fs::symlink_metadata(&backup).is_ok()
            && skill_node_hash(root, &skill.backup_path)? == skill.before_hash)
        {
            return Err(failure("skillChanged", &skill.path));
        }
    }
    let stage = skill_leaf(root, &skill.stage_path)?;
    if skill_node_hash(root, &skill.stage_path)?.as_deref() != Some(&skill.after_hash) {
        return Err(failure("writeFailed", &skill.stage_path));
    }
    let target = skill_leaf(root, &skill.path)?;
    if fs::symlink_metadata(&target).is_ok() {
        if fs::symlink_metadata(&backup).is_ok() {
            return Err(failure("writeFailed", &skill.backup_path));
        }
        fs::rename(&target, &backup).map_err(|_| failure("writeFailed", &skill.path))?;
    }
    fs::rename(&stage, &target).map_err(|_| failure("writeFailed", &skill.path))?;
    sync_parent(&target)?;
    if skill_node_hash(root, &skill.path)?.as_deref() != Some(&skill.after_hash) {
        return Err(failure("writeFailed", &skill.path));
    }
    if fs::symlink_metadata(&backup).is_ok() {
        remove_skill_node(root, &skill.backup_path)?;
    }
    if let Some(stage_parent) = stage.parent() {
        let _ = fs::remove_dir(stage_parent);
    }
    Ok(())
}
// 只保存待写入内容；中断后向前完成，不备份、不回滚。 / Persist intended bytes only; resume forward without backup or rollback.
pub(crate) fn resume(home: &Path, path: &str) -> Result<ProjectWriteResult, AppError> { recover_once(home, path, "", WriteScope::Project) }
// 恢复失败只还原缺失入口并清理记录，不回滚已完成写入。 / Restore missing entries and clear failed recovery without rolling back completed writes.
pub(crate) fn recover_once(home: &Path, path: &str, agent: &str, scope: WriteScope) -> Result<ProjectWriteResult, AppError> {
    let root = scope.root(home, path)?;
    let mut op = operation_in(home, &root, agent, scope)?.ok_or_else(AppError::not_found)?;
    let journal = scope.operation_path(&op.project_id)?;
    let attempted = op.auto_recovery_attempted;
    op.auto_recovery_attempted = true;
    store(home, &journal, &encode(&op)?)?;
    if !attempted {
        match resume_in(home, path, agent, scope) {
            Ok(result) => return Ok(result),
            Err(error) => op.recovery_error = serde_json::to_value(error).ok(),
        }
    }
    for skill in &op.skills {
        if skill.resource_id == "__remove__" { continue; }
        let target = skill_leaf(&root, &skill.path)?;
        let backup = skill_leaf(&root, &skill.backup_path)?;
        if fs::symlink_metadata(&target).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
            && fs::symlink_metadata(&backup).is_ok()
            && skill_node_hash(&root, &skill.backup_path)? == skill.before_hash {
            fs::rename(&backup, &target).map_err(|_| failure("writeFailed", &skill.path))?;
            sync_parent(&target)?;
        }
        if skill_node_hash(&root, &skill.stage_path)?.as_deref() == Some(&skill.after_hash) {
            remove_skill_node(&root, &skill.stage_path)?;
            let stage = skill_leaf(&root, &skill.stage_path)?;
            if let Some(parent) = stage.parent() { let _ = fs::remove_dir(parent); }
        }
        if fs::symlink_metadata(&target).is_ok() && skill.before_hash.is_some()
            && skill_node_hash(&root, &skill.backup_path)? == skill.before_hash {
            remove_skill_node(&root, &skill.backup_path)?;
        }
    }
    store(home, &journal, &encode(&op)?)?;
    let source = guard(home, &journal)?;
    // 放弃恢复后仅保留当前配置，清除操作中转。 / Clear operation staging after abandoning recovery, retaining current configuration.
    if scope == WriteScope::Shared { shared_skills::clear_removal_staging(home, &op)?; }
    fs::remove_file(&source).map_err(|_| AppError::operation_failed())?;
    sync_parent(&source)?;
    Ok(ProjectWriteResult { project_id: op.project_id, path: op.path, skipped_skills: vec![] })
}
pub(crate) fn resume_in(home: &Path, path: &str, agent: &str, write_scope: WriteScope) -> Result<ProjectWriteResult, AppError> {
    let root = write_scope.root(home, path)?;
    let op = operation_in(home, &root, agent, write_scope)?.ok_or_else(AppError::not_found)?;
    for file in op.files.iter().chain(std::iter::once(&op.lock)) {
        check(&root, file)?;
    }
    if write_scope != WriteScope::Shared && !op.linked_removals.is_empty() { return Err(AppError::invalid_request()); }
    if write_scope == WriteScope::Shared { shared_skills::cleanup_links(home, &op)?; }
    for skill in &op.skills {
        apply_skill(&root, skill)?;
    }
    for file in &op.files {
        apply_file(&root, file)?;
    }
    for file in &op.files {
        if !matches(
            &read_file(&root, &file.path)?,
            &file.after_hash,
        ) {
            return Err(failure("fileChanged", &file.path));
        }
    }
    let lock = write_scope.decode_lock(
        op.lock
            .bytes
            .as_deref()
            .ok_or_else(AppError::invalid_request)?,
    )
    ?;
    verify_skill_outputs(home, &root, &op.agent_id, &lock.outputs.iter().filter(|output| !op.retained.iter().any(|file| file.path == output.path)).cloned().collect::<Vec<_>>(), write_scope)?;
    apply_file(&root, &op.lock)?;
    if write_scope == WriteScope::Shared { shared_skills::clear_removal_staging(home, &op)?; }
    let journal = guard(home, &write_scope.operation_path(&op.project_id)?)?;
    fs::remove_file(&journal).map_err(|_| AppError::operation_failed())?;
    sync_parent(&journal)?;
    Ok(ProjectWriteResult {
        project_id: op.project_id,
        path: op.path,
        skipped_skills: vec![],
    })
}

// 原生业务由 Adapter 解释；这里仅校验结构化字段保留及真实文件前置条件。 / Adapters interpret native semantics; validate structured retention and file preconditions here.
pub(super) fn entry_document(
    path: &str,
    bytes: Option<&[u8]>,
) -> Result<serde_json::Value, AppError> {
    let Some(bytes) = bytes else {
        return Ok(serde_json::json!({}));
    };
    if path.ends_with(".toml") {
        let text = std::str::from_utf8(bytes).map_err(|_| failure("invalidFile", path))?;
        let value: toml::Value = toml::from_str(text).map_err(|_| failure("invalidFile", path))?;
        serde_json::to_value(value).map_err(|_| failure("invalidFile", path))
    } else {
        serde_json::from_slice(bytes).map_err(|_| failure("invalidFile", path))
    }
}
fn entry_at<'a>(document: &'a serde_json::Value, keys: &[String]) -> Option<&'a serde_json::Value> {
    keys.iter().try_fold(document, |value, key| value.as_object()?.get(key))
}
fn remove_entry(document: &mut serde_json::Value, keys: &[String]) {
    let empty = if let Some(parent) = document.get_mut(&keys[0]).and_then(|value| value.as_object_mut()) {
        parent.remove(&keys[1]);
        parent.is_empty()
    } else { false };
    if empty { if let Some(object) = document.as_object_mut() { object.remove(&keys[0]); } }
}
fn validate_entry_write(user: bool, agent: &str, old: &ProjectFile, write: &ProjectWrite, owned: Option<&ProjectOutput>, resources: &[crate::models::preset::PresetResourceReference]) -> Result<(), AppError> {
    let boundary = boundaries().get(agent).ok_or_else(AppError::unsupported)?;
    let plugin_key = (boundary.plugin_config_path.as_deref() == Some(&write.path))
        .then(|| boundary.plugin_config_key.as_deref())
        .flatten();
    if !write.track_hash && plugin_key.is_none() && !boundary.mcp_config_paths.contains(&write.path)
    {
        return Err(AppError::invalid_request());
    }
    if !write.plugin_keys.is_empty() {
        if plugin_key.is_none() || write.plugin_keys.len() > 4096 {
            return Err(AppError::invalid_request());
        }
        let after = entry_document(&write.path, write.bytes.as_deref())?;
        let mut seen = BTreeSet::new();
        for key in &write.plugin_keys {
            if user { super::resource_policy::ensure_managed(agent, "plugin", key)?; }
            if key.is_empty()
                || key.len() > 2048
                || !seen.insert(key)
                || after
                    .get(plugin_key.unwrap())
                    .and_then(|value| value.get(key))
                    .is_none()
            {
                return Err(AppError::invalid_request());
            }
        }
    }
    let previous = owned.map(|output| output.entries.as_slice()).unwrap_or(&[]);
    if write.entries.is_empty() && previous.is_empty() { return Ok(()); }
    let before = entry_document(&write.path, old.bytes.as_deref())?;
    let after = entry_document(&write.path, write.bytes.as_deref())?;
    let mut ids = BTreeSet::new();
    let mut keys = BTreeSet::new();
    for entry in previous.iter().chain(write.entries.iter()) {
        if !boundary.mcp_config_paths.contains(&write.path) || entry.key_path.first().map(String::as_str) != boundary.mcp_config_key.as_deref() || entry.key_path.len() != 2 || entry.key_path.iter().any(|key| key.is_empty()) || !entry.resource_id.starts_with("mcp/") || !entry.value.is_object() {
            return Err(AppError::invalid_request());
        }
    }
    for entry in &write.entries {
        if user { if let Some(key) = entry.key_path.get(1) { super::resource_policy::ensure_managed(agent, "mcp", key)?; } }
        if !previous.is_empty() && !previous.iter().any(|prior| prior.key_path[0] == entry.key_path[0]) { return Err(AppError::invalid_request()); }
        if !ids.insert(&entry.resource_id) || !keys.insert(&entry.key_path) || !resources.iter().any(|reference| reference.resource_id == entry.resource_id)
            || entry_at(&after, &entry.key_path).is_none() { return Err(AppError::invalid_request()); }
        let actual = entry_at(&after, &entry.key_path);
        // Keep existing 不得借登记基准修改原有条目。 / Registering a baseline must not mutate a kept entry.
        if actual != Some(&entry.value) && actual != entry_at(&before, &entry.key_path) { return Err(failure("fileChanged", &write.path)); }
    }
    for entry in previous {
        let current = entry_at(&before, &entry.key_path);
        if current.is_some() && current != Some(&entry.value) {
            if !write.entries.contains(entry) || entry_at(&after, &entry.key_path) != current { return Err(failure("fileChanged", &write.path)); }
        }
    }
    if owned.is_some_and(|output| old.hash.as_deref() != output.expected_hash.as_deref().or(output.hash.as_deref())) {
        let mut before_rest = before;
        let mut after_rest = after;
        for entry in previous.iter().chain(write.entries.iter()) {
            remove_entry(&mut before_rest, &entry.key_path);
            remove_entry(&mut after_rest, &entry.key_path);
        }
        // Plugin 开关独立于 MCP 基线；其他外部字段仍必须保留。 / Plugin switches are independent of MCP baselines; preserve other external fields.
        if let Some(key) = plugin_key {
            if let Some(object) = before_rest.as_object_mut() { object.remove(key); }
            if let Some(object) = after_rest.as_object_mut() { object.remove(key); }
        }
        if before_rest != after_rest { return Err(failure("fileChanged", &write.path)); }
    }
    Ok(())
}

// 原生条目保留与移除均验证基准；纳管不得改变原有配置值。 / Validate retained and removed entries; adoption must preserve native values.
fn validate_project_plugin_removal(snapshot: &ProjectSnapshot, plan: &ProjectPlan) -> Result<(), AppError> {
    let Some(draft) = &snapshot.input.plugin_removal else { return Ok(()); };
    let boundary = boundaries().get(&snapshot.input.agent_id).ok_or_else(AppError::unsupported)?;
    if boundary.plugin_config_path.as_deref() != Some(&draft.path) || (draft.identifiers.is_empty() && draft.retained_identifiers.is_empty()) || draft.identifiers.len() + draft.retained_identifiers.len() > 4096 { return Err(AppError::invalid_request()); }
    let key = boundary.plugin_config_key.as_deref().ok_or_else(AppError::unsupported)?;
    let file = snapshot.files.iter().find(|file| file.path == draft.path).ok_or_else(AppError::invalid_request)?;
    if file.hash.as_deref() != Some(&draft.expected_hash) { return Err(failure("previewExpired", &draft.path)); }
    let write = plan.writes.iter().find(|write| write.path == draft.path).ok_or_else(AppError::invalid_request)?;
    if write.bytes.is_none() { return Err(AppError::invalid_request()); }
    let before = entry_document(&draft.path, file.bytes.as_deref())?;
    let after = entry_document(&draft.path, write.bytes.as_deref())?;
    let owned = snapshot.lock.as_ref().and_then(|lock| lock.outputs.iter().find(|output| output.path == draft.path));
    let shared = boundary.mcp_config_paths.contains(&draft.path);
    let previous_keys = owned.map(|output| if shared { &output.plugin_keys } else { &output.owned_keys });
    let next_keys = if shared { &write.plugin_keys } else { &write.owned_keys };
    let mut seen = BTreeSet::new();
    for id in &draft.identifiers {

        if id.is_empty() || id.len() > 2048 || !seen.insert(id) || next_keys.contains(id)
            || before.get(key).and_then(|plugins| plugins.get(id)).is_none() || after.get(key).and_then(|plugins| plugins.get(id)).is_some() { return Err(AppError::invalid_request()); }
    }
    // 纳管必须引用真实 Library 资源，不能只登记原生标识。 / Ownership requires a real Library reference.
    let library_plugins: BTreeSet<String> = snapshot.resources.iter().filter(|resource| resource.kind == "plugin" && plan.resources.iter().any(|reference| reference.resource_id == resource.resource_id))
        .filter_map(|resource| resource.files.iter().find(|file| file.path == "resource-meta.json"))
        .filter_map(|file| serde_json::from_slice::<serde_json::Value>(file.bytes.as_deref()?).ok())
        .filter_map(|meta| meta.get("spec")?.get("identifier")?.as_str().map(str::to_owned)).collect();
    for id in &draft.retained_identifiers {

        let value = before.get(key).and_then(|plugins| plugins.get(id));
        if !library_plugins.contains(id) || id.is_empty() || id.len() > 2048 || !seen.insert(id) || !next_keys.contains(id)
            || value.is_none() || value != after.get(key).and_then(|plugins| plugins.get(id)) { return Err(AppError::invalid_request()); }
    }
    // 未选中的原生条目必须完整保留，不能借删除修改其字段。 / Preserve every unrelated native entry.
    let mut before_plugins = before.get(key).and_then(|value| value.as_object()).cloned().ok_or_else(AppError::invalid_request)?;
    let mut after_plugins = after.get(key).and_then(|value| value.as_object()).cloned().unwrap_or_default();
    for id in draft.identifiers.iter().chain(previous_keys.into_iter().flatten()).chain(next_keys.iter()) { before_plugins.remove(id); after_plugins.remove(id); }
    if before_plugins != after_plugins { return Err(AppError::invalid_request()); }
    let mut before_rest = before;
    let mut after_rest = after;
    before_rest.as_object_mut().ok_or_else(AppError::invalid_request)?.remove(key);
    after_rest.as_object_mut().ok_or_else(AppError::invalid_request)?.remove(key);
    for entry in owned.into_iter().flat_map(|output| &output.entries).chain(write.entries.iter()) {
        if entry.key_path.len() != 2 { return Err(AppError::invalid_request()); }
        remove_entry(&mut before_rest, &entry.key_path);
        remove_entry(&mut after_rest, &entry.key_path);
    }
    for removal in snapshot.input.existing_resources.iter().filter(|d| d.kind == "mcp" && d.action == "remove" && d.path == draft.path) {
        if let Some(key) = &boundary.mcp_config_key { remove_entry(&mut before_rest, &[key.clone(), removal.name.clone()]); }
    }
    if let Some(key) = &boundary.mcp_config_key { for doc in [&mut before_rest, &mut after_rest] { if doc.get(key).and_then(|v| v.as_object()).is_some_and(|v| v.is_empty()) { doc.as_object_mut().unwrap().remove(key); } } }
    if before_rest != after_rest { return Err(AppError::invalid_request()); }
    Ok(())
}

// 用户级只允许明确草稿中的布尔开关变化，MCP 仍走原有独立校验。 / User drafts may only change existing booleans; MCP retains its separate checks.
fn validate_user_plugin_changes(snapshot: &ProjectSnapshot, plan: &ProjectPlan) -> Result<(), AppError> {
    let boundary = super::path_guard::boundary(&snapshot.input.agent_id)?;
    let Some(path) = boundary.plugin_config_path.as_deref() else { return Ok(()); };
    let file = snapshot.files.iter().find(|file| file.path == path).ok_or_else(AppError::invalid_request)?;
    let key = boundary.plugin_config_key.as_deref().ok_or_else(AppError::unsupported)?;
    let mut expected = entry_document(path, file.bytes.as_deref())?;
    if let Some(draft) = &snapshot.input.plugin_state {
        if draft.path != path || file.hash.as_deref() != Some(&draft.expected_hash) || draft.changes.len() > 4096 { return Err(failure("previewExpired", path)); }
        let mut ids = BTreeSet::new();
        for change in &draft.changes {
            if change.identifier.is_empty() || change.identifier.len() > 2048 || !ids.insert(&change.identifier) { return Err(AppError::invalid_request()); }
            let mut value = expected.get_mut(key).and_then(|plugins| plugins.get_mut(&change.identifier)).ok_or_else(AppError::precondition_failed)?;
            for field in &boundary.plugin_enabled_path { value = value.get_mut(field).ok_or_else(AppError::precondition_failed)?; }
            if !value.is_boolean() { return Err(AppError::precondition_failed()); }
            *value = serde_json::json!(change.enabled);
        }
    }
    let write = plan.writes.iter().find(|write| write.path == path);
    if write.is_some_and(|write| !write.plugin_keys.is_empty()) { return Err(AppError::invalid_request()); }
    let mut actual = entry_document(path, write.map_or(file.bytes.as_deref(), |write| write.bytes.as_deref()))?;
    if boundary.mcp_config_paths.iter().any(|candidate| candidate == path) {
        if let Some(mcp_key) = &boundary.mcp_config_key {
            if let Some(object) = expected.as_object_mut() { object.remove(mcp_key); }
            if let Some(object) = actual.as_object_mut() { object.remove(mcp_key); }
        }
    } else if write.is_some_and(|write| !write.owned_keys.is_empty() || !write.entries.is_empty()) { return Err(AppError::invalid_request()); }
    if expected != actual { return Err(AppError::invalid_request()); }
    Ok(())
}

pub(crate) fn apply(home: &Path, plan: &ProjectPlan) -> Result<ProjectWriteResult, AppError> { apply_in(home, plan, WriteScope::Project) }
pub(crate) fn apply_in(home: &Path, plan: &ProjectPlan, write_scope: WriteScope) -> Result<ProjectWriteResult, AppError> {
    apply_with_links(home, plan, write_scope, &[])
}
fn apply_with_links(home: &Path, plan: &ProjectPlan, write_scope: WriteScope, links: &[shared_skills::LinkedRemoval]) -> Result<ProjectWriteResult, AppError> {
    apply_with_skill_stager(home, plan, write_scope, links, stage_skill)
}

fn apply_with_skill_stager(
    home: &Path, plan: &ProjectPlan, write_scope: WriteScope, links: &[shared_skills::LinkedRemoval],
    stage: impl Fn(&Path, &Path, &str, &str, &str, &str, WriteScope, &SkillWriteMode) -> Result<(String, String), AppError>,
) -> Result<ProjectWriteResult, AppError> {
    if write_scope == WriteScope::Shared {
        if encode(&shared_skills::inspect_links(home, plan)?)? != encode(&links)? { return Err(failure("previewExpired", "shared links")); }
    } else if !links.is_empty() { return Err(AppError::invalid_request()); }
    // 前端必须先完成所有冲突决策，Rust 不接受带未决冲突的计划。 / The frontend must resolve every conflict before Rust accepts a plan.
    if write_scope == WriteScope::Shared && (!plan.writes.is_empty() || plan.resources.iter().any(|r| !r.resource_id.starts_with("skill/"))) { return Err(AppError::invalid_request()); }
    if !plan.conflicts.is_empty() {
        return Err(AppError::invalid_request());
    }
    let fresh = snapshot_in(home, &plan.snapshot.input, write_scope)?;
    let catalog = read_library_at_home(home)?;
    if write_scope == WriteScope::User && plan.resources.iter().any(|reference| catalog.resources.iter().any(|r| r.id == reference.resource_id && r.access == "readOnly")) { return Err(AppError::precondition_failed().with_reason("readOnlyResource")); }
    if encode(&fresh)? != encode(&plan.snapshot)? {
        return Err(failure("previewExpired", &fresh.input.path));
    }
    let root = write_scope.root(home, &fresh.input.path)?;
    if write_scope == WriteScope::User {
        if fresh.input.resources.iter().chain(plan.resources.iter()).any(|item| item.resource_id.starts_with("plugin/")) { return Err(AppError::invalid_request()); }
        if fresh.input.plugin_removal.is_some() { return Err(AppError::invalid_request()); }
        validate_user_plugin_changes(&fresh, plan)?;
    } else {
        if fresh.input.plugin_state.is_some() { return Err(AppError::invalid_request()); }
        validate_project_plugin_removal(&fresh, plan)?;
    }
    existing::validate_plan(&fresh, plan)?;

    for id in &fresh.input.removed_resources {
        if fresh.input.resources.iter().any(|reference| &reference.resource_id == id)
            || !fresh.lock.as_ref().is_some_and(|lock| lock.resources.iter().any(|reference| &reference.resource_id == id)) { return Err(AppError::invalid_request()); }
    }

    let boundary = super::path_guard::boundary(&fresh.input.agent_id)?;
    let instruction_paths = if write_scope == WriteScope::User { &boundary.instruction_files } else { &boundary.project_instruction_files };
    if let Some(draft) = &fresh.input.instruction {
        let file = fresh.files.iter().find(|file| file.path == draft.path).ok_or_else(AppError::invalid_request)?;
        if !instruction_paths.contains(&draft.path) || file.hash != draft.expected_hash { return Err(failure("previewExpired", &draft.path)); }
    }

    instruction_files::validate(&fresh, plan, write_scope)?;

    // 保留项不写入，旧 Lock 基线不变；恢复时校验预检时的实体。 / Retained outputs preserve lock baselines and validate their preview state during recovery.
    let mut retained = Vec::new();
    let mut retained_names = BTreeSet::new();
    for path in &plan.retained_paths {
        if !write_scope.allowed(&fresh.input.agent_id, path) || !retained_names.insert(path)
            || !fresh.lock.as_ref().is_some_and(|lock| lock.outputs.iter().any(|output| &output.path == path))
            || plan.writes.iter().any(|write| &write.path == path || write_scope.skill_root(&fresh.input.agent_id, &write.path).as_ref() == Some(path))
            || plan.skills.iter().any(|skill| &skill.path == path)
        { return Err(AppError::invalid_request()); }
        let file = fresh.files.iter().find(|file| &file.path == path && file.hash.is_some()).ok_or_else(AppError::invalid_request)?;
        retained.push(ProjectFile { content_hash: None, bytes: None, ..file.clone() });
    }
    if plan.writes.is_empty() && plan.skills.is_empty() {
        let previous_resources = fresh.lock.as_ref().map(|lock| lock.resources.as_slice()).unwrap_or(&[]);
        if encode(&plan.resources)? == encode(&previous_resources)? {
            return Ok(ProjectWriteResult { project_id: fresh.project_id, path: fresh.input.path, skipped_skills: vec![] });
        }
    }
    let mut seen = BTreeSet::new();
    let mut files = Vec::new();
    let mut outputs = fresh
        .lock
        .as_ref()
        .map(|lock| {
            lock.outputs
                .iter()
                .map(|output| (output.path.clone(), output.clone()))
                .collect::<BTreeMap<_, _>>()
        })
        .unwrap_or_default();
    // Instruction 仅参与本次执行校验，不再成为持久化托管输出。 / Instructions participate in execution checks, not persistent ownership.
    outputs.retain(|path, output| !instruction_paths.contains(path) && !instruction_files::allowed(write_scope, &fresh.input.agent_id, path) && !(write_scope == WriteScope::User && boundary.plugin_config_path.as_deref() == Some(path) && output.entries.is_empty() && !boundary.mcp_config_paths.contains(path)));
    let mut budget = MAX_BYTES;
    if plan.writes.len() > MAX_FILES {
        return Err(AppError::invalid_request());
    }
    for write in &plan.writes {
        if !write_scope.writable(&fresh.input.agent_id, &write.path) || !seen.insert(&write.path) {
            return Err(AppError::path_out_of_bounds());
        }
        let old = fresh
            .files
            .iter()
            .find(|f| f.path == write.path)
            .ok_or_else(AppError::invalid_request)?;
        if write_scope == WriteScope::User { super::resource_policy::ensure_config_unchanged(&write.path, old.bytes.as_deref(), write.bytes.as_deref())?; }
        let owned = fresh
            .lock
            .as_ref()
            .and_then(|l| l.outputs.iter().find(|o| o.path == write.path));
        let skill_owned = write_scope.skill_root(&fresh.input.agent_id, &write.path).and_then(|root| {
            fresh
                .lock
                .as_ref()?
                .outputs
                .iter()
                .find(|output| output.path == root)
        });
        if write.entries.iter().any(|entry| !fresh.resources.iter().any(|resource| resource.resource_id == entry.resource_id && resource.kind == "mcp")
            && !owned.is_some_and(|output| output.entries.iter().any(|previous| previous == entry))) { return Err(AppError::invalid_request()); }
        // 仅允许明确移除的条目退出 Modified 保护，其他字段仍按原基线校验。 / Only explicitly removed entries leave Modified protection; other fields retain baseline checks.
        let mut validation_owned = owned.cloned();
        if let Some(output) = &mut validation_owned {
            for entry in &mut output.entries {
                if fresh.input.removed_resources.contains(&entry.resource_id) {
                    let before = entry_document(&write.path, old.bytes.as_deref())?;
                    let after = entry_document(&write.path, write.bytes.as_deref())?;
                    if entry_at(&after, &entry.key_path).is_some() { return Err(AppError::invalid_request()); }
                    if let Some(current) = entry_at(&before, &entry.key_path) { entry.value = current.clone(); }
                }
            }
        }
        validate_entry_write(write_scope == WriteScope::User, &fresh.input.agent_id, old, write, validation_owned.as_ref(), &plan.resources)?;
        if let Some(owned) = owned.filter(|_| !instruction_paths.contains(&write.path) && !instruction_files::allowed(write_scope, &fresh.input.agent_id, &write.path)) {
            if owned.hash.is_some() && owned.entries.is_empty() && old.hash.as_ref() != owned.hash.as_ref() {
                return Err(failure("fileChanged", &write.path));
            }
        }
        if let Some(owned) = skill_owned {
            let current = fresh
                .files
                .iter()
                .find(|file| file.path == owned.path)
                .ok_or_else(AppError::invalid_request)?;
            if !current.directory || current.hash != owned.hash {
                return Err(failure("skillChanged", &owned.path));
            }
        }
        if write.bytes.is_none() && owned.is_none() && skill_owned.is_none() && !fresh.input.instruction.as_ref().is_some_and(|draft| draft.path == write.path && draft.removed) && !fresh.input.instruction_files.iter().any(|draft| draft.path == write.path && draft.removed) {
            return Err(AppError::invalid_request());
        }
        budget = budget
            .checked_sub(write.bytes.as_ref().map_or(0, Vec::len))
            .ok_or_else(AppError::invalid_request)?;
        let after_hash = write.bytes.as_deref().map(sha256);
        if let Some(hash) = &after_hash {
            if write_scope.skill_root(&fresh.input.agent_id, &write.path).is_none() && !instruction_paths.contains(&write.path) && !instruction_files::allowed(write_scope, &fresh.input.agent_id, &write.path)
                && !((write_scope == WriteScope::User || fresh.input.plugin_removal.is_some()) && boundary.plugin_config_path.as_deref() == Some(&write.path) && write.entries.is_empty() && write.owned_keys.is_empty() && write.plugin_keys.is_empty()) {
                outputs.insert(
                    write.path.clone(),
                    ProjectOutput {
                        plugin_keys: write.plugin_keys.clone(),
                        mode: None,
                        target: None,
                        expected_hash: if !write.track_hash {
                            None
                        } else {
                            owned.and_then(|output| {
                                let baseline =
                                    output.expected_hash.as_ref().or(output.hash.as_ref())?;
                                if old.hash.as_ref() != Some(baseline) {
                                    Some(baseline.clone())
                                } else {
                                    None
                                }
                            })
                        },
                        entries: write.entries.clone(),
                        path: write.path.clone(),
                        hash: write.track_hash.then(|| hash.clone()),
                        owned_keys: write.owned_keys.clone(),
                    },
                );
            }
        } else {
            outputs.remove(&write.path);
        }
        if old.hash == after_hash && after_hash.is_some() {
            if instruction_paths.contains(&write.path) || instruction_files::allowed(write_scope, &fresh.input.agent_id, &write.path) || (write_scope == WriteScope::User && boundary.plugin_config_path.as_deref() == Some(&write.path) && write.entries.is_empty() && write.owned_keys.is_empty()) { outputs.remove(&write.path); continue; }
            retained.push(ProjectFile { content_hash: None, bytes: None, ..old.clone() });
            continue;
        }
        if (write_scope == WriteScope::User || fresh.input.plugin_removal.is_some()) && boundary.plugin_config_path.as_deref() == Some(&write.path) && write.entries.is_empty() && write.owned_keys.is_empty() && write.plugin_keys.is_empty() { outputs.remove(&write.path); }
        files.push(OperationFile {
            path: write.path.clone(),
            before_hash: old.hash.clone(),
            bytes: write.bytes.clone(),
            after_hash,
        });
    }
    if fresh.lock.as_ref().is_some_and(|lock| {
        lock.outputs.iter().any(|output| {
            write_scope.skill_root(&fresh.input.agent_id, &output.path).is_none()
                && !instruction_paths.contains(&output.path) && !instruction_files::allowed(write_scope, &fresh.input.agent_id, &output.path) && !seen.contains(&output.path) && !retained_names.contains(&output.path)
        })
    }) {
        return Err(AppError::invalid_request());
    }
    for draft in fresh.input.existing_resources.iter().filter(|d| d.kind == "mcp" && d.action == "remove") {
        if outputs.get(&draft.path).is_some_and(|o| o.owned_keys.is_empty() && o.plugin_keys.is_empty() && o.entries.is_empty()) { outputs.remove(&draft.path); }
    }
    existing::publish(home, &root, &fresh, &plan.resources, write_scope)?;
    let mut skills = Vec::new();
    let mut skipped_skills = Vec::new();
    let mut staged = StagedSkillDirectories::default();
    let sequence = uuid::Uuid::new_v4().simple().to_string();
    for action in &plan.skills {
        if !write_scope.is_skill(&fresh.input.agent_id, &action.path) {
            return Err(AppError::path_out_of_bounds());
        }
        let current = fresh
            .files
            .iter()
            .find(|file| file.path == action.path)
            .ok_or_else(AppError::invalid_request)?;
        let managed = fresh.lock.as_ref().and_then(|lock| {
            lock.outputs
                .iter()
                .find(|output| output.path == action.path)
        });
        let changed = current.hash.is_some()
            && managed.map_or(true, |output| if output.mode == Some(SkillWriteMode::Symlink) { current.target != output.target } else { current.hash != output.hash });
        if changed && !action.replace && !action.keep_existing {
            return Err(failure("skillReplaceRequired", &action.path));
        }
        let explicit_remove = action.resource_id.is_none() && fresh.input.removed_resources.iter().any(|id| {
            id.strip_prefix("skill/").is_some_and(|name| write_scope.skill_prefix(&fresh.input.agent_id).is_ok_and(|prefix| action.path == format!("{prefix}/{name}")))
        });
        if managed.is_some() && changed && !explicit_remove && !plan.retained_paths.contains(&action.path) { return Err(failure("skillChanged", &action.path)); }

        if let Some(resource_id) = &action.resource_id {
            let expected_path = format!(
                "{}/{}",
                write_scope.skill_prefix(&fresh.input.agent_id)?,
                resource_id
                    .strip_prefix("skill/")
                    .ok_or_else(AppError::invalid_request)?
            );
            if action.path != expected_path
                || !fresh.resources.iter().any(|resource| {
                    resource.resource_id == *resource_id && resource.kind == "skill"
                })
            {
                return Err(AppError::invalid_request());
            }
            let source = fresh.resources.iter().find(|resource| resource.resource_id == *resource_id).and_then(|resource| resource.files.first()).ok_or_else(AppError::invalid_request)?;
            if action.keep_existing {
                if action.replace
                    || current.hash.is_none()
                    || managed.is_some()
                    || !plan
                        .resources
                        .iter()
                        .any(|reference| reference.resource_id == *resource_id)
                    || plan.writes.iter().any(|write| {
                        write_scope
                            .skill_root(&fresh.input.agent_id, &write.path)
                            .as_deref()
                            == Some(&action.path)
                    })
                {
                    return Err(AppError::invalid_request());
                }
                outputs.insert(
                    action.path.clone(),
                    ProjectOutput {
                        plugin_keys: vec![],
                        mode: Some(if current.target.is_some() {
                            SkillWriteMode::Symlink
                        } else {
                            SkillWriteMode::Copy
                        }),
                        target: current.target.as_ref().map(|_| source.path.clone()),
                        path: action.path.clone(),
                        hash: if current.target.is_some() {
                            None
                        } else {
                            current.hash.clone()
                        },
                        expected_hash: if current.target.is_some() {
                            None
                        } else {
                            source.hash.clone()
                        },
                        owned_keys: vec![],
                        entries: vec![],
                    },
                );
                retained.push(ProjectFile { content_hash: None,
                    bytes: None,
                    ..current.clone()
                });
                continue;
            }
            let requested_mode = fresh
                .input
                .skill_modes
                .get(resource_id)
                .cloned()
                .or_else(|| managed.and_then(|output| output.mode.clone()))
                .unwrap_or_default();
            if action.mode != requested_mode {
                return Err(AppError::invalid_request());
            }
            if action.mode == SkillWriteMode::Symlink
                && current.direct_target.as_deref() == Some(&source.path)
            {
                outputs.insert(
                    action.path.clone(),
                    ProjectOutput {
                        plugin_keys: vec![],
                        path: action.path.clone(),
                        mode: Some(SkillWriteMode::Symlink),
                        target: current.target.clone(),
                        hash: None,
                        expected_hash: None,
                        owned_keys: vec![],
                        entries: vec![],
                    },
                );
                retained.push(ProjectFile { content_hash: None,
                    bytes: None,
                    ..current.clone()
                });
                continue;
            }
            if action.mode == SkillWriteMode::Copy
                && current.target.is_none()
                && current.hash.is_some()
                && current.hash == source.hash
            {
                outputs.insert(
                    action.path.clone(),
                    ProjectOutput {
                        plugin_keys: vec![],
                        mode: Some(SkillWriteMode::Copy),
                        target: None,
                        expected_hash: None,
                        entries: vec![],
                        path: action.path.clone(),
                        hash: current.hash.clone(),
                        owned_keys: vec![],
                    },
                );
                retained.push(ProjectFile { content_hash: None,
                    bytes: None,
                    ..current.clone()
                });
                continue;
            }
            match stage(
                home,
                &root,
                &fresh.input.agent_id,
                resource_id,
                &action.path,
                &sequence,
                write_scope,
                &action.mode,
            ) {
                Ok((stage_path, backup_path)) => {
                    staged.remember(&root, &stage_path)?;
                    let after_hash = skill_node_hash(&root, &stage_path)?
                        .ok_or_else(AppError::operation_failed)?;
                    outputs.retain(|path, _| {
                        write_scope.skill_root(&fresh.input.agent_id, path).as_deref() != Some(&action.path)
                    });
                    outputs.insert(
                        action.path.clone(),
                        ProjectOutput {
                            plugin_keys: vec![],
                            mode: Some(action.mode.clone()),
                            target: skill_file(home, &root, &stage_path)?.target,
                            expected_hash: None,
                            entries: vec![],
                            path: action.path.clone(),
                            hash: (action.mode == SkillWriteMode::Copy).then(|| after_hash.clone()),
                            owned_keys: vec![],
                        },
                    );
                    skills.push(OperationSkill {
                        resource_id: resource_id.clone(),
                        path: action.path.clone(),
                        stage_path,
                        backup_path,
                        before_hash: current.hash.clone(),
                        after_hash,
                    });
                }
                // 权限失败在写日志前返回；其他跳过项保留原输出的校验记录。 / Return permission failures before journaling; retain validation records for other skipped outputs.
                Err(error) if matches!(error.code, "symlinkPermissionRequired" | "filePermissionDenied" | "filesystemReadOnly") => return Err(error),
                Err(_) => {
                    if managed.is_some() {
                        retained.push(ProjectFile { bytes: None, content_hash: None, ..current.clone() });
                    }
                    skipped_skills.push(resource_id.clone());
                },
            }
        } else {
            if action.keep_existing { return Err(AppError::invalid_request()); }
            outputs.retain(|path, _| {
                write_scope.skill_root(&fresh.input.agent_id, path).as_deref() != Some(&action.path)
            });
            if current.hash.is_some() {
                let parent = action
                    .path
                    .rsplit_once('/')
                    .map(|(parent, _)| parent)
                    .ok_or_else(AppError::invalid_request)?;
                let name = action
                    .path
                    .rsplit('/')
                    .next()
                    .ok_or_else(AppError::invalid_request)?;
                skills.push(OperationSkill {
                    resource_id: "__remove__".into(),
                    path: action.path.clone(),
                    stage_path: format!("{parent}/.ageneat-empty-{sequence}/{name}"),
                    backup_path: format!("{parent}/.ageneat-backup-{sequence}-{name}"),
                    before_hash: current.hash.clone(),
                    after_hash: sha256(b""),
                });
            }
        }
    }
    let lock_path = write_scope.lock_path(&fresh.input.agent_id)?;
    let previous_git_ignore_mode = fresh.lock.as_ref().and_then(|lock| lock.git_ignore_mode.clone());
    let previous_git_ignore_entries = fresh.lock.as_ref().map_or_else(Vec::new, |lock| lock.git_ignore_entries.clone());
    let desired_git_ignore_entries = fresh.input.git_ignore_mode.as_ref().map_or_else(BTreeSet::new, |_| {
        // 整体忽略项目管理目录，仍跟随用户选择的忽略位置。 / Ignore the project management directory in the user-selected ignore file.
        outputs.keys().map(|path| git_ignore_pattern(path)).chain(std::iter::once("/.ageneat/".into())).collect()
    });
    let mut git_ignore_changes: BTreeMap<String, (BTreeSet<String>, BTreeSet<String>)> = BTreeMap::new();
    if let Some(mode) = &previous_git_ignore_mode {
        git_ignore_changes.entry(git_ignore_path(mode).into()).or_default().0.extend(previous_git_ignore_entries.clone());
    }
    if let Some(mode) = &fresh.input.git_ignore_mode {
        git_ignore_changes.entry(git_ignore_path(mode).into()).or_default().1.extend(desired_git_ignore_entries.iter().cloned());
    }
    let mut git_ignore_entries = if previous_git_ignore_mode == fresh.input.git_ignore_mode {
        previous_git_ignore_entries.into_iter().filter(|entry| desired_git_ignore_entries.contains(entry)).collect()
    } else {
        BTreeSet::new()
    };
    for (path, (remove, add)) in git_ignore_changes {
        let Some(old) = fresh.files.iter().find(|file| file.path == path) else { continue };
        let text = String::from_utf8(old.bytes.clone().unwrap_or_default()).map_err(|_| failure("invalidFile", &old.path))?;
        let (updated, added) = update_git_ignore_entries(text, &remove, &add);
        if fresh.input.git_ignore_mode.as_ref().is_some_and(|mode| git_ignore_path(mode) == path) {
            git_ignore_entries.extend(added);
        }
        let bytes = updated.into_bytes();
        if old.bytes.as_ref().is_some_and(|current| current == &bytes) { continue }
        budget = budget.checked_sub(bytes.len()).ok_or_else(AppError::invalid_request)?;
        files.push(OperationFile {
            path: old.path.clone(),
            before_hash: old.hash.clone(),
            after_hash: Some(sha256(&bytes)),
            bytes: Some(bytes),
        });
    }
    let previous_resources = fresh
        .lock
        .as_ref()
        .map(|lock| {
            lock.resources
                .iter()
                .map(|resource| resource.resource_id.as_str())
                .collect::<BTreeSet<_>>()
        })
        .unwrap_or_default();
    let skipped = skipped_skills
        .iter()
        .map(String::as_str)
        .collect::<BTreeSet<_>>();
    let resources = plan
        .resources
        .iter()
        .filter(|resource| !resource.resource_id.starts_with("instruction/"))
        .filter(|resource| {
            !skipped.contains(resource.resource_id.as_str())
                || previous_resources.contains(resource.resource_id.as_str())
        })
        .cloned()
        .collect::<Vec<_>>();
    let lock = ProjectLock { api_configuration: fresh.lock.as_ref().and_then(|lock| lock.api_configuration.clone()),
        schema_version: "1.0".into(),
        project_id: fresh.project_id.clone(),
        agent_id: fresh.input.agent_id.clone(),
        updated_at: chrono::Utc::now().to_rfc3339(),
        resources,
        outputs: outputs.into_values().collect(),
        git_ignore_mode: fresh.input.git_ignore_mode.clone(),
        git_ignore_entries: git_ignore_entries.into_iter().collect(),
    };
    let bytes = write_scope.encode_lock(&lock)?;
    if bytes.len() > budget {
        return Err(AppError::invalid_request());
    }
    let op = Operation {
        auto_recovery_attempted: false, recovery_error: None,
        linked_removals: links.to_vec(),
        schema_version: "1.0".into(),
        project_id: fresh.project_id,
        agent_id: fresh.input.agent_id,
        path: fresh.input.path.clone(),
        created_at: lock.updated_at.clone(),
        files,
        skills,
        retained,
        lock: OperationFile {
            path: lock_path,
            before_hash: fresh.lock_hash,
            after_hash: Some(sha256(&bytes)),
            bytes: Some(bytes),
        },
    };
    let journal = encode(&op)?;
    store(home, &write_scope.operation_path(&op.project_id)?, &journal)?;
    staged.retain_for_recovery();
    let mut result = resume_in(home, &fresh.input.path, &op.agent_id, write_scope)?;
    result.skipped_skills = skipped_skills;
    Ok(result)
}

#[cfg(test)]
mod tests;

pub(crate) fn inspect_agent_resources(home: &Path, agent: &str) -> Result<ProjectResourceInspection, AppError> {
    let root = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    existing::inspect_in(home, &root.to_string_lossy(), agent, WriteScope::User)
}
