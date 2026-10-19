use super::{
    constants::MAX_TEXT_FILE_BYTES,
    filesystem::{collect_file_entries, node_checksum, replace_file_atomically},
    path_guard::guarded_source,
};
use crate::errors::AppError;
use crate::models::source_snapshot::{
    NativeFileWrite, SourceFile, SourceReference, SourceSnapshot,
};
use std::{fs, path::Path};

pub(crate) fn read_source_snapshots(
    request: &[SourceReference],
) -> Result<Vec<SourceSnapshot>, AppError> {
    let home = crate::platform::current_user_home()?;
    request
        .iter()
        .map(|source| {
            read_source_at_home(&home, source)
                .map_err(|error| error.organize_source(&source.path, "readSource"))
        })
        .collect()
}

pub(crate) fn read_source_at_home(
    home: &Path,
    source: &SourceReference,
) -> Result<SourceSnapshot, AppError> {
    let path = if source.allow_read_only_symlinks {
        super::path_guard::guarded_read_only_source(home, &source.agent_id, &source.path)?
    } else {
        guarded_source(home, &source.agent_id, &source.path)?
    };
    let before = node_checksum(&path)?;
    let metadata = fs::metadata(&path).map_err(|error| {
        AppError::filesystem(crate::errors::FilesystemOperation::Read, &path, &error)
    })?;
    let mut files = Vec::new();
    let content = if metadata.is_dir() {
        collect_file_entries(&path, &path, &mut files)?;
        None
    } else {
        if metadata.len() > MAX_TEXT_FILE_BYTES {
            return Err(AppError::precondition_failed().with_reason("sourceTooLarge"));
        }
        Some(fs::read_to_string(&path).map_err(|error| {
            AppError::filesystem(crate::errors::FilesystemOperation::Read, &path, &error)
        })?)
    };
    if before != node_checksum(&path)? {
        return Err(AppError::precondition_failed().with_reason("sourceChanged"));
    }
    let mut text_files = std::collections::BTreeMap::new();
    for (relative, size) in &files {
        if relative.ends_with(".json") && *size <= MAX_TEXT_FILE_BYTES {
            if let Ok(text) = fs::read_to_string(path.join(relative)) {
                text_files.insert(relative.clone(), text);
            }
        }
    }
    if before != node_checksum(&path)? {
        return Err(AppError::precondition_failed().with_reason("sourceChanged"));
    }
    Ok(SourceSnapshot {
        agent_id: source.agent_id.clone(),
        allow_read_only_symlinks: source.allow_read_only_symlinks,
        path: source.path.clone(),
        checksum: before,
        text_files,
        content,
        files: files
            .into_iter()
            .map(|(path, size_bytes)| SourceFile { path, size_bytes })
            .collect(),
    })
}

pub(crate) fn validate_snapshot_source(
    home: &Path,
    snapshot: &SourceSnapshot,
) -> Result<(), AppError> {
    let path = if snapshot.allow_read_only_symlinks {
        super::path_guard::guarded_read_only_source(home, &snapshot.agent_id, &snapshot.path)?
    } else {
        guarded_source(home, &snapshot.agent_id, &snapshot.path)?
    };
    if node_checksum(&path)? != snapshot.checksum {
        return Err(AppError::precondition_failed().with_reason("sourceChanged"));
    }
    Ok(())
}

pub(crate) fn validate_source(
    home: &Path,
    agent_id: &str,
    path: &str,
    expected: &str,
) -> Result<(), AppError> {
    let path = guarded_source(home, agent_id, path)?;
    if node_checksum(&path)? != expected {
        return Err(AppError::precondition_failed().with_reason("sourceChanged"));
    }
    Ok(())
}

pub(crate) fn execute_native_writes(
    home: &Path,
    writes: &[NativeFileWrite],
) -> Result<(), AppError> {
    for write in writes {
        validate_source(
            home,
            &write.agent_id,
            &write.original_path,
            &write.expected_checksum,
        )?;
        let path = guarded_source(home, &write.agent_id, &write.original_path)?;
        let before = std::fs::read(&path).map_err(|_| AppError::operation_failed())?;
        super::resource_policy::ensure_config_unchanged(&write.original_path, Some(&before), Some(write.content.as_bytes()))?;
    }
    for write in writes {
        let path = guarded_source(home, &write.agent_id, &write.original_path)?;
        replace_file_atomically(&path, write.content.as_bytes())
            .map_err(|error| error.organize_source(&write.original_path, "writeSettings"))?;
    }
    Ok(())
}
