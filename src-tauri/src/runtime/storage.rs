use std::fs;
use std::path::Path;

use crate::errors::{AppError, FilesystemOperation};

pub(crate) fn read_registry(registry_path: &Path) -> Result<serde_json::Value, AppError> {
    let registry: serde_json::Value = serde_json::from_slice(
        &fs::read(registry_path).map_err(|_| AppError::precondition_failed())?,
    )
    .map_err(|_| AppError::precondition_failed())?;
    if registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .is_none()
    {
        return Err(AppError::precondition_failed());
    }
    Ok(registry)
}

pub(crate) fn read_registry_or_empty(registry_path: &Path) -> Result<serde_json::Value, AppError> {
    if !registry_path.exists() {
        return Ok(serde_json::json!({ "entries": {} }));
    }
    read_registry(registry_path)
}

pub(crate) fn read_json_object(path: &Path) -> Result<serde_json::Value, AppError> {
    let value: serde_json::Value = serde_json::from_slice(&fs::read(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::precondition_failed()
        } else {
            AppError::filesystem(FilesystemOperation::Read, path, &error)
        }
    })?)
    .map_err(|_| AppError::precondition_failed())?;
    value
        .is_object()
        .then_some(value)
        .ok_or_else(AppError::precondition_failed)
}

pub(crate) fn library_resource_path(
    registry: &serde_json::Value,
    resource_id: &str,
) -> Option<String> {
    registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .and_then(|entries| entries.get(resource_id))
        .and_then(|entry| entry.get("path"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
}
