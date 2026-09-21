use crate::{
    errors::AppError,
    models::{library::LibraryResource, preset::SavePresetRequest},
};

#[tauri::command]
pub async fn save_preset(request: SavePresetRequest) -> Result<LibraryResource, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::preset::save_preset(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}
