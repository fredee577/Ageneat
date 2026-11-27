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
        let opened = crate::platform::filesystem::create_staged_file(&temporary_path, mode);
        let mut temporary_file = opened.map_err(|error| {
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

// 摘要标记不作为文件名；避免 Windows 冒号与数据流语义。 / Keep digest labels out of filenames and Windows stream syntax.
pub(crate) fn sha256_path_component(bytes: &[u8]) -> String {
    sha256(bytes).replace(':', "-")
}

// Windows 读取链接可去掉扩展前缀；不解析目标，仍检测相对链接和改指向。 / Windows may strip verbatim prefixes; hash spelling without resolving targets or hiding retargeting.
pub(crate) fn symlink_target_hash(target: &Path) -> String {
    sha256(format!("symlink:{}", crate::platform::path_spelling(target).to_string_lossy()).as_bytes())
}

#[cfg(test)]
mod symlink_hash_tests {
    use super::*;
    #[test]
    fn preserves_relative_text_and_detects_retargeting() {
        assert_eq!(symlink_target_hash(Path::new("demo")), sha256(b"symlink:demo"));
        assert_ne!(symlink_target_hash(Path::new("demo")), symlink_target_hash(Path::new("other")));
        assert_ne!(symlink_target_hash(Path::new("demo")), symlink_target_hash(Path::new("../demo")));
    }
    #[cfg(windows)]
    #[test]
    fn windows_prefix_does_not_change_target_identity() {
        for (ordinary, extended) in [(r"C:\home\skill", r"\\?\C:\home\skill"), (r"\\server\share\skill", r"\\?\UNC\server\share\skill")] {
            assert_eq!(symlink_target_hash(Path::new(ordinary)), symlink_target_hash(Path::new(extended)));
        }
    }
}

#[cfg(all(test, unix))]
mod private_mode_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn atomic_private_writes_preserve_unix_permissions() {
        let root = std::env::temp_dir().join(format!("ageneat-mode-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        set_private_directory_permissions(&root).unwrap();
        assert_eq!(fs::metadata(&root).unwrap().permissions().mode() & 0o777, 0o700);
        let path = root.join("private.json");
        for bytes in [b"first".as_slice(), b"second".as_slice()] {
            replace_file_atomically_with_mode(&path, bytes, Some(0o600)).unwrap();
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
        fs::remove_dir_all(root).unwrap();
    }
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
    let directory = crate::platform::filesystem::symlink_is_directory(source)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, source, &error))?;
    crate::platform::filesystem::create_symlink(&target, destination, directory)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Copy, destination, &error))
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

pub(crate) fn set_private_directory_permissions(path: &Path) -> Result<(), AppError> {
    crate::platform::filesystem::set_private_permissions(path, true)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
}

pub(crate) fn set_private_file_permissions(path: &Path) -> Result<(), AppError> {
    crate::platform::filesystem::set_private_permissions(path, false)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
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

/// 操作日志集中到 tmp，目标附近只留原子替换暂存。 / Centralize journals in tmp; keep atomic staging beside targets.
pub(crate) fn operation_temp_path(home: &Path, name: &str) -> Result<PathBuf, AppError> {
    let relative = format!(".ageneat/tmp/{name}");
    let path = super::project::guard(home, &relative)?;
    fs::create_dir_all(path.parent().ok_or_else(AppError::operation_failed)?).map_err(|_| AppError::operation_failed())?;
    super::project::guard(home, &relative)
}
