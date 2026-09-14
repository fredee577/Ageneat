use crate::errors::AppError;
use crate::models::backup::{
    NativeBackupRequest, NativeBackupResult, NativeRestoreBackupRequest, NativeRestoreBackupResult,
};
use crate::models::initialization::{
    NativeInitializationStatus, NativeSetInitializationStatusRequest,
};
use crate::models::instruction_organize::{
    NativeInstructionOrganizeRequest, NativeInstructionOrganizeResult,
    NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult,
};
use crate::models::new_instruction::{
    NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult,
    NativePrepareNewInstructionRequest, NativePrepareNewInstructionResult,
};
use crate::models::resource_organize::{
    NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult,
    NativeResourceOrganizeRequest, NativeResourceOrganizeResult,
};
use crate::models::skill_organize::{
    NativeOrganizeSkillsRequest, NativeOrganizeSkillsResult, NativePrepareSkillOrganizeRequest,
    NativePrepareSkillOrganizeResult,
};
use crate::platform::{
    apply_new_instruction as apply_platform_new_instruction,
    complete_initialization as complete_platform_initialization,
    create_user_backup as create_platform_backup,
    get_initialization_status as get_platform_initialization_status,
    initialize_ageneat_data as initialize_platform_data,
    organize_instructions as organize_platform_instructions,
    organize_resources as organize_platform_resources, organize_skills as organize_platform_skills,
    prepare_instructions as prepare_platform_instructions,
    prepare_new_instruction as prepare_platform_new_instruction,
    prepare_resources as prepare_platform_resources, prepare_skills as prepare_platform_skills,
    recover_interrupted_initialization as recover_platform_initialization,
    restore_backup as restore_platform_backup,
    set_initialization_status as set_platform_initialization_status,
};

#[tauri::command]
pub async fn initialize_ageneat_data() -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(initialize_platform_data)
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn get_initialization_status() -> Result<NativeInitializationStatus, AppError> {
    tauri::async_runtime::spawn_blocking(get_platform_initialization_status)
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn set_initialization_status(
    request: NativeSetInitializationStatusRequest,
) -> Result<NativeInitializationStatus, AppError> {
    tauri::async_runtime::spawn_blocking(move || set_platform_initialization_status(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn recover_interrupted_initialization() -> Result<NativeInitializationStatus, AppError> {
    tauri::async_runtime::spawn_blocking(recover_platform_initialization)
        .await
        .map_err(|_| AppError::restore_failed())?
}

#[tauri::command]
pub async fn complete_initialization() -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(complete_platform_initialization)
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn create_user_backup(
    request: NativeBackupRequest,
) -> Result<NativeBackupResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || create_platform_backup(&request))
        .await
        .map_err(|_| AppError::backup_failed())?
}

#[tauri::command]
pub async fn restore_backup(
    request: NativeRestoreBackupRequest,
) -> Result<NativeRestoreBackupResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || restore_platform_backup(&request))
        .await
        .map_err(|_| AppError::restore_failed())?
}

#[tauri::command]
pub async fn organize_instructions(
    request: NativeInstructionOrganizeRequest,
) -> Result<NativeInstructionOrganizeResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || organize_platform_instructions(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_instructions(
    request: NativePrepareInstructionOrganizeRequest,
) -> Result<NativePrepareInstructionOrganizeResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || prepare_platform_instructions(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_skills(
    request: NativePrepareSkillOrganizeRequest,
) -> Result<NativePrepareSkillOrganizeResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || prepare_platform_skills(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn organize_skills(
    request: NativeOrganizeSkillsRequest,
) -> Result<NativeOrganizeSkillsResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || organize_platform_skills(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_resources(
    request: NativePrepareResourceOrganizeRequest,
) -> Result<NativePrepareResourceOrganizeResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || prepare_platform_resources(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn organize_resources(
    request: NativeResourceOrganizeRequest,
) -> Result<NativeResourceOrganizeResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || organize_platform_resources(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn prepare_new_instruction(
    request: NativePrepareNewInstructionRequest,
) -> Result<NativePrepareNewInstructionResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || prepare_platform_new_instruction(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}

#[tauri::command]
pub async fn apply_new_instruction(
    request: NativeApplyNewInstructionRequest,
) -> Result<NativeApplyNewInstructionResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || apply_platform_new_instruction(&request))
        .await
        .map_err(|_| AppError::operation_failed())?
}
