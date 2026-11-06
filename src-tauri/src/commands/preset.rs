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

#[tauri::command]
pub async fn remove_library_entry(resource_id: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| {
        let home = crate::platform::current_user_home()?;
        if resource_id.starts_with("preset/") { crate::runtime::preset::remove_preset_at_home(&home, &resource_id) }
        else if let Some(id) = resource_id.strip_prefix("apiKey/") { crate::runtime::api_key_registry::remove_api_key_at_home(&home, id) }
        else { Err(AppError::invalid_request()) }
    })).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn update_preset_details(request: crate::models::preset::UpdatePresetDetailsRequest) -> Result<LibraryResource, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| {
        crate::runtime::preset::update_details_at_home(&crate::platform::current_user_home()?, &request)
    })).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn remove_readonly_preset_references(resource_id: String, expected_checksum: String) -> Result<LibraryResource, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| {
        crate::runtime::preset::remove_readonly_references(&crate::platform::current_user_home()?, &resource_id, &expected_checksum)
    })).await.map_err(|_| AppError::operation_failed())?
}
