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
        .map(|source| read_source_at_home(&home, source))
        .collect()
}

pub(crate) fn read_source_at_home(
    home: &Path,
    source: &SourceReference,
) -> Result<SourceSnapshot, AppError> {
    let path = guarded_source(home, &source.agent_id, &source.path)?;
    let before = node_checksum(&path)?;
    let metadata = fs::metadata(&path).map_err(|_| AppError::precondition_failed())?;
    let mut files = Vec::new();
    let content = if metadata.is_dir() {
        collect_file_entries(&path, &path, &mut files)?;
        None
    } else {
        if metadata.len() > MAX_TEXT_FILE_BYTES {
            return Err(AppError::precondition_failed());
        }
        Some(fs::read_to_string(&path).map_err(|_| AppError::precondition_failed())?)
    };
    if before != node_checksum(&path)? {
        return Err(AppError::precondition_failed());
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
        return Err(AppError::precondition_failed());
    }
    Ok(SourceSnapshot {
        agent_id: source.agent_id.clone(),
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

pub(crate) fn validate_source(
    home: &Path,
    agent_id: &str,
    path: &str,
    expected: &str,
) -> Result<(), AppError> {
    let path = guarded_source(home, agent_id, path)?;
    if node_checksum(&path)? != expected {
        return Err(AppError::precondition_failed());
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
    }
    for write in writes {
        let path = guarded_source(home, &write.agent_id, &write.original_path)?;
        replace_file_atomically(&path, write.content.as_bytes())?;
    }
    Ok(())
}
