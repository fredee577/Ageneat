use std::fs;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use sha2::{Digest, Sha256};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::backup::{BackupEntryType, LinkTargetScope};

use crate::runtime::constants::ATOMIC_FILE_SEQUENCE;

pub(crate) fn write_file_if_absent(path: &Path, contents: &[u8]) -> Result<(), AppError> {
    if path.exists() {
        return Ok(());
    }

    let parent = path.parent().ok_or_else(AppError::operation_failed)?;
    let sequence = ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary_path = parent.join(format!(
        ".ageneat-initializing-{}-{sequence}.tmp",
        std::process::id()
    ));
    let write_result = (|| -> Result<bool, AppError> {
        let mut temporary_file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary_path)
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        temporary_file
            .write_all(contents)
            .and_then(|_| temporary_file.sync_all())
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        match fs::hard_link(&temporary_path, path) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
            Err(error) => Err(AppError::filesystem(
                FilesystemOperation::Move,
                path,
                &error,
            )),
        }
    })();
    let cleanup_result = fs::remove_file(&temporary_path);

    match write_result {
        Ok(_) => cleanup_result.map_err(|error| {
            AppError::filesystem(FilesystemOperation::Remove, &temporary_path, &error)
        }),
        Err(error) => Err(error),
    }
}

/// 同目录暂存并同步后替换单个文件，不承诺跨文件原子性。 / Stage and sync one file before replacement; no cross-file atomicity.
pub(crate) fn replace_file_atomically(path: &Path, contents: &[u8]) -> Result<(), AppError> {
    replace_file_atomically_with_mode(path, contents, None)
}

pub(crate) fn replace_file_atomically_with_mode(
    path: &Path,
    contents: &[u8],
    mode: Option<u32>,
) -> Result<(), AppError> {
    let parent = path.parent().ok_or_else(AppError::operation_failed)?;
    let sequence = ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary_path = parent.join(format!(
        ".ageneat-replacing-{}-{sequence}.tmp",
        std::process::id()
    ));
    let write_result = (|| {
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        // 权限随暂存文件一起提交，避免续写遇到内容与权限的中间状态。 / Commit permissions with staged bytes to avoid partial permission updates.
        #[cfg(unix)]
        if let Some(mode) = mode {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(mode);
        }
        #[cfg(not(unix))]
        let _ = mode;
        let mut temporary_file = options.open(&temporary_path).map_err(|error| {
            AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
        })?;
        temporary_file
            .write_all(contents)
            .and_then(|_| temporary_file.sync_all())
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        fs::rename(&temporary_path, path)
            .map_err(|error| AppError::filesystem(FilesystemOperation::Move, path, &error))
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temporary_path);
    }
    write_result
}

pub(crate) fn node_type(path: &Path) -> Result<BackupEntryType, AppError> {
    let metadata = fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::precondition_failed()
        } else {
            AppError::filesystem(FilesystemOperation::Read, path, &error)
        }
    })?;
    let file_type = metadata.file_type();
    if file_type.is_file() {
        Ok(BackupEntryType::File)
    } else if file_type.is_dir() {
        Ok(BackupEntryType::Directory)
    } else if file_type.is_symlink() {
        Ok(BackupEntryType::Symlink)
    } else {
        Err(AppError::backup_failed())
    }
}

pub(crate) fn node_checksum(path: &Path) -> Result<String, AppError> {
    match node_type(path)? {
        BackupEntryType::File => file_checksum(path),
        BackupEntryType::Symlink => {
            let target = fs::read_link(path)
                .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?;
            Ok(sha256(target.as_os_str().as_encoded_bytes()))
        }
        BackupEntryType::Directory => directory_checksum(path),
    }
}

pub(crate) fn file_checksum(path: &Path) -> Result<String, AppError> {
    let bytes = fs::read(path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?;
    Ok(sha256(&bytes))
}

pub(crate) fn directory_checksum(root: &Path) -> Result<String, AppError> {
    let mut records = Vec::new();
    append_directory_checksum_records(root, Path::new(""), &mut records)?;
    Ok(sha256(records.join("\n").as_bytes()))
}

pub(crate) fn append_directory_checksum_records(
    directory: &Path,
    relative_directory: &Path,
    records: &mut Vec<String>,
) -> Result<(), AppError> {
    let mut children = fs::read_dir(directory)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, directory, &error))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, directory, &error))?;
    children.sort_by_key(|entry| entry.file_name());

    for child in children {
        let path = child.path();
        let relative_path = relative_directory.join(child.file_name());
        let path_text = path_to_manifest_string(&relative_path);
        match node_type(&path)? {
            BackupEntryType::Directory => {
                records.push(format!("directory:{}", path_text));
                append_directory_checksum_records(&path, &relative_path, records)?;
            }
            BackupEntryType::File => {
                records.push(format!("file:{}:{}", path_text, file_checksum(&path)?))
            }
            BackupEntryType::Symlink => {
                records.push(format!("symlink:{}:{}", path_text, node_checksum(&path)?))
            }
        }
    }
    Ok(())
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("sha256:{:x}", hasher.finalize())
}

pub(crate) fn copy_node(source: &Path, destination: &Path) -> Result<(), AppError> {
    let destination_parent = destination.parent().ok_or_else(AppError::backup_failed)?;
    fs::create_dir_all(destination_parent).map_err(|error| {
        AppError::filesystem(FilesystemOperation::Write, destination_parent, &error)
    })?;
    set_private_directory_permissions(destination_parent)?;
    match node_type(source)? {
        BackupEntryType::File => {
            fs::copy(source, destination).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Copy, destination, &error)
            })?;
            Ok(())
        }
        BackupEntryType::Directory => {
            fs::create_dir(destination).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, destination, &error)
            })?;
            for child in fs::read_dir(source)
                .map_err(|error| AppError::filesystem(FilesystemOperation::Read, source, &error))?
            {
                let child = child.map_err(|error| {
                    AppError::filesystem(FilesystemOperation::Read, source, &error)
                })?;
                copy_node(&child.path(), &destination.join(child.file_name()))?;
            }
            Ok(())
        }
        BackupEntryType::Symlink => copy_symlink(source, destination),
    }
}

pub(crate) fn copy_symlink(source: &Path, destination: &Path) -> Result<(), AppError> {
    let target = fs::read_link(source)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, source, &error))?;
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, destination)
            .map_err(|error| AppError::filesystem(FilesystemOperation::Copy, destination, &error))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        // 失效链接仍须保留节点类型。 / Preserve the node type even when its target is missing.
        let target_is_directory = fs::symlink_metadata(source)
            .map_err(|error| AppError::filesystem(FilesystemOperation::Read, source, &error))?
            .file_type().is_symlink_dir();
        if target_is_directory {
            std::os::windows::fs::symlink_dir(target, destination)
        } else {
            std::os::windows::fs::symlink_file(target, destination)
        }
        .map_err(|error| AppError::filesystem(FilesystemOperation::Copy, destination, &error))
    }
}

pub(crate) fn protect_backup_node(path: &Path) -> Result<(), AppError> {
    match node_type(path)? {
        BackupEntryType::Directory => {
            set_private_directory_permissions(path)?;
            for child in fs::read_dir(path)
                .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?
            {
                protect_backup_node(
                    &child
                        .map_err(|error| {
                            AppError::filesystem(FilesystemOperation::Read, path, &error)
                        })?
                        .path(),
                )?;
            }
            Ok(())
        }
        BackupEntryType::File => set_private_file_permissions(path),
        BackupEntryType::Symlink => Ok(()),
    }
}

#[cfg(unix)]
pub(crate) fn set_private_directory_permissions(path: &Path) -> Result<(), AppError> {
    use std::os::unix::fs::PermissionsExt;

    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
}

#[cfg(not(unix))]
pub(crate) fn set_private_directory_permissions(_path: &Path) -> Result<(), AppError> {
    Ok(())
}

#[cfg(unix)]
pub(crate) fn set_private_file_permissions(path: &Path) -> Result<(), AppError> {
    use std::os::unix::fs::PermissionsExt;

    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
}

#[cfg(not(unix))]
pub(crate) fn set_private_file_permissions(_path: &Path) -> Result<(), AppError> {
    Ok(())
}

pub(crate) fn link_target_scope(
    source_path: &Path,
    target: &Path,
    user_home: &Path,
) -> LinkTargetScope {
    let resolved_target = if target.is_absolute() {
        lexical_normalize(target)
    } else {
        lexical_normalize(&source_path.parent().unwrap_or(source_path).join(target))
    };
    if crate::runtime::path_guard::boundaries()
        .values()
        .filter(|scope| scope.native_agent)
        .any(|scope| resolved_target.starts_with(user_home.join(&scope.scan_root)))
    {
        LinkTargetScope::AgentInternal
    } else {
        LinkTargetScope::External
    }
}

pub(crate) fn lexical_normalize(path: &Path) -> PathBuf {
    use std::path::Component;

    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) => normalized.push(prefix.as_os_str()),
            Component::RootDir => normalized.push(Path::new("/")),
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            Component::Normal(segment) => normalized.push(segment),
        }
    }
    normalized
}

pub(crate) fn path_to_manifest_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub(crate) fn collect_file_entries(
    root: &Path,
    directory: &Path,
    files: &mut Vec<(String, u64)>,
) -> Result<(), AppError> {
    if directory
        .strip_prefix(root)
        .map_err(|_| AppError::path_out_of_bounds())?
        .components()
        .count()
        > crate::runtime::constants::MAX_SCAN_DEPTH
    {
        return Err(AppError::precondition_failed());
    }
    for entry in fs::read_dir(directory).map_err(|_| AppError::precondition_failed())? {
        if files.len() >= crate::runtime::constants::MAX_SCANNED_FILE_COUNT {
            return Err(AppError::precondition_failed());
        }
        let entry = entry.map_err(|_| AppError::precondition_failed())?;
        let path = entry.path();
        let metadata = fs::symlink_metadata(&path).map_err(|_| AppError::precondition_failed())?;
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            collect_file_entries(root, &path, files)?;
            continue;
        }
        if metadata.is_file() {
            let relative = path
                .strip_prefix(root)
                .map_err(|_| AppError::precondition_failed())?
                .to_string_lossy()
                .replace('\\', "/");
            files.push((relative, metadata.len()));
        }
    }
    Ok(())
}
