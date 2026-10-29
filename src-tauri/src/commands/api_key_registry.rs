use crate::errors::AppError;
use crate::models::api_key_registry::{ApiKeyCreated, CreateManualApiKeyRequest};

#[tauri::command]
pub async fn create_manual_api_key(
    request: CreateManualApiKeyRequest,
) -> Result<ApiKeyCreated, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            crate::runtime::api_key_registry::create_manual_api_key(&request).map(ApiKeyCreated::from)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn list_api_keys() -> Result<Vec<crate::runtime::api_key_registry::ApiKeySummary>, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        crate::runtime::with_write_lock(crate::runtime::api_key_registry::list_api_keys)
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn fetch_api_models(request: crate::runtime::api_provider::FetchApiModelsRequest) -> Result<Vec<crate::runtime::api_provider::ApiModel>, AppError> {
    crate::runtime::api_provider::fetch_models(request).await
}

#[tauri::command]
pub async fn api_key_exists(value: String) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::api_key_registry::api_key_exists(&value)))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_api_key_value(record_id: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::api_key_registry::read_api_key_value(&record_id)))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn update_api_key_note(record_id: String, note: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::api_key_registry::update_api_key_note(&record_id, &note)))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn update_api_key_name(record_id: String, name: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::api_key_registry::update_api_key_name(&record_id, &name)))
        .await.map_err(|_| AppError::operation_failed())?
}
