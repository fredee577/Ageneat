use crate::{errors::AppError, models::ui_state::ProjectUiState, runtime::ui_state};

#[tauri::command]
pub async fn read_project_ui_state() -> Result<ProjectUiState, AppError> {
    tauri::async_runtime::spawn_blocking(ui_state::read_project)
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn save_project_ui_state(state: ProjectUiState) -> Result<ProjectUiState, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| ui_state::save_project(&state))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
