use crate::{errors::AppError, models::project::*};

#[tauri::command]
pub async fn read_project_lock(
    path: String,
    agent_id: String,
) -> Result<Option<ProjectLock>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::project::read_lock(&path, &agent_id)
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn is_project_managed(path: String, agent_id: String) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::project::is_managed(&path, &agent_id)
    })
    .await
    .map_err(|_| AppError::scan_failed())?
}

#[tauri::command]
pub async fn project_git_info_exclude_available(path: String) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::git_info_exclude_available(&home, &path)
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_project(request: ProjectInput) -> Result<ProjectSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::snapshot(&home, &request))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn apply_project(request: ProjectPlan) -> Result<ProjectWriteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::apply(&home, &request))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn pending_project(path: String) -> Result<Option<PendingProject>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::pending(&home, &path))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn resume_project(path: String) -> Result<ProjectWriteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::resume(&home, &path))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn inspect_project_clear(request: ProjectClearRequest) -> Result<ProjectClearCheck, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::inspect_clear(&home, &request))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn clear_project(request: ProjectClearRequest, mode: ProjectClearMode) -> Result<ProjectClearResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::clear(&home, &request, mode))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn launch_initial_session(path: String, agent_id: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::launch_initial_session(&home, &path, &agent_id)
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn launch_new_project_session(request: ProjectNewSessionRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::launch_new_session(&home, &request)
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn inspect_configuration(path: String, agent_id: String, scope: String) -> Result<Vec<ProjectFile>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        let scope = match scope.as_str() {
            "project" => crate::runtime::project::WriteScope::Project,
            "user" => crate::runtime::project::WriteScope::User,
            _ => return Err(AppError::invalid_request()),
        };
        crate::runtime::with_write_lock(|| crate::runtime::project::inspect_configuration(&home, &path, &agent_id, scope))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn validate_project_folder(path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::validate_project_folder(&home, &path)
    }).await.map_err(|_| AppError::operation_failed())?
}
