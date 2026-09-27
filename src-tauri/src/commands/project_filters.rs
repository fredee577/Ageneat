use crate::{
    errors::AppError, models::project_filters::ProjectListFilterSettings, runtime::project_filters,
};

#[tauri::command]
pub async fn read_project_list_filters() -> Result<ProjectListFilterSettings, AppError> {
    tauri::async_runtime::spawn_blocking(project_filters::read)
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn save_project_list_filters(
    settings: ProjectListFilterSettings,
) -> Result<ProjectListFilterSettings, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| project_filters::save(&settings))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
