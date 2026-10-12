use std::fs;
use std::path::Path;

use crate::errors::{AppError, FilesystemOperation};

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
