use tauri_plugin_opener::{open_path, reveal_item_in_dir};

use crate::errors::AppError;
use crate::models::local_file_action::LocalFileReference;
use crate::runtime::local_file::{is_dangling_symlink_node, resolve_local_file};

#[tauri::command]
pub fn reveal_local_file(reference: LocalFileReference) -> Result<(), AppError> {
    let path = resolve_local_file(&reference)?;
    if is_dangling_symlink_node(&path) {
        // 定位插件会再次解析软链接；目标缺失时改为打开父目录。 / The reveal plugin resolves links again, so open the parent when a target is missing.
        let parent = path.parent().ok_or_else(AppError::invalid_request)?;
        return open_path(parent, None::<&str>).map_err(|_| AppError::operation_failed());
    }
    reveal_item_in_dir(path).map_err(|_| AppError::operation_failed())
}

#[tauri::command]
pub fn open_local_file(reference: LocalFileReference) -> Result<(), AppError> {
    let path = resolve_local_file(&reference)?;
    open_path(path, None::<&str>).map_err(|_| AppError::operation_failed())
}
