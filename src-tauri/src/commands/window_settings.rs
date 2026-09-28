use crate::{errors::AppError, models::window_settings::WindowSettings, runtime::window_settings};

#[tauri::command]
pub async fn read_window_settings() -> Result<WindowSettings, AppError> {
    tauri::async_runtime::spawn_blocking(window_settings::read)
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn save_window_settings(settings: WindowSettings) -> Result<WindowSettings, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| window_settings::save(&settings)))
        .await
        .map_err(|_| AppError::operation_failed())?
}
