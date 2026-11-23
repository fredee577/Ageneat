use crate::{errors::AppError, models::project::*, runtime::{project::shared_skills, with_write_lock}};

#[tauri::command]
pub async fn read_shared_skills() -> Result<shared_skills::SharedSkillsOverview, AppError> {
    tauri::async_runtime::spawn_blocking(|| { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::read(&home)) }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn prepare_shared_skills(request: ProjectInput) -> Result<ProjectSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::prepare(&home, &request)) }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn apply_shared_skills(request: ProjectPlan, links: Vec<shared_skills::LinkedRemoval>) -> Result<ProjectWriteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::apply_confirmed(&home, &request, &links)) }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn initialize_shared_skills() -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(|| { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::initialize(&home)) }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn pending_shared_skills() -> Result<Option<PendingProject>, AppError> {
    tauri::async_runtime::spawn_blocking(|| { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::pending(&home)) }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn resume_shared_skills(automatic: Option<bool>) -> Result<ProjectWriteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || { let home = crate::platform::current_user_home()?; with_write_lock(|| if automatic.unwrap_or(false) { shared_skills::resume_checked(&home, true) } else { shared_skills::resume(&home) }) }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn discover_shared_skills() -> Result<shared_skills::Discovery, AppError> {
    tauri::async_runtime::spawn_blocking(|| { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::discover(&home)) }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn inspect_shared_skill_links(request: ProjectPlan) -> Result<Vec<shared_skills::LinkedRemoval>, AppError> {
    tauri::async_runtime::spawn_blocking(move || { let home = crate::platform::current_user_home()?; with_write_lock(|| shared_skills::inspect_links(&home, &request)) }).await.map_err(|_| AppError::operation_failed())?
}
