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
use crate::models::scan_result::{AgentDiscoveryRequest, AgentDiscoveryResult, NativeScanRequest, NativeScanResult, NativeSharedSkillScanResult};
use crate::runtime::scanner::{scan_shared_skills as scan_shared_skills_at_home, scan_user_files};

#[tauri::command]
pub async fn discover_agents(request: AgentDiscoveryRequest) -> Result<AgentDiscoveryResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::agent_discovery::discover(request))
        .await.map_err(|_| AppError::scan_failed())?
}

#[tauri::command]
pub async fn save_agent_installations(settings: std::collections::BTreeMap<String, crate::models::scan_result::SavedAgentInstallation>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::agent_discovery::save(&crate::platform::current_user_home()?, settings)))
        .await.map_err(|_| AppError::operation_failed())?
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

#[tauri::command]
pub async fn read_agent_installations() -> Result<std::collections::BTreeMap<String, crate::models::scan_result::SavedAgentInstallation>, AppError> {
    tauri::async_runtime::spawn_blocking(|| crate::runtime::agent_discovery::read_installations(&crate::platform::current_user_home()?))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_library_tree(resource_id: String, path: String) -> Result<crate::runtime::library_tree::LibraryTree, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::library_tree::read_library_tree(&crate::platform::current_user_home()?, &resource_id, &path))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn save_library_tags(request: crate::runtime::library_tags::SaveLibraryTagsRequest) -> Result<Vec<String>, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_tags::save(&crate::platform::current_user_home()?, &request)))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_resource_usage() -> Result<crate::runtime::resource_usage::ResourceUsageSnapshot, AppError> {
    tauri::async_runtime::spawn_blocking(|| crate::runtime::with_write_lock(|| Ok(crate::runtime::resource_usage::read_at_home(&crate::platform::current_user_home()?))))
        .await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_library_instruction(resource_id: String, path: String) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_instruction::read(&crate::platform::current_user_home()?, &resource_id, &path))).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn save_library_instruction(request: crate::runtime::library_instruction::SaveInstructionRequest) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_instruction::save(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_library_mcp(resource_id: String, path: String) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_mcp::read(&crate::platform::current_user_home()?, &resource_id, &path))).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn save_library_mcp(request: crate::runtime::library_instruction::SaveInstructionRequest) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_mcp::save(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_plugin_source(resource_id: String, path: String) -> Result<crate::runtime::library_tree::PluginSource, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::library_tree::plugin_source(&crate::platform::current_user_home()?, &resource_id, &path)).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn read_native_plugin_tree(agent_id: String, path: String) -> Result<crate::runtime::library_tree::PluginFiles, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::library_tree::native_plugin_tree(&crate::platform::current_user_home()?, &agent_id, &path)).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_instruction_overview(request: crate::runtime::instruction_overview::InstructionOverviewRequest) -> Result<Vec<crate::runtime::instruction_overview::InstructionOverviewFile>, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::instruction_overview::read(&crate::platform::current_user_home()?, &request)).await.map_err(|_|AppError::operation_failed())?
}

#[tauri::command]
pub async fn delete_library_instruction(request: crate::runtime::library_instruction::DeleteInstructionRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_instruction::delete(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_delete_library_instruction(resource_id: String, path: String) -> Result<crate::runtime::library_instruction::InstructionDeletePreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_instruction::prepare_delete(&crate::platform::current_user_home()?, &resource_id, &path))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn copy_library_skill(request: crate::runtime::library_skill_copy::SkillCopyRequest) -> Result<crate::runtime::library_skill_copy::SkillCopyResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_copy::copy(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn copy_library_mcp(request: crate::runtime::library_skill_copy::SkillCopyRequest) -> Result<crate::runtime::library_skill_copy::SkillCopyResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_mcp::copy(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_native_instruction(request: crate::runtime::instruction_overview::InstructionTarget) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::instruction_overview::read_document(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn save_native_instruction(request: crate::runtime::instruction_overview::InstructionSave) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::instruction_overview::save_document(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn create_library_instruction(request: crate::runtime::library_instruction::CreateInstructionRequest) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_instruction::create(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_delete_library_skill(resource_id: String) -> Result<crate::runtime::library_skill_delete::DeletePreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_delete::prepare(&crate::platform::current_user_home()?, &resource_id))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_delete_library_mcp(resource_id: String) -> Result<crate::runtime::library_skill_delete::DeletePreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_delete::prepare(&crate::platform::current_user_home()?, &resource_id))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_delete_library_plugin(resource_id: String) -> Result<crate::runtime::library_skill_delete::DeletePreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_delete::prepare(&crate::platform::current_user_home()?, &resource_id))).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn delete_library_skill(request: crate::runtime::library_skill_delete::DeleteRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_delete::delete(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn delete_library_mcp(request: crate::runtime::library_skill_delete::DeleteRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_delete::delete(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn delete_library_plugin(request: crate::runtime::library_skill_delete::DeleteRequest) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_skill_delete::delete(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn save_library_note(request: crate::runtime::library_note::SaveLibraryNoteRequest) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_note::save(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn inspect_mcp_import(body: String) -> Result<crate::runtime::library_mcp_import::Inspection, AppError> {
    crate::runtime::library_mcp_import::inspect(&body)
}
#[tauri::command]
pub async fn create_library_mcp(request: crate::runtime::library_instruction::CreateInstructionRequest) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_mcp_import::create(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn save_library_mcp_tools(request: crate::runtime::library_mcp::SaveToolsRequest) -> Result<crate::runtime::library_instruction::InstructionDocument, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::library_mcp::save_tools(&crate::platform::current_user_home()?, request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_auto_import_ignored_resources() -> Result<Vec<String>, crate::errors::AppError> {
    tauri::async_runtime::spawn_blocking(|| crate::runtime::auto_import_ignore::read(&crate::platform::current_user_home()?)).await.map_err(|_| crate::errors::AppError::operation_failed())?
}

#[tauri::command]
pub async fn rename_native_instruction(request: crate::runtime::instruction_overview::InstructionRename) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::instruction_overview::rename_document(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_plugin_inventory(request: crate::runtime::library_tree::PluginInventoryRequest) -> Result<crate::runtime::library_tree::PluginInventory, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::library_tree::plugin_inventory(&crate::platform::current_user_home()?, &request)).await.map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn read_native_mcp(request: crate::runtime::native_mcp::McpTarget) -> Result<crate::models::project::ProjectFile, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::native_mcp::read(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}
#[tauri::command]
pub async fn save_native_mcp(request: crate::runtime::native_mcp::McpWrite) -> Result<crate::models::project::ProjectFile, AppError> {
    tauri::async_runtime::spawn_blocking(move || crate::runtime::with_write_lock(|| crate::runtime::native_mcp::save(&crate::platform::current_user_home()?, &request))).await.map_err(|_| AppError::operation_failed())?
}
