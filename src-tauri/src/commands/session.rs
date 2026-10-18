use crate::{errors::AppError, runtime::session::*};

#[tauri::command]
pub async fn read_session(reference: SessionReference) -> Result<SessionSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        read_at_home(&crate::platform::current_user_home()?, &reference)
    })
    .await
    .map_err(|_| AppError::scan_failed())?
}
#[tauri::command]
pub async fn delete_session(request: DeleteSession) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            delete_at_home(&crate::platform::current_user_home()?, &request)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn launch_session(request: LaunchSession) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_launch(&crate::platform::current_user_home()?, &request)?;
        crate::platform::terminal::launch(&request.terminal_id, &request.command)
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn open_session_link(request: OpenSessionLink) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_session_link(&crate::platform::current_user_home()?, &request)?;
        tauri_plugin_opener::open_url(&request.url, None::<&str>).map_err(|_| AppError::operation_failed())
    }).await.map_err(|_| AppError::operation_failed())?
}
