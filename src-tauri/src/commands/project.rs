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
pub async fn clear_project(request: ProjectClearRequest, mode: ProjectClearMode, plan: Option<crate::models::project::ProjectClearPlan>) -> Result<ProjectClearResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::clear_with_plan(&home, &request, mode, plan.as_ref()))
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn clear_all_project_ageneat() -> Result<ProjectAgeneatCleanupResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| {
            crate::runtime::project::clear_all_project_ageneat(&home)
        })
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
pub async fn inspect_configuration(path: String, agent_id: String, scope: String, include_skills: Option<bool>) -> Result<Vec<ProjectFile>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        let scope = match scope.as_str() {
            "project" => crate::runtime::project::WriteScope::Project,
            "user" => crate::runtime::project::WriteScope::User,
            _ => return Err(AppError::invalid_request()),
        };
        crate::runtime::with_write_lock(|| crate::runtime::project::inspect_configuration_filtered(&home, &path, &agent_id, scope, include_skills.unwrap_or(true)))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn validate_project_folder(path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::validate_project_folder(&home, &path)
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn write_project_plugin(
    request: crate::runtime::project_plugin::ProjectPluginWrite,
) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| {
            crate::runtime::project_plugin::write(&crate::platform::current_user_home()?, &request)
        })
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_user_plugin_configuration(agent_id: String) -> Result<crate::runtime::project_plugin::UserPluginConfiguration, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::project_plugin::read_user(&crate::platform::current_user_home()?, &agent_id)
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn write_user_plugin(request: crate::runtime::project_plugin::ProjectPluginWrite) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| crate::runtime::project_plugin::write_user(&crate::platform::current_user_home()?, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn add_missing_user_plugins(request: crate::runtime::project_plugin::AddMissingUserPlugins) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| crate::runtime::project_plugin::add_missing_user(&crate::platform::current_user_home()?, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn read_user_plugin_prompt_dismissed(agent_id: String) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::ui_state::read_plugin_prompt_dismissed(&crate::platform::current_user_home()?, &agent_id)).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn dismiss_user_plugin_prompt(agent_id: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| crate::runtime::ui_state::dismiss_plugin_prompt(&crate::platform::current_user_home()?, &agent_id))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn inspect_project_resources(path: String, agent_id: String) -> Result<ProjectResourceInspection, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::inspect_existing(&home, &path, &agent_id))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn scan_project_imports(request: crate::runtime::project::auto_import::AutoImportRequest) -> Result<crate::runtime::project::auto_import::AutoImportScan, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::project::auto_import::scan(&crate::platform::current_user_home()?, &request)).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn import_project_resource(path: String, agent_id: String, candidate: crate::runtime::project::auto_import::AutoImportCandidate) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::project::auto_import::import_resource(&crate::platform::current_user_home()?, &path, &agent_id, &candidate))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_resource_preview(request: crate::runtime::project::preview::PreviewRequest) -> Result<crate::runtime::project::preview::PreviewDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::project::preview::read(&crate::platform::current_user_home()?, &request)).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn write_agent_settings(request: crate::runtime::agent_settings::AgentSettingsWrite) -> Result<ProjectFile, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| crate::runtime::agent_settings::write(&crate::platform::current_user_home()?, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_agent_settings(agent_id: String) -> Result<ProjectFile, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::with_write_lock(|| crate::runtime::agent_settings::read(&crate::platform::current_user_home()?, &agent_id))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn auto_manage_project(request: crate::runtime::project::auto_manage::Request) -> Result<usize, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::auto_manage::apply(&home, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn auto_manage_user(request: crate::runtime::project::auto_manage::Request) -> Result<usize, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::auto_manage::apply_user(&home, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn inspect_auto_manage_resources(path: String, agent_id: String, user_scope: bool) -> Result<ProjectResourceInspection, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::auto_manage::inspect(&home, &path, &agent_id, user_scope))
    }).await.map_err(|_| AppError::operation_failed())?
}


#[tauri::command]
pub async fn discover_configuration_resources(request: crate::runtime::project::auto_import::AutoImportRequest, user_scope: bool, lock_only: bool) -> Result<crate::runtime::project::auto_import::AutoImportScan, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::resource_discovery::discover(&home, &request, user_scope, lock_only)
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn auto_relink_skills(request: crate::runtime::project::auto_relink::Request) -> Result<Vec<crate::runtime::project::auto_relink::Changed>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| crate::runtime::project::auto_relink::apply(&home, &request))
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_skill_display_metrics(request: crate::runtime::project::auto_import::AutoImportRequest, user_scope: bool, paths: Vec<String>) -> Result<std::collections::BTreeMap<String, crate::runtime::project::resource_discovery::SkillDisplayMetrics>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::platform::current_user_home()?;
        crate::runtime::project::resource_discovery::display_metrics(&home, &request, user_scope, &paths)
    }).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn remove_configuration_references(path: String, agent_id: String, scope: String, resource_ids: Vec<String>, expected_updated_at: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        use crate::runtime::project::{reference_cleanup, WriteScope};
        let scope = match scope.as_str() { "project" => WriteScope::Project, "user" => WriteScope::User, _ => return Err(AppError::invalid_request()) };
        let home = crate::platform::current_user_home()?;
        crate::runtime::with_write_lock(|| reference_cleanup::remove_references(&home, &path, &agent_id, scope, &resource_ids, &expected_updated_at))
    }).await.map_err(|_| AppError::operation_failed())?
}
