use crate::{
    errors::AppError,
    runtime::preferences::{self, Preferences},
};
#[tauri::command]
pub async fn read_preferences(system_locale: Option<String>) -> Result<Preferences, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(
            || preferences::read_initial(&crate::platform::current_user_home()?, system_locale.as_deref()),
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
