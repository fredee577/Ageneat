use tauri_plugin_opener::{open_path, reveal_item_in_dir};

use crate::errors::AppError;
use crate::models::local_file_action::LocalFileReference;
use crate::runtime::local_file::resolve_local_file;

#[tauri::command]
pub fn reveal_local_file(reference: LocalFileReference) -> Result<(), AppError> {
    let path = resolve_local_file(&reference)?;
    reveal_item_in_dir(path).map_err(|_| AppError::operation_failed())
}

#[tauri::command]
pub fn open_local_file(reference: LocalFileReference) -> Result<(), AppError> {
    let path = resolve_local_file(&reference)?;
    open_path(path, None::<&str>).map_err(|_| AppError::operation_failed())
}
