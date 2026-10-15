use crate::{
    errors::AppError,
    runtime::preferences::{self, Preferences},
};
#[tauri::command]
pub async fn read_preferences() -> Result<Preferences, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        crate::runtime::with_write_lock(
            || preferences::read(&crate::platform::current_user_home()?),
        )
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn save_preferences(preferences: Preferences) -> Result<Preferences, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            preferences::save(&crate::platform::current_user_home()?, &preferences)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
