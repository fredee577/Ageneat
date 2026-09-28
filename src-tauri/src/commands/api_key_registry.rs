use crate::errors::AppError;
use crate::models::api_key_registry::{ApiKeyRegistryEntry, CreateManualApiKeyRequest};

#[tauri::command]
pub async fn create_manual_api_key(
    request: CreateManualApiKeyRequest,
) -> Result<ApiKeyRegistryEntry, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            crate::runtime::api_key_registry::create_manual_api_key(&request)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
