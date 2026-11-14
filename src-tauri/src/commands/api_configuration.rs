use crate::{
    errors::AppError,
    runtime::api_configuration::{self, Preview, Request, ResultInfo, Target},
};

#[tauri::command]
pub async fn prepare_api_configuration(request: Request) -> Result<Preview, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            api_configuration::prepare(&crate::platform::current_user_home()?, &request)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn apply_api_configuration(preview: Preview) -> Result<ResultInfo, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            api_configuration::apply(&crate::platform::current_user_home()?, &preview)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn recover_api_configuration(target: Target) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            api_configuration::recover(&crate::platform::current_user_home()?, &target)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
