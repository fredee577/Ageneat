use crate::{
    errors::AppError,
    models::project::*,
    runtime::{project, with_write_lock},
};

#[tauri::command]
pub async fn read_agent_lock(agent_id: String) -> Result<Option<AgentLock>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::read_agent_lock(&home, &agent_id))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn ensure_agent_lock(agent_id: String) -> Result<AgentLock, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::ensure_agent_lock(&home, &agent_id))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_agent_configuration(
    request: AgentConfigurationInput,
) -> Result<ProjectSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::user_snapshot(&home, &request))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn apply_agent_configuration(
    request: ProjectPlan,
) -> Result<ProjectWriteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::apply_in(&home, &request, project::WriteScope::User))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn pending_agent_configuration(
    agent_id: String,
) -> Result<Option<PendingProject>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::pending_agent(&home, &agent_id))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn resume_agent_configuration(agent_id: String) -> Result<ProjectWriteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        let root = std::fs::canonicalize(&home).map_err(|_| AppError::operation_failed())?;
        with_write_lock(|| {
            project::resume_in(
                &home,
                &root.to_string_lossy(),
                &agent_id,
                project::WriteScope::User,
            )
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_initial_agent_lock(request: AgentConfigurationInput) -> Result<ProjectSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::initial_agent_lock_snapshot(&home, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn create_initial_agent_lock(request: InitialAgentLockRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        with_write_lock(|| project::create_initial_agent_lock(&home, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn inspect_agent_resources(agent_id: String) -> Result<ProjectResourceInspection, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::inspect_agent_resources(&home, &agent_id)
    }).await.map_err(|_| AppError::operation_failed())?
}
