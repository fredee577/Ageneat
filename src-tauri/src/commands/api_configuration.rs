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

#[tauri::command]
pub async fn read_agent_api_settings(agent_id: String, project_path: Option<String>) -> Result<api_configuration::agent_settings::Settings, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(||
        api_configuration::agent_settings::load_scoped(&crate::platform::current_user_home()?, &settings_target(agent_id, project_path))
    )).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn change_agent_api_settings(agent_id: String, revision: String, action: api_configuration::agent_settings::Action, confirmation: Option<String>, project_path: Option<String>) -> Result<api_configuration::agent_settings::Settings, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(||
        api_configuration::agent_settings::change_scoped(&crate::platform::current_user_home()?, &settings_target(agent_id, project_path), &revision, action, confirmation.as_deref())
    )).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_agent_api_settings(agent_id: String, revision: String, action: api_configuration::agent_settings::Action, project_path: Option<String>) -> Result<api_configuration::agent_settings::Preview, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(||
        api_configuration::agent_settings::prepare_scoped(&crate::platform::current_user_home()?, &settings_target(agent_id, project_path), &revision, action)
    )).await.map_err(|_| AppError::operation_failed())?
}

fn settings_target(agent_id: String, project_path: Option<String>) -> Target {
    Target { agent_id, scope: if project_path.is_some() { "project" } else { "user" }.into(), project_path }
}
