use crate::{errors::AppError, models::library_only::LibraryOnlyRequest};

#[tauri::command]
pub async fn import_library_only(request: LibraryOnlyRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            crate::runtime::library_only::import_at_home(
                &crate::platform::current_user_home()?,
                &request,
            )
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
