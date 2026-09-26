use crate::errors::AppError;

#[tauri::command]
pub async fn read_project_history(
    request: crate::runtime::project_history::HistoryRequest,
) -> Result<crate::runtime::project_history::HistorySnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::project_history::read_at_home(
            &crate::platform::current_user_home()?,
            &request,
        )
    })
    .await
    .map_err(|_| AppError::scan_failed())?
}
use crate::models::scan_result::{
    AgentDiscoveryRequest, AgentDiscoveryResult, AgentInstallation, NativeScanRequest,
    NativeScanResult, NativeSharedSkillScanResult,
};
use crate::platform::PlatformCommandResolver;
use crate::runtime::scanner::{scan_shared_skills as scan_shared_skills_at_home, scan_user_files};

#[tauri::command]
pub fn discover_agents(request: AgentDiscoveryRequest) -> Result<AgentDiscoveryResult, AppError> {
    let resolver = PlatformCommandResolver::from_current_environment()?;
    let agents = request
        .agents
        .into_iter()
        .map(|target| {
            let executable_path = resolver
                .find_executable(&target.command_names)?
                .map(|path| path.to_string_lossy().into_owned());

            Ok(AgentInstallation {
                agent_id: target.agent_id,
                installed: executable_path.is_some(),
                executable_path,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;

    Ok(AgentDiscoveryResult {
        agents,
        platform: resolver.platform(),
    })
}

#[tauri::command]
pub async fn scan_user_resources(request: NativeScanRequest) -> Result<NativeScanResult, AppError> {
    let relative_paths = request.relative_paths;
    let exact_file_paths = request.exact_file_paths;
    tauri::async_runtime::spawn_blocking(move || {
        scan_user_files(&request.agent_id, &relative_paths, &exact_file_paths)
    })
    .await
    .map_err(|_| AppError::scan_failed())?
}

#[tauri::command]
pub async fn scan_shared_skills(
    request: NativeScanRequest,
) -> Result<NativeSharedSkillScanResult, AppError> {
    if request.relative_paths != [".agents/skills"] || !request.exact_file_paths.is_empty() {
        return Err(AppError::invalid_request());
    }
    tauri::async_runtime::spawn_blocking(scan_shared_skills_at_home)
        .await
        .map_err(|_| AppError::scan_failed())?
}

#[tauri::command]
pub async fn read_source_snapshots(
    request: Vec<crate::models::source_snapshot::SourceReference>,
) -> Result<Vec<crate::models::source_snapshot::SourceSnapshot>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::runtime::source_snapshot::read_source_snapshots(&request)
    })
    .await
    .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_library() -> Result<crate::models::library::LibraryCatalog, AppError> {
    tauri::async_runtime::spawn_blocking(crate::runtime::library::read_library)
        .await
        .map_err(|_| AppError::operation_failed())?
}
