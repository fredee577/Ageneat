use super::{
    filesystem::{replace_file_atomically_with_mode, sha256},
    library::{guarded_library_path, read_library_at_home},
    path_guard::{boundaries, boundary, is_safe_relative_path},
};
use crate::{errors::AppError, models::project::*};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_FILES: usize = 5000;

pub(crate) fn failure(reason: &str, path: &str) -> AppError {
    let mut error = AppError::precondition_failed();
    error.params.insert("reason".into(), reason.into());
    error.params.insert("path".into(), path.into());
    error
}

fn guard(root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(relative) || relative.chars().any(char::is_control) {
        return Err(AppError::path_out_of_bounds());
    }
    let mut path = root.to_path_buf();
    for part in Path::new(relative).components() {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(failure("unsafePath", relative))
            }
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(failure("readFailed", relative)),
        }
    }
    Ok(path)
}
fn project_root(home: &Path, path: &str) -> Result<PathBuf, AppError> {
    if !Path::new(path).is_absolute() {
        return Err(AppError::invalid_request());
    }
    let root = fs::canonicalize(path).map_err(|_| failure("invalidFolder", path))?;
    let home = fs::canonicalize(home).map_err(|_| AppError::operation_failed())?;
    if !root.is_dir()
        || root == home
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
fn executable(meta: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        false
    }
}
fn read_file(root: &Path, relative: &str) -> Result<ProjectFile, AppError> {
    let path = guard(root, relative)?;
    match fs::metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ProjectFile {
            path: relative.into(),
            bytes: None,
            hash: None,
            executable: false,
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
            Ok(ProjectFile {
                path: relative.into(),
                hash: Some(sha256(&bytes)),
                bytes: Some(bytes),
                executable: executable(&meta),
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
    store_with_mode(root, relative, bytes, false)
}
fn store_with_mode(
    root: &Path,
    relative: &str,
    bytes: &[u8],
    executable: bool,
) -> Result<(), AppError> {
    let path = guard(root, relative)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| failure("writeFailed", relative))?;
    let path = guard(root, relative)?;
    replace_file_atomically_with_mode(&path, bytes, Some(if executable { 0o700 } else { 0o600 }))?;
    sync_parent(&path)
}
fn sync_parent(path: &Path) -> Result<(), AppError> {
    #[cfg(unix)]
    {
        fs::File::open(path.parent().unwrap())
            .and_then(|file| file.sync_all())
            .map_err(|_| failure("writeFailed", &path.to_string_lossy()))?;
    }
    Ok(())
}
fn info_path(id: &str) -> Result<String, AppError> {
    if uuid::Uuid::parse_str(id).is_err() {
        return Err(AppError::invalid_request());
    }
    Ok(format!(".ageneat/projects/{id}/project.json"))
}
fn operation_path(id: &str) -> Result<String, AppError> {
    info_path(id)?;
    Ok(format!(".ageneat/projects/{id}/operation.json"))
}
fn lock_path(agent: &str) -> Result<String, AppError> {
    Ok(format!(
        ".ageneat/{}/project-lock.json",
        boundary(agent)?.directory
    ))
}

pub(crate) fn is_managed(path: &str, agent_id: &str) -> Result<bool, AppError> {
    Ok(read_lock(path, agent_id)?.is_some())
}

pub(crate) fn read_lock(path: &str, agent_id: &str) -> Result<Option<ProjectLock>, AppError> {
    let root = Path::new(path);
    if !root.is_absolute() { return Err(AppError::invalid_request()); }
    if !root.exists() { return Ok(None); }
    for ancestor in root.ancestors() {
        if fs::symlink_metadata(ancestor).map_err(|_| AppError::scan_failed())?.file_type().is_symlink() {
            return Err(AppError::path_out_of_bounds());
        }
    }
    // 只读当前 Agent 的固定 lock 文件，不扫描项目内容。 / Read only the current Agent's fixed lock file, never scan project content.
    let file = read_file(root, &lock_path(agent_id)?)?;
    if file.bytes.is_none() { return Ok(None); }
    let lock: ProjectLock = json(&file)?;
    if lock.agent_id != agent_id { return Ok(None); }
    if lock.schema_version != "1.0" || uuid::Uuid::parse_str(&lock.project_id).is_err() {
        return Err(AppError::invalid_request());
    }
    Ok(Some(lock))
}
fn identity(home: &Path, root: &Path, create: bool) -> Result<Option<ProjectInfo>, AppError> {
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
fn allowed(agent: &str, path: &str) -> bool {
    is_safe_relative_path(path)
        && !path.chars().any(char::is_control)
        && boundary(agent).is_ok_and(|b| {
            b.project_files.iter().any(|p| p == path)
                || b.project_skill_root
                    .as_ref()
                    .is_some_and(|p| path.starts_with(&format!("{p}/")))
        })
}
fn walk(
    root: &Path,
    relative: &str,
    output: &mut Vec<ProjectFile>,
    budget: &mut usize,
) -> Result<(), AppError> {
    if Path::new(relative).components().count() > 64 {
        return Err(failure("tooLarge", relative));
    }
    let path = guard(root, relative)?;
    let meta = fs::metadata(&path).map_err(|_| failure("readFailed", relative))?;
    if meta.is_dir() {
        let mut entries = fs::read_dir(path)
            .map_err(|_| AppError::operation_failed())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| AppError::operation_failed())?;
        if entries.len() > MAX_FILES {
            return Err(failure("tooLarge", relative));
        }
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            walk(
                root,
                &format!(
                    "{relative}/{}",
                    entry
                        .file_name()
                        .to_str()
                        .ok_or_else(AppError::invalid_request)?
                ),
                output,
                budget,
            )?;
        }
    } else {
        let file = read_file(root, relative)?;
        let size = file.bytes.as_ref().map_or(0, Vec::len);
        *budget = budget
            .checked_sub(size)
            .ok_or_else(|| failure("tooLarge", relative))?;
        if output.len() >= MAX_FILES {
            return Err(failure("tooLarge", relative));
        }
        output.push(file);
    }
    Ok(())
}

pub(crate) fn snapshot(home: &Path, input: &ProjectInput) -> Result<ProjectSnapshot, AppError> {
    let scope = boundary(&input.agent_id)?;
    if scope.project_files.is_empty() {
        return Err(AppError::unsupported());
    }
    let root = project_root(home, &input.path)?;
    let info = identity(home, &root, true)?.unwrap();
    if read_file(home, &operation_path(&info.project_id)?)?
        .bytes
        .is_some()
    {
        return Err(failure("pendingOperation", &input.path));
    }
    let mut input = input.clone();
    input.path = info.path;
    let lock_file = read_file(&root, &lock_path(&input.agent_id)?)?;
    if lock_file.executable {
        return Err(failure("invalidFile", &lock_file.path));
    }
    let lock: Option<ProjectLock> = if lock_file.bytes.is_some() {
        Some(json(&lock_file)?)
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
    if input.resources.is_empty() || input.resources.len() > MAX_FILES {
        return Err(AppError::invalid_request());
    }
    let catalog = read_library_at_home(home)?;
    let mut resources = Vec::new();
    let mut ids = BTreeSet::new();
    let mut orders = BTreeSet::new();
    let mut budget = MAX_BYTES;
    for reference in &mut input.resources {
        let resource = catalog
            .resources
            .iter()
            .find(|r| r.id == reference.resource_id)
            .ok_or_else(|| failure("missingResource", &reference.resource_id))?;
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
            walk(&library, relative, &mut files, &mut budget)?;
            for file in &mut files {
                file.path = file
                    .path
                    .strip_prefix(&format!("{relative}/"))
                    .unwrap()
                    .into();
            }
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
    let mut paths: BTreeSet<String> = scope.project_files.iter().cloned().collect();
    if let Some(lock) = &lock {
        for output in &lock.outputs {
            if !allowed(&input.agent_id, &output.path) {
                return Err(AppError::path_out_of_bounds());
            }
            paths.insert(output.path.clone());
        }
    }
    for resource in &resources {
        if resource.kind == "skill" {
            let prefix = format!(
                "{}/{}",
                scope
                    .project_skill_root
                    .as_ref()
                    .ok_or_else(AppError::unsupported)?,
                resource
                    .resource_id
                    .strip_prefix("skill/")
                    .ok_or_else(AppError::invalid_request)?
            );
            for file in &resource.files {
                if file.path != "resource-meta.json" {
                    paths.insert(format!("{prefix}/{}", file.path));
                }
            }
            let dir = guard(&root, &prefix)?;
            if dir.exists() {
                let mut existing = Vec::new();
                walk(&root, &prefix, &mut existing, &mut budget)?;
                for file in existing {
                    paths.insert(file.path);
                }
            }
        }
    }
    let git = guard(&root, ".git")?;
    if git.exists() && !git.is_dir() {
        return Err(failure("gitWorktreeUnsupported", ".git"));
    }
    let git_exclude = git.is_dir();
    if git_exclude {
        paths.insert(".git/info/exclude".into());
    }
    let mut files = Vec::new();
    for path in paths {
        let file = read_file(&root, &path)?;
        budget = budget
            .checked_sub(file.bytes.as_ref().map_or(0, Vec::len))
            .ok_or_else(|| failure("tooLarge", &path))?;
        files.push(file);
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
        git_exclude,
    })
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OperationFile {
    path: String,
    before_hash: Option<String>,
    before_executable: bool,
    bytes: Option<Vec<u8>>,
    after_hash: Option<String>,
    executable: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Operation {
    schema_version: String,
    project_id: String,
    agent_id: String,
    path: String,
    created_at: String,
    files: Vec<OperationFile>,
    lock: OperationFile,
}

fn operation(home: &Path, root: &Path) -> Result<Option<Operation>, AppError> {
    let Some(info) = identity(home, root, false)? else {
        return Ok(None);
    };
    let file = read_file(home, &operation_path(&info.project_id)?)?;
    if file.bytes.is_none() {
        return Ok(None);
    }
    let op: Operation = json(&file)?;
    if op.schema_version != "1.0"
        || op.project_id != info.project_id
        || Path::new(&op.path) != root
        || op.lock.path != lock_path(&op.agent_id)?
    {
        return Err(AppError::invalid_request());
    }
    let mut seen = BTreeSet::new();
    let mut budget = MAX_BYTES;
    for file in op.files.iter().chain(std::iter::once(&op.lock)) {
        if file.path != op.lock.path
            && file.path != ".git/info/exclude"
            && !allowed(&op.agent_id, &file.path)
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
    let lock: ProjectLock = serde_json::from_slice(
        op.lock
            .bytes
            .as_deref()
            .ok_or_else(AppError::invalid_request)?,
    )
    .map_err(|_| AppError::invalid_request())?;
    if lock.schema_version != "1.0"
        || lock.project_id != op.project_id
        || lock.agent_id != op.agent_id
    {
        return Err(AppError::invalid_request());
    }
    let mut output_paths = BTreeSet::new();
    for output in &lock.outputs {
        if !allowed(&op.agent_id, &output.path)
            || !output_paths.insert(&output.path)
            || !op.files.iter().any(|file| {
                file.path == output.path
                    && file.after_hash.as_ref() == Some(&output.hash)
                    && file.executable == output.executable
            })
        {
            return Err(AppError::invalid_request());
        }
    }
    if op.files.iter().any(|file| {
        file.path != ".git/info/exclude"
            && file.bytes.is_some()
            && !output_paths.contains(&file.path)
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
            .chain(std::iter::once(op.lock.path))
            .collect(),
    }))
}
fn matches(file: &ProjectFile, hash: &Option<String>, executable: bool) -> bool {
    &file.hash == hash && (hash.is_none() || file.executable == executable)
}
fn check(root: &Path, file: &OperationFile) -> Result<bool, AppError> {
    let current = read_file(root, &file.path)?;
    if matches(&current, &file.after_hash, file.executable) {
        return Ok(true);
    }
    if matches(&current, &file.before_hash, file.before_executable)
        || (current.hash == file.after_hash && current.executable == file.before_executable)
    {
        return Ok(false);
    }
    Err(failure("fileChanged", &file.path))
}
fn apply_file(root: &Path, file: &OperationFile) -> Result<(), AppError> {
    if check(root, file)? {
        return Ok(());
    }
    if let Some(bytes) = &file.bytes {
        store_with_mode(root, &file.path, bytes, file.executable)?;
    } else {
        let target = guard(root, &file.path)?;
        fs::remove_file(&target).map_err(|_| failure("writeFailed", &file.path))?;
        sync_parent(&target)?;
    }
    if !matches(
        &read_file(root, &file.path)?,
        &file.after_hash,
        file.executable,
    ) {
        return Err(failure("writeFailed", &file.path));
    }
    Ok(())
}
// 只保存待写入内容；中断后向前完成，不备份、不回滚。 / Persist intended bytes only; resume forward without backup or rollback.
pub(crate) fn resume(home: &Path, path: &str) -> Result<ProjectWriteResult, AppError> {
    let root = project_root(home, path)?;
    let op = operation(home, &root)?.ok_or_else(AppError::not_found)?;
    for file in op.files.iter().chain(std::iter::once(&op.lock)) {
        check(&root, file)?;
    }
    for file in &op.files {
        apply_file(&root, file)?;
    }
    for file in &op.files {
        if !matches(
            &read_file(&root, &file.path)?,
            &file.after_hash,
            file.executable,
        ) {
            return Err(failure("fileChanged", &file.path));
        }
    }
    apply_file(&root, &op.lock)?;
    let journal = guard(home, &operation_path(&op.project_id)?)?;
    fs::remove_file(&journal).map_err(|_| AppError::operation_failed())?;
    sync_parent(&journal)?;
    Ok(ProjectWriteResult {
        project_id: op.project_id,
        path: op.path,
    })
}

pub(crate) fn apply(home: &Path, plan: &ProjectPlan) -> Result<ProjectWriteResult, AppError> {
    let fresh = snapshot(home, &plan.snapshot.input)?;
    if encode(&fresh)? != encode(&plan.snapshot)? {
        return Err(failure("previewExpired", &fresh.input.path));
    }
    let mut seen = BTreeSet::new();
    let mut files = Vec::new();
    let mut outputs = Vec::new();
    let mut budget = MAX_BYTES;
    if plan.writes.len() > MAX_FILES || plan.writes.is_empty() {
        return Err(AppError::invalid_request());
    }
    for write in &plan.writes {
        if !allowed(&fresh.input.agent_id, &write.path) || !seen.insert(&write.path) {
            return Err(AppError::path_out_of_bounds());
        }
        let old = fresh
            .files
            .iter()
            .find(|f| f.path == write.path)
            .ok_or_else(AppError::invalid_request)?;
        let owned = fresh
            .lock
            .as_ref()
            .and_then(|l| l.outputs.iter().find(|o| o.path == write.path));
        if let Some(owned) = owned {
            if old.hash.as_ref() != Some(&owned.hash) || old.executable != owned.executable {
                return Err(failure("fileChanged", &write.path));
            }
        }
        if write.bytes.is_none() && owned.is_none() {
            return Err(AppError::invalid_request());
        }
        budget = budget
            .checked_sub(write.bytes.as_ref().map_or(0, Vec::len))
            .ok_or_else(AppError::invalid_request)?;
        let after_hash = write.bytes.as_deref().map(sha256);
        if let Some(hash) = &after_hash {
            outputs.push(ProjectOutput {
                path: write.path.clone(),
                hash: hash.clone(),
                executable: write.executable,
                owned_keys: write.owned_keys.clone(),
            });
        }
        files.push(OperationFile {
            path: write.path.clone(),
            before_hash: old.hash.clone(),
            before_executable: old.executable,
            bytes: write.bytes.clone(),
            after_hash,
            executable: write.executable,
        });
    }
    if fresh
        .lock
        .as_ref()
        .is_some_and(|l| l.outputs.iter().any(|o| !seen.contains(&o.path)))
    {
        return Err(AppError::invalid_request());
    }
    let lock_path = lock_path(&fresh.input.agent_id)?;
    if fresh.git_exclude {
        let old = fresh
            .files
            .iter()
            .find(|f| f.path == ".git/info/exclude")
            .unwrap();
        let mut text = String::from_utf8(old.bytes.clone().unwrap_or_default())
            .map_err(|_| failure("invalidFile", &old.path))?;
        for path in seen
            .iter()
            .map(|p| p.as_str())
            .chain(std::iter::once(lock_path.as_str()))
        {
            let pattern = format!(
                "/{}",
                path.replace('\\', "\\\\")
                    .replace('*', "\\*")
                    .replace('?', "\\?")
                    .replace('[', "\\[")
                    .replace(']', "\\]")
                    .replace(' ', "\\ ")
            );
            if !text.lines().any(|line| line == pattern) {
                if !text.is_empty() && !text.ends_with('\n') {
                    text.push('\n');
                }
                text.push_str(&pattern);
                text.push('\n');
            }
        }
        let bytes = text.into_bytes();
        budget = budget
            .checked_sub(bytes.len())
            .ok_or_else(AppError::invalid_request)?;
        files.insert(
            0,
            OperationFile {
                path: old.path.clone(),
                before_hash: old.hash.clone(),
                before_executable: old.executable,
                after_hash: Some(sha256(&bytes)),
                bytes: Some(bytes),
                executable: false,
            },
        );
    }
    let lock = ProjectLock {
        schema_version: "1.0".into(),
        project_id: fresh.project_id.clone(),
        agent_id: fresh.input.agent_id.clone(),
        updated_at: chrono::Utc::now().to_rfc3339(),
        resources: fresh.input.resources.clone(),
        outputs,
    };
    let bytes = encode(&lock)?;
    if bytes.len() > budget {
        return Err(AppError::invalid_request());
    }
    let op = Operation {
        schema_version: "1.0".into(),
        project_id: fresh.project_id,
        agent_id: fresh.input.agent_id,
        path: fresh.input.path.clone(),
        created_at: lock.updated_at.clone(),
        files,
        lock: OperationFile {
            path: lock_path,
            before_hash: fresh.lock_hash,
            before_executable: false,
            after_hash: Some(sha256(&bytes)),
            bytes: Some(bytes),
            executable: false,
        },
    };
    let journal = encode(&op)?;
    // 数组编码有额外体积；写入前保证恢复记录仍能完整读取。 / Account for byte-array encoding before persisting a readable recovery record.
    if journal.len() > MAX_BYTES {
        return Err(failure("tooLarge", "operation.json"));
    }
    store(home, &operation_path(&op.project_id)?, &journal)?;
    resume(home, &fresh.input.path)
}

#[cfg(test)]
mod tests;
