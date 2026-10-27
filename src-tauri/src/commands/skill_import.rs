use crate::{errors::AppError, runtime::skill_import::{self, Candidate, ImportRequest}};
#[tauri::command]
pub async fn begin_skill_import() -> Result<String, AppError> { tauri::async_runtime::spawn_blocking(|| crate::runtime::with_write_lock(|| skill_import::begin(&crate::platform::current_user_home()?))).await.map_err(|_| AppError::operation_failed())? }
#[tauri::command]
pub async fn prepare_skill_import(session: String, paths: Vec<String>) -> Result<Vec<Candidate>, AppError> { tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| skill_import::prepare(&crate::platform::current_user_home()?, &session, &paths))).await.map_err(|_| AppError::operation_failed())? }
#[tauri::command]
pub async fn commit_skill_import(request: ImportRequest) -> Result<String, AppError> { tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| skill_import::commit(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())? }
#[tauri::command]
pub async fn clear_skill_import(session: String) -> Result<(), AppError> { tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| { skill_import::clear(&crate::platform::current_user_home()?, &session) })).await.map_err(|_| AppError::operation_failed())? }

#[tauri::command]
pub fn cancel_skill_import(session: String) -> Result<(), AppError> { skill_import::cancel(&session) }

#[tauri::command]
pub async fn discard_skill_import_candidates(session: String, candidates: Vec<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| skill_import::discard(&crate::platform::current_user_home()?, &session, &candidates))).await.map_err(|_| AppError::operation_failed())?
}
