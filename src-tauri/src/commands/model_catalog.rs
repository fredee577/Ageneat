use crate::errors::AppError;
use tauri::Manager;

#[tauri::command]
pub async fn read_model_catalog(app: tauri::AppHandle) -> Result<String, AppError> {
    let root = app.path().app_data_dir().map_err(|_| AppError::operation_failed())?.join("model-catalog");
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::model_catalog::load(&root).map_err(|_| AppError::operation_failed())
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn fetch_native_model_catalog(agent_id: String, service_id: String) -> Result<crate::runtime::native_model_catalog::CatalogResult, AppError> {
    crate::runtime::native_model_catalog::fetch(agent_id, service_id).await
}
