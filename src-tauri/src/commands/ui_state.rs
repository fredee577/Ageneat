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

#[tauri::command]
pub async fn read_library_ui_state() -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        crate::runtime::with_write_lock(|| {
            ui_state::read_library_at_home(&crate::platform::current_user_home()?)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn set_library_pin(
    resource_id: String,
    pinned: bool,
) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            ui_state::set_library_pin_at_home(
                &crate::platform::current_user_home()?,
                &resource_id,
                pinned,
            )
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_library_archive() -> Result<crate::runtime::library_archive::ArchiveState, AppError> {
    tauri::async_runtime::spawn_blocking(|| crate::runtime::library_archive::read(&crate::platform::current_user_home()?))
        .await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn set_library_archive(resource_id: String, archived: bool) -> Result<crate::runtime::library_archive::ArchiveState, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| {
        crate::runtime::library_archive::set(&crate::platform::current_user_home()?, &resource_id, archived)
    })).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn set_library_archive_confirmation(skip: bool) -> Result<crate::models::ui_state::LibraryUiState, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| {
        ui_state::set_archive_confirmation(&crate::platform::current_user_home()?, skip)
    })).await.map_err(|_| AppError::operation_failed())?
}
