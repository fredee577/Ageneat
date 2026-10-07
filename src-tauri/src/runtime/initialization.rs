use std::fs;
use std::path::Path;

use chrono::{SecondsFormat, Utc};

use crate::errors::AppError;
use crate::models::initialization::{
    InitializationStage, NativeDiscardPreparedBackupRequest, NativeInitializationStatus,
    NativeSetInitializationStatusRequest,
};

use crate::platform::{current_platform, current_user_home};
use crate::runtime::backup::restore_initialization_backup_at_home;
use crate::runtime::constants::DATA_SCHEMA_VERSION;
use crate::runtime::filesystem::{replace_file_atomically, write_file_if_absent};
use crate::runtime::path_guard::is_safe_backup_id;

/// 初始化 Ageneat 用户数据。该操作只在用户确认整理后调用，且不会覆盖已有内容。
pub(crate) fn initialize_ageneat_data() -> Result<(), AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    initialize_ageneat_data_at_home(&user_home)
}

pub(crate) fn get_initialization_status() -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    get_initialization_status_at_home(&user_home)
}

pub(crate) fn read_resource_policy() -> Result<serde_json::Value, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    read_resource_policy_at_home(&user_home)
}

pub(crate) fn read_resource_policy_at_home(
    user_home: &Path,
) -> Result<serde_json::Value, AppError> {
    let setting_path = user_home.join(".ageneat/setting.json");
    let contents = match fs::read(&setting_path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(serde_json::Value::Null);
        }
        Err(error) => {
            return Err(AppError::operation_failed().with_diagnostic(|| {
                format!(
                    "读取资源维护策略失败: path={}, osError={error}",
                    setting_path.display()
                )
            }));
        }
    };
    let setting = match serde_json::from_slice::<serde_json::Value>(&contents) {
        Ok(setting) => setting,
        Err(_) => return Ok(serde_json::Value::Null),
    };
    Ok(setting
        .get("resourcePolicy")
        .cloned()
        .unwrap_or(serde_json::Value::Null))
}

pub(crate) fn set_initialization_status(
    request: &NativeSetInitializationStatusRequest,
) -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    set_initialization_status_at_home(&user_home, request)
}

pub(crate) fn discard_prepared_backup(
    request: &NativeDiscardPreparedBackupRequest,
) -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    discard_prepared_backup_at_home(&user_home, request)
}

pub(crate) fn recover_interrupted_initialization() -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    recover_interrupted_initialization_at_home(&user_home)
}

pub(crate) fn complete_initialization() -> Result<(), AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    initialize_ageneat_data_at_home(&user_home)?;
    complete_initialization_at_home(&user_home)
}

pub(crate) fn initialize_ageneat_data_at_home(user_home: &Path) -> Result<(), AppError> {
    let ageneat_root = user_home.join(".ageneat");
    let library_root = ageneat_root.join("library");
    let user_instructions = library_root.join("instructions/user");
    let project_instructions = library_root.join("instructions/project");

    for directory in [
        &ageneat_root,
        &library_root,
        &user_instructions,
        &project_instructions,
    ] {
        fs::create_dir_all(directory).map_err(|error| {
            AppError::operation_failed().with_diagnostic(|| {
                format!(
                    "初始化数据目录失败: path={}, osError={error}",
                    directory.display()
                )
            })
        })?;
    }

    let setting_path = ageneat_root.join("setting.json");
    write_file_if_absent(&setting_path, setting_json().as_bytes()).map_err(|error| {
        error.with_diagnostic(|| format!("初始化设置文件失败: path={}", setting_path.display()))
    })?;

    // registry.json 是预设安装完成的提交标记。它已存在时，表示用户后续对预设
    // 的编辑、移动或删除均应被保留，不能在之后的整理流程中重新写入。
    let registry_path = library_root.join("registry.json");
    if registry_path.exists() {
        return Ok(());
    }

    let user_module = preset_instruction_module(
        "ageneat-default-user",
        "user",
        "Ageneat 用户级预设 Instruction 示例",
        "Ageneat 用户级默认指令",
        "- 清晰说明目标、约束与验收标准。\n- 不确定时先说明假设，并提出需要确认的问题。\n",
    );
    let project_module = preset_instruction_module(
        "ageneat-default-project",
        "project",
        "Ageneat 项目级预设 Instruction 示例",
        "Ageneat 项目级默认指令",
        "- 优先遵循项目内 AGENTS.md、README 与既有代码规范。\n- 变更前识别影响范围，完成后执行适当验证。\n",
    );

    let user_module_path = user_instructions.join("ageneat-default-user.md");
    write_file_if_absent(&user_module_path, user_module.as_bytes()).map_err(|error| {
        error.with_diagnostic(|| format!("写入用户预设失败: path={}", user_module_path.display()))
    })?;
    let project_module_path = project_instructions.join("ageneat-default-project.md");
    write_file_if_absent(&project_module_path, project_module.as_bytes()).map_err(|error| {
        error
            .with_diagnostic(|| format!("写入项目预设失败: path={}", project_module_path.display()))
    })?;
    write_file_if_absent(&registry_path, registry_json().as_bytes()).map_err(|error| {
        error.with_diagnostic(|| format!("写入资源注册表失败: path={}", registry_path.display()))
    })?;

    Ok(())
}

pub(crate) fn get_initialization_status_at_home(
    user_home: &Path,
) -> Result<NativeInitializationStatus, AppError> {
    let setting_path = user_home.join(".ageneat/setting.json");
    let contents = match fs::read(&setting_path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(NativeInitializationStatus {
                status: InitializationStage::FindAgent,
                backup_id: None,
                backup_path: None,
            });
        }
        Err(error) => {
            return Err(AppError::operation_failed().with_diagnostic(|| {
                format!(
                    "读取初始化状态失败: path={}, osError={error}",
                    setting_path.display()
                )
            }));
        }
    };
    let initialization = serde_json::from_slice::<serde_json::Value>(&contents)
        .ok()
        .and_then(|setting| setting.get("initialization").cloned());
    let status = initialization
        .as_ref()
        .and_then(|setting| setting.get("status"))
        .and_then(serde_json::Value::as_str)
        .and_then(initialization_stage_from_setting);
    let backup_id = initialization
        .as_ref()
        .and_then(|setting| setting.get("backupId"))
        .and_then(serde_json::Value::as_str)
        .filter(|value| is_safe_backup_id(value))
        .map(str::to_owned);
    // 配置缺失或损坏一律视为未完成，避免错误跳过首次整理。 / Missing or malformed state never skips first-run organization.
    Ok(NativeInitializationStatus {
        status: status.unwrap_or(InitializationStage::FindAgent),
        backup_path: backup_id.as_ref().map(|backup_id| {
            user_home
                .join(".ageneat/backups")
                .join(backup_id)
                .to_string_lossy()
                .into_owned()
        }),
        backup_id,
    })
}

pub(crate) fn complete_initialization_at_home(user_home: &Path) -> Result<(), AppError> {
    set_initialization_status_at_home(
        user_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::Done,
            backup_id: None,
        },
    )?;
    Ok(())
}

pub(crate) fn set_initialization_status_at_home(
    user_home: &Path,
    request: &NativeSetInitializationStatusRequest,
) -> Result<NativeInitializationStatus, AppError> {
    if request
        .backup_id
        .as_deref()
        .is_some_and(|backup_id| !is_safe_backup_id(backup_id))
    {
        return Err(AppError::invalid_request());
    }
    if matches!(
        request.status,
        InitializationStage::ConflictCheck | InitializationStage::Organize
    ) && request.backup_id.is_none()
    {
        return Err(AppError::invalid_request());
    }
    let setting_path = user_home.join(".ageneat/setting.json");
    if let Some(parent) = setting_path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            AppError::operation_failed().with_diagnostic(|| {
                format!(
                    "创建初始化设置目录失败: path={}, osError={error}",
                    parent.display()
                )
            })
        })?;
    }
    let mut setting = match fs::read(&setting_path) {
        Ok(contents) => {
            serde_json::from_slice::<serde_json::Value>(&contents).map_err(|error| {
                AppError::operation_failed().with_diagnostic(|| {
                    format!(
                        "解析初始化设置失败: path={}, jsonError={error}",
                        setting_path.display()
                    )
                })
            })?
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            serde_json::from_str(&setting_json()).map_err(|_| AppError::operation_failed())?
        }
        Err(error) => {
            return Err(AppError::operation_failed().with_diagnostic(|| {
                format!(
                    "读取初始化设置失败: path={}, osError={error}",
                    setting_path.display()
                )
            }))
        }
    };
    let object = setting
        .as_object_mut()
        .ok_or_else(AppError::operation_failed)?;
    let completed_at = matches!(request.status, InitializationStage::Done)
        .then(|| Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
    // 初始化状态在执行前提交，启动时据此决定重置、恢复或直达下一页面。 / Persist before work so startup can reset, restore, or resume the correct page.
    object.insert(
        "initialization".to_owned(),
        serde_json::json!({
            "status": request.status,
            "backupId": request.backup_id,
            "updatedAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
            "completedAt": completed_at,
        }),
    );
    replace_file_atomically(
        &setting_path,
        &serde_json::to_vec_pretty(&setting).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(NativeInitializationStatus {
        status: request.status,
        backup_path: request.backup_id.as_ref().map(|backup_id| {
            user_home
                .join(".ageneat/backups")
                .join(backup_id)
                .to_string_lossy()
                .into_owned()
        }),
        backup_id: request.backup_id.clone(),
    })
}

pub(crate) fn recover_interrupted_initialization_at_home(
    user_home: &Path,
) -> Result<NativeInitializationStatus, AppError> {
    let status = get_initialization_status_at_home(user_home)?;
    cleanup_interrupted_backup_staging(user_home)?;
    match status.status {
        InitializationStage::Done | InitializationStage::NewInstruction => Ok(status),
        InitializationStage::FindAgent | InitializationStage::Scan => {
            set_initialization_status_at_home(
                user_home,
                &NativeSetInitializationStatusRequest {
                    status: InitializationStage::FindAgent,
                    backup_id: None,
                },
            )
        }
        InitializationStage::Backup | InitializationStage::ConflictCheck => {
            if let Some(backup_id) = status.backup_id {
                remove_initialization_backup(user_home, &backup_id)?;
            }
            set_initialization_status_at_home(
                user_home,
                &NativeSetInitializationStatusRequest {
                    status: InitializationStage::FindAgent,
                    backup_id: None,
                },
            )
        }
        InitializationStage::Organize => {
            let backup_id = status.backup_id.ok_or_else(AppError::restore_failed)?;
            restore_initialization_backup_at_home(user_home, &backup_id)?;
            clear_initialization_generated_data(user_home)?;
            remove_initialization_backup(user_home, &backup_id)?;
            set_initialization_status_at_home(
                user_home,
                &NativeSetInitializationStatusRequest {
                    status: InitializationStage::FindAgent,
                    backup_id: None,
                },
            )
        }
    }
}

pub(crate) fn discard_prepared_backup_at_home(
    user_home: &Path,
    request: &NativeDiscardPreparedBackupRequest,
) -> Result<NativeInitializationStatus, AppError> {
    if !is_safe_backup_id(&request.backup_id) {
        return Err(AppError::invalid_request());
    }
    let status = get_initialization_status_at_home(user_home)?;
    if !matches!(
        status.status,
        InitializationStage::Backup | InitializationStage::ConflictCheck
    ) || status.backup_id.as_deref() != Some(request.backup_id.as_str())
    {
        return Err(AppError::precondition_failed());
    }
    remove_initialization_backup(user_home, &request.backup_id)?;
    set_initialization_status_at_home(
        user_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::Scan,
            backup_id: None,
        },
    )
}

pub(crate) fn initialization_stage_from_setting(value: &str) -> Option<InitializationStage> {
    match value {
        "findAgent" | "uncompleted" => Some(InitializationStage::FindAgent),
        "scan" => Some(InitializationStage::Scan),
        "backup" => Some(InitializationStage::Backup),
        "conflictCheck" => Some(InitializationStage::ConflictCheck),
        "organize" => Some(InitializationStage::Organize),
        "newInstruction" => Some(InitializationStage::NewInstruction),
        "done" | "completed" => Some(InitializationStage::Done),
        _ => None,
    }
}

pub(crate) fn cleanup_interrupted_backup_staging(user_home: &Path) -> Result<(), AppError> {
    let backups_root = user_home.join(".ageneat/backups");
    if !backups_root.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(&backups_root).map_err(|_| AppError::operation_failed())? {
        let entry = entry.map_err(|_| AppError::operation_failed())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') && name.contains(".tmp-") {
            fs::remove_dir_all(entry.path()).map_err(|_| AppError::operation_failed())?;
        }
    }
    Ok(())
}

pub(crate) fn remove_initialization_backup(
    user_home: &Path,
    backup_id: &str,
) -> Result<(), AppError> {
    let path = user_home.join(".ageneat/backups").join(backup_id);
    if path.exists() {
        fs::remove_dir_all(&path).map_err(|_| AppError::operation_failed())?;
    }
    Ok(())
}

// 仅清理初始化产物；手工凭据由 Library 独立管理。 / Clear initialization outputs only; Library owns manual credentials.
pub(crate) fn clear_initialization_generated_data(user_home: &Path) -> Result<(), AppError> {
    let ageneat_root = user_home.join(".ageneat");
    let library_root = ageneat_root.join("library");
    if library_root.exists() {
        fs::remove_dir_all(&library_root).map_err(|_| AppError::operation_failed())?;
    }
    Ok(())
}

pub(crate) fn setting_json() -> String {
    format!(
        "{{\n  \"schemaVersion\": \"{DATA_SCHEMA_VERSION}\",\n  \"locale\": \"en-US\",\n  \"theme\": \"light\",\n  \"resourcePolicy\": {{\n    \"schemaVersion\": 1,\n    \"rules\": []\n  }},\n  \"projectListFilters\": {{\n    \"schemaVersion\": 1,\n    \"states\": {{}}\n  }},\n  \"window\": {{\n    \"schemaVersion\": 1,\n    \"height\": null,\n    \"width\": null\n  }},\n  \"initialization\": {{\n    \"status\": \"findAgent\",\n    \"backupId\": null,\n    \"completedAt\": null\n  }}\n}}\n"
    )
}

pub(crate) fn registry_json() -> String {
    let updated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
    format!(
        r#"{{
  "schemaVersion": "{DATA_SCHEMA_VERSION}",
  "updatedAt": "{updated_at}",
  "entries": {{
    "instruction/ageneat-default-user": {{
      "type": "instruction",
      "path": "instructions/user/ageneat-default-user.md",
      "status": "active"
    }},
    "instruction/ageneat-default-project": {{
      "type": "instruction",
      "path": "instructions/project/ageneat-default-project.md",
      "status": "active"
    }}
  }}
}}
"#,
    )
}

pub(crate) fn preset_instruction_module(
    module_name: &str,
    scope: &str,
    description: &str,
    title: &str,
    instruction_body: &str,
) -> String {
    let body = format!("# {title}\n\n{instruction_body}");
    format!(
        "---\nschemaVersion: \"{DATA_SCHEMA_VERSION}\"\nresourceId: instruction/{module_name}\ntype: instruction\nscope: {scope}\ndescription: {description}\nauthorOrigin: preset\ncontentStats:\n  bodySizeBytes: {}\ntags: [ageneat, preset]\n---\n\n{body}",
        body.as_bytes().len(),
    )
}
