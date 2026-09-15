use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::ffi::OsString;
use std::fs;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use chrono::{SecondsFormat, Utc};
use sha2::{Digest, Sha256};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::backup::{
    AgentBackupResult, BackupEntryType, BackupManifest, BackupManifestEntry, BackupModule,
    BackupPlannedOperation, LinkTargetScope, NativeBackupRequest, NativeBackupResult,
    NativeRestoreBackupRequest, NativeRestoreBackupResult,
};
use crate::models::initialization::{
    InitializationStage, NativeInitializationStatus, NativeSetInitializationStatusRequest,
};
use crate::models::instruction_organize::{
    InstructionOrganizeSource, InstructionSourceType, NativeInstructionOrganizeRequest,
    NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeRequest,
    NativePrepareInstructionOrganizeResult, OrganizedInstructionModule,
    PreparedInstructionCandidate,
};
use crate::models::local_file_action::{LocalFileBoundary, LocalFileReference};
use crate::models::new_instruction::{
    NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult,
    NativeApplyNewInstructionTarget, NativePrepareNewInstructionRequest,
    NativePrepareNewInstructionResult, NewInstructionFileState, NewInstructionTarget,
    PreparedNewInstructionTarget,
};
use crate::models::resource_organize::{
    NativeApiKeyOrganizeCandidate, NativeMcpOrganizeCandidate, NativePluginOrganizeCandidate,
    NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult,
    NativeResourceConflict, NativeResourceOrganizeRequest, NativeResourceOrganizeResult,
    OrganizedApiKey, OrganizedMcp, OrganizedPlugin, PreparedApiKeyCandidate, PreparedMcpCandidate,
    PreparedPluginCandidate, ResourceConflictDecision, ResourceConflictResolution,
};
use crate::models::scan_result::{
    NativeScanResult, NativeScannedFile, NativeSharedSkillScanResult, SupportedPlatform,
};
use crate::models::skill_organize::{
    NativeOrganizeSkillsRequest, NativeOrganizeSkillsResult, NativePrepareSkillOrganizeRequest,
    NativePrepareSkillOrganizeResult, NativeSkillConflict, OrganizedSkill, PreparedSkillCandidate,
    SkillConflictResolution, SkillSourceMode,
};

const MAX_TEXT_FILE_BYTES: u64 = 1024 * 1024;
const MAX_SCAN_DEPTH: usize = 32;
const MAX_SCANNED_FILE_COUNT: usize = 5_000;
const DATA_SCHEMA_VERSION: &str = "1.0";
static INITIALIZATION_TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub struct PlatformCommandResolver {
    path_entries: Vec<PathBuf>,
    platform: SupportedPlatform,
    windows_extensions: Vec<OsString>,
}

impl PlatformCommandResolver {
    pub fn from_current_environment() -> Result<Self, AppError> {
        let platform = current_platform()?;
        let path_entries = env::var_os("PATH")
            .map(|value| env::split_paths(&value).collect())
            .ok_or_else(AppError::scan_failed)?;
        let windows_extensions = match platform {
            SupportedPlatform::Windows => windows_path_extensions(env::var_os("PATHEXT")),
            SupportedPlatform::Macos => Vec::new(),
        };

        Ok(Self {
            path_entries,
            platform,
            windows_extensions,
        })
    }

    pub fn platform(&self) -> SupportedPlatform {
        self.platform.clone()
    }

    pub fn find_executable(&self, command_names: &[String]) -> Result<Option<PathBuf>, AppError> {
        if command_names.is_empty() || command_names.iter().any(|name| !is_command_name_safe(name))
        {
            return Err(AppError::invalid_request());
        }

        for command_name in command_names {
            for candidate_name in self.candidate_names(command_name) {
                if let Some(path) = self
                    .path_entries
                    .iter()
                    .map(|directory| directory.join(&candidate_name))
                    .find(|candidate| is_executable_file(&self.platform, candidate))
                {
                    return Ok(Some(path));
                }
            }
        }

        Ok(None)
    }

    fn candidate_names(&self, command_name: &str) -> Vec<OsString> {
        match self.platform {
            SupportedPlatform::Macos => vec![OsString::from(command_name)],
            SupportedPlatform::Windows => self
                .windows_extensions
                .iter()
                .map(|extension| {
                    let mut candidate = OsString::from(command_name);
                    candidate.push(extension);
                    candidate
                })
                .collect(),
        }
    }

    #[cfg(test)]
    fn for_test(
        platform: SupportedPlatform,
        path_entries: Vec<PathBuf>,
        windows_extensions: Vec<OsString>,
    ) -> Self {
        Self {
            path_entries,
            platform,
            windows_extensions,
        }
    }
}

fn current_platform() -> Result<SupportedPlatform, AppError> {
    if cfg!(target_os = "macos") {
        Ok(SupportedPlatform::Macos)
    } else if cfg!(target_os = "windows") {
        Ok(SupportedPlatform::Windows)
    } else {
        Err(AppError::unsupported())
    }
}

fn windows_path_extensions(raw_extensions: Option<OsString>) -> Vec<OsString> {
    let extensions = raw_extensions
        .unwrap_or_else(|| OsString::from(".COM;.EXE;.BAT;.CMD"))
        .to_string_lossy()
        .split(';')
        .filter(|extension| !extension.is_empty())
        .map(OsString::from)
        .collect::<Vec<_>>();

    if extensions.is_empty() {
        vec![
            OsString::from(".COM"),
            OsString::from(".EXE"),
            OsString::from(".BAT"),
            OsString::from(".CMD"),
        ]
    } else {
        extensions
    }
}

fn is_command_name_safe(command_name: &str) -> bool {
    !command_name.is_empty() && !command_name.contains(['/', '\\']) && !command_name.contains("..")
}

fn is_safe_relative_path(path: &str) -> bool {
    !path.is_empty()
        && Path::new(path)
            .components()
            .all(|component| matches!(component, std::path::Component::Normal(_)))
}

fn is_allowed_user_scan_path(path: &str) -> bool {
    path == ".claude.json" || path == ".claude" || path.starts_with(".claude/")
}

fn is_allowed_backup_path(agent_id: &str, path: &str) -> bool {
    match agent_id {
        "claudeCli" => is_allowed_user_scan_path(path),
        "agentsSharedSkills" => path.starts_with(".agents/skills/"),
        _ => false,
    }
}

fn is_executable_file(platform: &SupportedPlatform, path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }

    match platform {
        SupportedPlatform::Windows => true,
        SupportedPlatform::Macos => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;

                path.metadata()
                    .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
                    .unwrap_or(false)
            }
            #[cfg(not(unix))]
            {
                false
            }
        }
    }
}

pub fn scan_user_files(
    relative_paths: &[String],
    exact_file_paths: &[String],
) -> Result<NativeScanResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    scan_files_at_home(&user_home, relative_paths, exact_file_paths)
}

/// 共享 Skill 仅有独立扫描能力，不进入 Agent 原生配置的写入边界。 / Shared Skills are scan-only and stay outside Agent configuration write boundaries.
pub fn scan_shared_skills() -> Result<NativeSharedSkillScanResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    scan_shared_skills_at_home(&user_home)
}

/// 初始化 Ageneat 用户数据。该操作只在用户确认整理后调用，且不会覆盖已有内容。
pub fn initialize_ageneat_data() -> Result<(), AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    initialize_ageneat_data_at_home(&user_home)
}

pub fn get_initialization_status() -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    get_initialization_status_at_home(&user_home)
}

pub fn set_initialization_status(
    request: &NativeSetInitializationStatusRequest,
) -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    set_initialization_status_at_home(&user_home, request)
}

pub fn recover_interrupted_initialization() -> Result<NativeInitializationStatus, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    recover_interrupted_initialization_at_home(&user_home)
}

pub fn complete_initialization() -> Result<(), AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    initialize_ageneat_data_at_home(&user_home)?;
    complete_initialization_at_home(&user_home)
}

pub fn prepare_new_instruction(
    request: &NativePrepareNewInstructionRequest,
) -> Result<NativePrepareNewInstructionResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_new_instruction_at_home(&user_home, request)
}

fn prepare_new_instruction_at_home(
    user_home: &Path,
    request: &NativePrepareNewInstructionRequest,
) -> Result<NativePrepareNewInstructionResult, AppError> {
    let mut seen = BTreeSet::new();
    let mut targets = Vec::new();
    for target in &request.targets {
        validate_new_instruction_target(target)?;
        if !seen.insert(target.original_path.as_str()) {
            return Err(AppError::invalid_request());
        }
        let path = user_home.join(&target.original_path);
        let contents = if path.exists() {
            fs::read(&path).map_err(|_| {
                AppError::operation_failed()
                    .with_diagnostic(|| format!("读取新提示词目标失败: path={}", path.display()))
            })?
        } else {
            Vec::new()
        };
        let state = if !path.exists() {
            NewInstructionFileState::Missing
        } else if contents.is_empty() {
            NewInstructionFileState::Empty
        } else {
            NewInstructionFileState::Present
        };
        targets.push(PreparedNewInstructionTarget {
            agent_id: target.agent_id.clone(),
            current_bytes: contents.len() as u64,
            current_checksum: path.exists().then(|| sha256(&contents)),
            current_estimated_tokens: estimate_text_tokens(&contents),
            file_name: target.file_name.clone(),
            original_path: target.original_path.clone(),
            state,
        });
    }
    Ok(NativePrepareNewInstructionResult { targets })
}

pub fn apply_new_instruction(
    request: &NativeApplyNewInstructionRequest,
) -> Result<NativeApplyNewInstructionResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    apply_new_instruction_at_home(&user_home, request)
}

fn apply_new_instruction_at_home(
    user_home: &Path,
    request: &NativeApplyNewInstructionRequest,
) -> Result<NativeApplyNewInstructionResult, AppError> {
    if request.content.trim().is_empty() || request.targets.is_empty() {
        return Err(AppError::invalid_request());
    }
    let mut seen = BTreeSet::new();
    for target in &request.targets {
        validate_new_instruction_apply_target(target)?;
        if !seen.insert(target.original_path.as_str()) {
            return Err(AppError::invalid_request());
        }
        let path = user_home.join(&target.original_path);
        let current_checksum = if path.exists() {
            Some(sha256(&fs::read(&path).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Read, &path, &error)
            })?))
        } else {
            None
        };
        // 确认框打开后若原文件被外部修改，拒绝覆盖以避免丢失更新。 / Refuse overwrite when a source changed after confirmation opened.
        if current_checksum != target.expected_checksum {
            return Err(AppError::precondition_failed()
                .with_diagnostic(|| format!("新提示词目标已变化: path={}", path.display())));
        }
    }
    let mut written_paths = Vec::new();
    for target in &request.targets {
        let path = user_home.join(&target.original_path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, parent, &error)
            })?;
        }
        replace_file_atomically(&path, request.content.as_bytes())?;
        written_paths.push(target.original_path.clone());
    }
    Ok(NativeApplyNewInstructionResult { written_paths })
}

fn validate_new_instruction_target(target: &NewInstructionTarget) -> Result<(), AppError> {
    if target.agent_id != "claudeCli"
        || target.file_name != "CLAUDE.md"
        || target.original_path != ".claude/CLAUDE.md"
    {
        return Err(AppError::invalid_request());
    }
    Ok(())
}

fn validate_new_instruction_apply_target(
    target: &NativeApplyNewInstructionTarget,
) -> Result<(), AppError> {
    validate_new_instruction_target(&NewInstructionTarget {
        agent_id: target.agent_id.clone(),
        file_name: target.file_name.clone(),
        original_path: target.original_path.clone(),
    })
}

fn estimate_text_tokens(contents: &[u8]) -> u64 {
    ((contents.len() as u64) + 3) / 4
}

fn initialize_ageneat_data_at_home(user_home: &Path) -> Result<(), AppError> {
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

fn get_initialization_status_at_home(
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

fn complete_initialization_at_home(user_home: &Path) -> Result<(), AppError> {
    set_initialization_status_at_home(
        user_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::Done,
            backup_id: None,
        },
    )?;
    Ok(())
}

fn set_initialization_status_at_home(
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

fn recover_interrupted_initialization_at_home(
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

fn initialization_stage_from_setting(value: &str) -> Option<InitializationStage> {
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

fn cleanup_interrupted_backup_staging(user_home: &Path) -> Result<(), AppError> {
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

fn remove_initialization_backup(user_home: &Path, backup_id: &str) -> Result<(), AppError> {
    let path = user_home.join(".ageneat/backups").join(backup_id);
    if path.exists() {
        fs::remove_dir_all(&path).map_err(|_| AppError::operation_failed())?;
    }
    Ok(())
}

fn clear_initialization_generated_data(user_home: &Path) -> Result<(), AppError> {
    let ageneat_root = user_home.join(".ageneat");
    let library_root = ageneat_root.join("library");
    if library_root.exists() {
        fs::remove_dir_all(&library_root).map_err(|_| AppError::operation_failed())?;
    }
    let api_registry = ageneat_root.join("secrets/api-registry.json");
    if api_registry.exists() {
        fs::remove_file(&api_registry).map_err(|_| AppError::operation_failed())?;
    }
    Ok(())
}

fn setting_json() -> String {
    format!(
        "{{\n  \"schemaVersion\": \"{DATA_SCHEMA_VERSION}\",\n  \"locale\": \"en-US\",\n  \"theme\": \"light\",\n  \"initialization\": {{\n    \"status\": \"findAgent\",\n    \"backupId\": null,\n    \"completedAt\": null\n  }}\n}}\n"
    )
}

fn registry_json() -> String {
    let updated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
    format!(
        r#"{{
  "schemaVersion": "{DATA_SCHEMA_VERSION}",
  "updatedAt": "{updated_at}",
  "entries": {{
    "instruction/ageneat-default-user": {{
      "type": "instruction",
      "path": "instructions/user/ageneat-default-user.md",
      "description": "Ageneat 用户级预设 Instruction 示例",
      "status": "active",
      "summary": {{ "scope": "user" }}
    }},
    "instruction/ageneat-default-project": {{
      "type": "instruction",
      "path": "instructions/project/ageneat-default-project.md",
      "description": "Ageneat 项目级预设 Instruction 示例",
      "status": "active",
      "summary": {{ "scope": "project" }}
    }}
  }}
}}
"#,
    )
}

fn preset_instruction_module(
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

/// 通过同目录临时文件和硬链接提交新文件；目标已存在时保留原文件不作修改。
fn write_file_if_absent(path: &Path, contents: &[u8]) -> Result<(), AppError> {
    if path.exists() {
        return Ok(());
    }

    let parent = path.parent().ok_or_else(AppError::operation_failed)?;
    let sequence = INITIALIZATION_TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary_path = parent.join(format!(
        ".ageneat-initializing-{}-{sequence}.tmp",
        std::process::id()
    ));
    let write_result = (|| -> Result<bool, AppError> {
        let mut temporary_file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary_path)
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        temporary_file
            .write_all(contents)
            .and_then(|_| temporary_file.sync_all())
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        match fs::hard_link(&temporary_path, path) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
            Err(error) => Err(AppError::filesystem(
                FilesystemOperation::Move,
                path,
                &error,
            )),
        }
    })();
    let cleanup_result = fs::remove_file(&temporary_path);

    match write_result {
        Ok(_) => cleanup_result.map_err(|error| {
            AppError::filesystem(FilesystemOperation::Remove, &temporary_path, &error)
        }),
        Err(error) => Err(error),
    }
}

/// 将已备份的 Claude 用户级 Instruction 写入 Library，并在全部 Module 与注册表
/// 成功落盘后删除原生主文件与规则文件。引用文件只迁移，不改写原路径。
pub fn organize_instructions(
    request: &NativeInstructionOrganizeRequest,
) -> Result<NativeInstructionOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    organize_instructions_at_home(&user_home, request)
}

#[derive(Clone)]
struct PreparedInstruction {
    body: String,
    module_file_name: String,
    original_path: String,
    resource_id: String,
    source_checksum: String,
    source_type: InstructionSourceType,
}

/// 整理前只读取并规范化原生 Instruction；迁移不提供版本冲突决策。 / Before backup, only read and normalize native Instructions; migration has no version-conflict decisions.
pub fn prepare_instructions(
    request: &NativePrepareInstructionOrganizeRequest,
) -> Result<NativePrepareInstructionOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_instructions_at_home(&user_home, request)
}

fn prepare_instructions_at_home(
    user_home: &Path,
    request: &NativePrepareInstructionOrganizeRequest,
) -> Result<NativePrepareInstructionOrganizeResult, AppError> {
    if request.agent_id != "claudeCli" {
        return Err(AppError::invalid_request());
    }
    validate_instruction_sources(&request.sources)?;
    let mut prepared = request
        .sources
        .iter()
        .map(|source| {
            read_current_instruction(user_home, &source.original_path)
                .map(|body| prepare_instruction_module(source, body))
        })
        .collect::<Result<Vec<_>, _>>()?;
    disambiguate_instruction_module_names(&mut prepared)?;

    Ok(NativePrepareInstructionOrganizeResult {
        candidates: prepared.iter().map(instruction_candidate).collect(),
    })
}

fn organize_instructions_at_home(
    user_home: &Path,
    request: &NativeInstructionOrganizeRequest,
) -> Result<NativeInstructionOrganizeResult, AppError> {
    if request.agent_id != "claudeCli" || !is_safe_backup_id(&request.backup_id) {
        return Err(AppError::invalid_request());
    }
    if request.sources.is_empty() && request.candidates.is_empty() {
        return Ok(NativeInstructionOrganizeResult {
            modules: Vec::new(),
        });
    }
    validate_instruction_sources(&request.sources)?;

    let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
    let manifest = read_backup_manifest(&backup_root, &request.backup_id)?;
    if !manifest
        .agent_ids
        .iter()
        .any(|agent_id| agent_id == "claudeCli")
    {
        return Err(AppError::precondition_failed());
    }

    let mut prepared = Vec::new();
    for source in &request.sources {
        let body = match source.source_type {
            InstructionSourceType::Main | InstructionSourceType::Rule => {
                read_backed_up_instruction(user_home, &backup_root, &manifest, source)?
            }
            InstructionSourceType::Included => {
                match read_current_instruction(user_home, &source.original_path) {
                    Ok(body) => body,
                    // 引用文件从未进入清理范围；在备份后变得不可读取时，直接跳过即可。
                    Err(_) => continue,
                }
            }
        };
        prepared.push(prepare_instruction_module(source, body));
    }
    disambiguate_instruction_module_names(&mut prepared)?;
    if !instruction_candidates_match(&prepared, &request.candidates) {
        return Err(AppError::precondition_failed());
    }

    let library_root = user_home.join(".ageneat/library");
    let registry_path = library_root.join("registry.json");
    let migrated_directory = library_root.join("instructions/user/migrated");
    let mut registry = read_registry(&registry_path)?;
    fs::create_dir_all(&migrated_directory).map_err(|error| {
        AppError::filesystem(FilesystemOperation::Write, &migrated_directory, &error)
    })?;
    let mut modules_to_write = Vec::<PreparedInstruction>::new();
    let mut organized = Vec::new();
    let mut removed_source_paths = BTreeSet::new();
    for module in &prepared {
        if instruction_module_exists(&registry, &migrated_directory, module) {
            // 已有 migrate module 保留首次版本；本次选中的原生文件只在备份后移除。 / Keep the first migrated module; remove this selected native file only after backup.
            removed_source_paths.insert(module.original_path.clone());
        } else {
            modules_to_write.push(module.clone());
        }
        organized.push(module.clone());
    }

    for module in &modules_to_write {
        let module_path = migrated_directory.join(&module.module_file_name);
        write_file_if_absent(&module_path, instruction_module_contents(module).as_bytes())?;
    }
    if !modules_to_write.is_empty() {
        update_instruction_registry(
            &mut registry,
            &modules_to_write.iter().cloned().collect::<Vec<_>>(),
        )?;
        replace_file_atomically(
            &registry_path,
            &serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?,
        )?;
    }

    for source in &request.sources {
        let is_organized = organized
            .iter()
            .any(|module| module.original_path == source.original_path);
        let is_removed = removed_source_paths.contains(&source.original_path);
        if !is_organized && !is_removed {
            continue;
        }
        if is_removed
            || matches!(
                source.source_type,
                InstructionSourceType::Main | InstructionSourceType::Rule
            )
        {
            // 写入 Library 期间用户可能改动了原文件；再次校验后才允许删除。
            read_backed_up_instruction(user_home, &backup_root, &manifest, source)?;
            remove_instruction_file(&user_home.join(&source.original_path))?;
        }
    }

    Ok(NativeInstructionOrganizeResult {
        modules: organized
            .into_iter()
            .map(|module| OrganizedInstructionModule {
                source_action: if removed_source_paths.contains(&module.original_path)
                    || matches!(
                        module.source_type,
                        InstructionSourceType::Main | InstructionSourceType::Rule
                    ) {
                    "remove".to_owned()
                } else {
                    "copy".to_owned()
                },
                module_file_name: module.module_file_name,
                original_path: module.original_path,
                resource_id: module.resource_id,
                source_type: module.source_type,
            })
            .collect(),
    })
}

fn is_safe_backup_id(backup_id: &str) -> bool {
    !backup_id.is_empty()
        && backup_id
            .bytes()
            .all(|character| character.is_ascii_alphanumeric() || character == b'-')
}

fn is_valid_instruction_source(source: &InstructionOrganizeSource) -> bool {
    if !is_safe_relative_path(&source.original_path)
        || !source.original_path.starts_with(".claude/")
    {
        return false;
    }

    match source.source_type {
        InstructionSourceType::Main => source.original_path == ".claude/CLAUDE.md",
        InstructionSourceType::Rule => {
            source.original_path.starts_with(".claude/rules/")
                && source.original_path.ends_with(".md")
        }
        InstructionSourceType::Included => {
            source.original_path != ".claude/CLAUDE.md"
                && !source.original_path.starts_with(".claude/rules/")
        }
    }
}

fn validate_instruction_sources(sources: &[InstructionOrganizeSource]) -> Result<(), AppError> {
    let mut source_paths = BTreeSet::new();
    if sources.iter().any(|source| {
        !is_valid_instruction_source(source) || !source_paths.insert(source.original_path.as_str())
    }) {
        return Err(AppError::invalid_request());
    }
    Ok(())
}

fn instruction_candidate(module: &PreparedInstruction) -> PreparedInstructionCandidate {
    PreparedInstructionCandidate {
        checksum: module.source_checksum.clone(),
        module_file_name: module.module_file_name.clone(),
        original_path: module.original_path.clone(),
        resource_id: module.resource_id.clone(),
        source_type: module.source_type,
    }
}

fn instruction_candidates_match(
    prepared: &[PreparedInstruction],
    candidates: &[PreparedInstructionCandidate],
) -> bool {
    prepared.len() == candidates.len()
        && prepared.iter().zip(candidates).all(|(module, candidate)| {
            module.original_path == candidate.original_path
                && module.source_type == candidate.source_type
                && module.source_checksum == candidate.checksum
                && module.module_file_name == candidate.module_file_name
                && module.resource_id == candidate.resource_id
        })
}

fn read_backup_manifest(backup_root: &Path, backup_id: &str) -> Result<BackupManifest, AppError> {
    let manifest: BackupManifest = serde_json::from_slice(
        &fs::read(backup_root.join("manifest.json"))
            .map_err(|_| AppError::precondition_failed())?,
    )
    .map_err(|_| AppError::precondition_failed())?;
    if manifest.backup_id != backup_id {
        return Err(AppError::precondition_failed());
    }
    Ok(manifest)
}

fn read_backed_up_instruction(
    user_home: &Path,
    backup_root: &Path,
    manifest: &BackupManifest,
    source: &InstructionOrganizeSource,
) -> Result<String, AppError> {
    let manifest_entry = manifest
        .entries
        .iter()
        .find(|entry| {
            entry.agent_id == "claudeCli"
                && entry.original_path == source.original_path
                && entry.entry_type == BackupEntryType::File
                && entry.planned_operation == BackupPlannedOperation::Remove
        })
        .ok_or_else(AppError::precondition_failed)?;
    let backup_path = backup_root.join("claude-cli").join(&source.original_path);
    let backup_checksum = node_checksum(&backup_path)?;
    let current_path = user_home.join(&source.original_path);
    let current_checksum = node_checksum(&current_path)?;
    if backup_checksum != manifest_entry.checksum || current_checksum != manifest_entry.checksum {
        return Err(AppError::precondition_failed());
    }
    read_instruction_text(&backup_path)
}

fn read_current_instruction(user_home: &Path, original_path: &str) -> Result<String, AppError> {
    read_instruction_text(&user_home.join(original_path))
}

fn read_instruction_text(path: &Path) -> Result<String, AppError> {
    let metadata = fs::symlink_metadata(path).map_err(|_| AppError::precondition_failed())?;
    if !metadata.file_type().is_file() || metadata.len() > MAX_TEXT_FILE_BYTES {
        return Err(AppError::precondition_failed());
    }
    let contents = fs::read(path).map_err(|_| AppError::precondition_failed())?;
    if contents.contains(&0) {
        return Err(AppError::precondition_failed());
    }
    String::from_utf8(contents).map_err(|_| AppError::precondition_failed())
}

fn prepare_instruction_module(
    source: &InstructionOrganizeSource,
    body: String,
) -> PreparedInstruction {
    // Library 名称保留来源、类型与原文件名，便于用户直接识别模块。 / Library names retain source, type, and original filename for direct recognition.
    let module_name = instruction_module_file_name(source, false);

    PreparedInstruction {
        source_checksum: sha256(body.as_bytes()),
        body,
        resource_id: instruction_resource_id(&module_name),
        module_file_name: module_name,
        original_path: source.original_path.clone(),
        source_type: source.source_type,
    }
}

fn disambiguate_instruction_module_names(
    modules: &mut [PreparedInstruction],
) -> Result<(), AppError> {
    let mut name_counts = BTreeMap::<String, usize>::new();
    for module in modules.iter() {
        *name_counts
            .entry(module.module_file_name.clone())
            .or_default() += 1;
    }
    for module in modules.iter_mut() {
        if name_counts[&module.module_file_name] < 2 {
            continue;
        }
        let source = InstructionOrganizeSource {
            original_path: module.original_path.clone(),
            source_type: module.source_type,
        };
        let module_file_name = instruction_module_file_name(&source, true);
        module.resource_id = instruction_resource_id(&module_file_name);
        module.module_file_name = module_file_name;
    }
    let mut names = BTreeSet::new();
    if modules
        .iter()
        .any(|module| !names.insert(module.module_file_name.as_str()))
    {
        return Err(AppError::invalid_request());
    }
    Ok(())
}

fn instruction_module_file_name(
    source: &InstructionOrganizeSource,
    include_parent: bool,
) -> String {
    let source_name = match source.source_type {
        InstructionSourceType::Main => "main",
        InstructionSourceType::Rule => "rule",
        InstructionSourceType::Included => "included",
    };
    let original_file_name = Path::new(&source.original_path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("instruction.md");
    let parent = include_parent
        .then(|| instruction_parent_qualifier(source))
        .filter(|parent| !parent.is_empty());
    match parent {
        Some(parent) => format!("claude-cli-{source_name}-{parent}-{original_file_name}"),
        None => format!("claude-cli-{source_name}-{original_file_name}"),
    }
}

fn instruction_parent_qualifier(source: &InstructionOrganizeSource) -> String {
    let relative_path = match source.source_type {
        InstructionSourceType::Rule => source.original_path.strip_prefix(".claude/rules/"),
        InstructionSourceType::Main | InstructionSourceType::Included => {
            source.original_path.strip_prefix(".claude/")
        }
    }
    .unwrap_or(&source.original_path);
    Path::new(relative_path)
        .parent()
        .into_iter()
        .flat_map(Path::components)
        .filter_map(|component| component.as_os_str().to_str())
        .filter(|component| !component.is_empty() && *component != ".")
        .collect::<Vec<_>>()
        .join("-")
}

fn instruction_resource_id(module_file_name: &str) -> String {
    format!(
        "instruction/{}",
        module_file_name
            .strip_suffix(".md")
            .unwrap_or(module_file_name)
    )
}

fn instruction_module_contents(module: &PreparedInstruction) -> String {
    let original_path =
        serde_json::to_string(&module.original_path).unwrap_or_else(|_| "\"\"".to_owned());
    format!(
        "---\nschemaVersion: \"{DATA_SCHEMA_VERSION}\"\nresourceId: {}\ntype: instruction\nscope: user\ndescription: \"从 Claude Code 迁移的用户级 Instruction\"\nauthorOrigin: nativeMigrated\nimportOrigin:\n  agentId: claudeCli\n  originalPath: {original_path}\nsourceChecksum: {}\ncontentStats:\n  bodySizeBytes: {}\ntags: [claude-cli, migrated]\n---\n\n{}",
        module.resource_id,
        module.source_checksum,
        module.body.as_bytes().len(),
        module.body,
    )
}

fn read_registry(registry_path: &Path) -> Result<serde_json::Value, AppError> {
    let registry: serde_json::Value = serde_json::from_slice(
        &fs::read(registry_path).map_err(|_| AppError::precondition_failed())?,
    )
    .map_err(|_| AppError::precondition_failed())?;
    if registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .is_none()
    {
        return Err(AppError::precondition_failed());
    }
    Ok(registry)
}

fn read_registry_or_empty(registry_path: &Path) -> Result<serde_json::Value, AppError> {
    if !registry_path.exists() {
        return Ok(serde_json::json!({ "entries": {} }));
    }
    read_registry(registry_path)
}

fn instruction_module_exists(
    registry: &serde_json::Value,
    migrated_directory: &Path,
    module: &PreparedInstruction,
) -> bool {
    let entries = registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .map(|entries| entries.contains_key(&module.resource_id))
        .unwrap_or(false);
    let module_path = migrated_directory.join(&module.module_file_name);
    entries || module_path.exists()
}

fn update_instruction_registry(
    registry: &mut serde_json::Value,
    modules: &[PreparedInstruction],
) -> Result<(), AppError> {
    let entries = registry
        .get_mut("entries")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(AppError::precondition_failed)?;
    for module in modules {
        entries.insert(
            module.resource_id.clone(),
            serde_json::json!({
                "type": "instruction",
                "path": format!("instructions/user/migrated/{}", module.module_file_name),
                "description": "从 Claude Code 迁移的用户级 Instruction",
                "status": "active",
                "sourceChecksum": module.source_checksum,
                "summary": { "scope": "user" },
            }),
        );
    }
    registry["updatedAt"] =
        serde_json::Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
    Ok(())
}

fn replace_file_atomically(path: &Path, contents: &[u8]) -> Result<(), AppError> {
    let parent = path.parent().ok_or_else(AppError::operation_failed)?;
    let sequence = INITIALIZATION_TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary_path = parent.join(format!(
        ".ageneat-replacing-{}-{sequence}.tmp",
        std::process::id()
    ));
    let write_result = (|| {
        let mut temporary_file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary_path)
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        temporary_file
            .write_all(contents)
            .and_then(|_| temporary_file.sync_all())
            .map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &temporary_path, &error)
            })?;
        fs::rename(&temporary_path, path)
            .map_err(|error| AppError::filesystem(FilesystemOperation::Move, path, &error))
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temporary_path);
    }
    write_result
}

fn remove_instruction_file(path: &Path) -> Result<(), AppError> {
    fs::remove_file(path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Remove, path, &error))
}

/// 在创建备份前统一解析 Skill 的实际实体，并计算与 Library 的同名冲突。
pub fn prepare_skills(
    request: &NativePrepareSkillOrganizeRequest,
) -> Result<NativePrepareSkillOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_skills_at_home(&user_home, request)
}

fn prepare_skills_at_home(
    user_home: &Path,
    request: &NativePrepareSkillOrganizeRequest,
) -> Result<NativePrepareSkillOrganizeResult, AppError> {
    let mut seen = BTreeSet::new();
    let mut candidates = Vec::new();
    for candidate in &request.candidates {
        if !seen.insert(format!(
            "{}:{}",
            candidate.agent_id, candidate.original_path
        )) {
            return Err(AppError::invalid_request());
        }
        // 不属于已约定来源、链接失效或缺少合法元数据的 Skill 均静默忽略。
        if let Some(prepared) = prepare_skill_candidate(user_home, candidate)? {
            candidates.push(prepared);
        }
    }
    candidates.sort_by(|left, right| {
        left.agent_id
            .cmp(&right.agent_id)
            .then_with(|| left.original_path.cmp(&right.original_path))
    });
    let scanned_entity_paths = candidates
        .iter()
        .filter(|candidate| candidate.expected_entry_type == BackupEntryType::Directory)
        .map(|candidate| candidate.resolved_entity_path.clone())
        .collect::<BTreeSet<_>>();
    for candidate in &mut candidates {
        candidate.entity_scope = if candidate.expected_entry_type == BackupEntryType::Directory {
            "source".to_owned()
        } else if scanned_entity_paths.contains(&candidate.resolved_entity_path) {
            "scannedTarget".to_owned()
        } else {
            "externalTarget".to_owned()
        };
    }

    let registry = read_registry_or_empty(&user_home.join(".ageneat/library/registry.json"))?;
    for candidate in &mut candidates {
        candidate.library_status =
            if library_skill_checksum(user_home, &registry, &candidate.resource_id)?.is_some() {
                "existing".to_owned()
            } else {
                "new".to_owned()
            };
    }
    let mut conflicts = Vec::new();
    let mut first_by_resource = BTreeMap::<String, PreparedSkillCandidate>::new();
    for candidate in &candidates {
        if let Some(existing_checksum) =
            library_skill_checksum(user_home, &registry, &candidate.resource_id)?
        {
            if existing_checksum != candidate.checksum {
                // 同名组存在 Library 差异时，每个候选都直接与 Library 对标。 / When a same-name group differs from Library, every candidate compares directly with Library.
                conflicts.push(NativeSkillConflict {
                    candidate: candidate.clone(),
                    existing_name: candidate.skill_name.clone(),
                    existing_path: library_resource_path(&registry, &candidate.resource_id)
                        .map(|path| format!(".ageneat/library/{path}"))
                        .unwrap_or_else(|| {
                            format!(".ageneat/library/skills/{}", candidate.skill_name)
                        }),
                    existing_reveal_path: user_home
                        .join(".ageneat/library")
                        .join(
                            library_resource_path(&registry, &candidate.resource_id)
                                .unwrap_or_else(|| format!("skills/{}", candidate.skill_name)),
                        )
                        .to_string_lossy()
                        .into_owned(),
                    existing_checksum,
                    existing_resource_id: candidate.resource_id.clone(),
                    existing_source: "Ageneat library".to_owned(),
                    candidate_reveal_path: user_home
                        .join(&candidate.original_path)
                        .to_string_lossy()
                        .into_owned(),
                });
                continue;
            }
        }
        if let Some(first) = first_by_resource.get(&candidate.resource_id) {
            if first.checksum != candidate.checksum {
                conflicts.push(NativeSkillConflict {
                    candidate: candidate.clone(),
                    existing_name: first.skill_name.clone(),
                    existing_path: first.original_path.clone(),
                    existing_reveal_path: user_home
                        .join(&first.original_path)
                        .to_string_lossy()
                        .into_owned(),
                    existing_checksum: first.checksum.clone(),
                    existing_resource_id: first.resource_id.clone(),
                    existing_source: conflict_source_name(&first.agent_id),
                    candidate_reveal_path: user_home
                        .join(&candidate.original_path)
                        .to_string_lossy()
                        .into_owned(),
                });
            }
            continue;
        }
        first_by_resource.insert(candidate.resource_id.clone(), candidate.clone());
    }
    Ok(NativePrepareSkillOrganizeResult {
        candidates,
        conflicts,
    })
}

fn prepare_skill_candidate(
    user_home: &Path,
    candidate: &crate::models::skill_organize::NativeSkillOrganizeCandidate,
) -> Result<Option<PreparedSkillCandidate>, AppError> {
    if !is_safe_relative_path(&candidate.original_path)
        || !is_skill_path_for_agent(&candidate.agent_id, &candidate.original_path)
    {
        return Err(AppError::invalid_request());
    }
    let source_node = user_home.join(&candidate.original_path);
    let entry_type = match node_type(&source_node) {
        Ok(entry_type) => entry_type,
        Err(_) => return Ok(None),
    };
    if entry_type != candidate.expected_entry_type
        || !matches!(
            entry_type,
            BackupEntryType::Directory | BackupEntryType::Symlink
        )
    {
        return Ok(None);
    }
    if entry_type == BackupEntryType::Symlink && candidate.source_mode != SkillSourceMode::Copy {
        return Err(AppError::invalid_request());
    }
    let entity_path = match entry_type {
        BackupEntryType::Directory => source_node.clone(),
        BackupEntryType::Symlink => match fs::canonicalize(&source_node) {
            Ok(path) => path,
            Err(_) => return Ok(None),
        },
        BackupEntryType::File => return Ok(None),
    };
    let canonical_home = fs::canonicalize(user_home).map_err(|_| AppError::operation_failed())?;
    let entity_path = match fs::canonicalize(&entity_path) {
        Ok(path) if path.starts_with(&canonical_home) => path,
        _ => return Ok(None),
    };
    if !fs::metadata(&entity_path)
        .map(|metadata| metadata.is_dir())
        .unwrap_or(false)
    {
        return Ok(None);
    }
    let relative_entity = match entity_path.strip_prefix(&canonical_home) {
        Ok(path) => path,
        Err(_) => return Ok(None),
    };
    let import_origin = if relative_entity.starts_with(".agents/skills/") {
        "shared"
    } else {
        // 链接目标可来自用户目录内的其他来源；仅复制，不扩展其原生写入边界。 / A link target may come from another user-home source; copy it without expanding native write boundaries.
        "native"
    };
    let (skill_name, description) = match read_skill_frontmatter(&entity_path.join("SKILL.md")) {
        Some(metadata) => metadata,
        None => return Ok(None),
    };
    if !is_safe_skill_name(&skill_name) {
        return Ok(None);
    }
    Ok(Some(PreparedSkillCandidate {
        agent_id: candidate.agent_id.clone(),
        original_path: candidate.original_path.clone(),
        expected_entry_type: entry_type,
        checksum: skill_package_checksum(&entity_path)?,
        description,
        entity_scope: "source".to_owned(),
        import_origin: import_origin.to_owned(),
        library_status: "new".to_owned(),
        resolved_entity_path: path_to_manifest_string(relative_entity),
        resource_id: format!("skill/{skill_name}"),
        skill_name,
        source_mode: candidate.source_mode,
        remove_source: candidate.remove_source,
    }))
}

fn is_skill_path_for_agent(agent_id: &str, original_path: &str) -> bool {
    let root = match agent_id {
        "claudeCli" => ".claude/skills/",
        "agentsSharedSkills" => ".agents/skills/",
        _ => return false,
    };
    original_path
        .strip_prefix(root)
        .is_some_and(|skill_name| !skill_name.is_empty() && !skill_name.contains('/'))
}

fn read_skill_frontmatter(path: &Path) -> Option<(String, String)> {
    let contents = fs::read_to_string(path).ok()?;
    let mut lines = contents.lines();
    if lines.next()? != "---" {
        return None;
    }
    let mut name = None;
    let mut description = None;
    for line in lines.by_ref() {
        if line == "---" {
            break;
        }
        if let Some(value) = line.strip_prefix("name:") {
            name = Some(trim_frontmatter_value(value));
        }
        if let Some(value) = line.strip_prefix("description:") {
            description = Some(trim_frontmatter_value(value));
        }
    }
    match (name, description) {
        (Some(name), Some(description)) if !name.is_empty() && !description.is_empty() => {
            Some((name, description))
        }
        _ => None,
    }
}

fn trim_frontmatter_value(value: &str) -> String {
    value
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_owned()
}

fn is_safe_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.bytes().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == b'-'
        })
        && !name.starts_with('-')
        && !name.ends_with('-')
}

fn library_skill_checksum(
    user_home: &Path,
    registry: &serde_json::Value,
    resource_id: &str,
) -> Result<Option<String>, AppError> {
    let Some(path) = registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .and_then(|entries| entries.get(resource_id))
        .and_then(|entry| entry.get("path"))
        .and_then(serde_json::Value::as_str)
    else {
        return Ok(None);
    };
    if !is_safe_relative_path(path) || !path.starts_with("skills/") {
        return Err(AppError::precondition_failed());
    }
    let root = user_home.join(".ageneat/library").join(path);
    if !root.is_dir() {
        return Err(AppError::precondition_failed());
    }
    Ok(Some(skill_package_checksum(&root)?))
}

fn library_resource_path(registry: &serde_json::Value, resource_id: &str) -> Option<String> {
    registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .and_then(|entries| entries.get(resource_id))
        .and_then(|entry| entry.get("path"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
}

fn conflict_source_name(agent_id: &str) -> String {
    match agent_id {
        "agentsSharedSkills" => "/.agents".to_owned(),
        "claudeCli" => "claude-cli".to_owned(),
        "codexCli" => "codex-cli".to_owned(),
        "piAgent" => "pi".to_owned(),
        "hermesAgent" => "hermes".to_owned(),
        _ => agent_id.to_owned(),
    }
}

fn skill_package_checksum(path: &Path) -> Result<String, AppError> {
    let mut records = Vec::new();
    collect_skill_checksum_records(path, path, &mut records)?;
    records.sort();
    Ok(sha256(records.join("\n").as_bytes()))
}

fn collect_skill_checksum_records(
    root: &Path,
    path: &Path,
    records: &mut Vec<String>,
) -> Result<(), AppError> {
    for child in fs::read_dir(path).map_err(|_| AppError::operation_failed())? {
        let child = child.map_err(|_| AppError::operation_failed())?;
        let child_path = child.path();
        let relative = child_path
            .strip_prefix(root)
            .map_err(|_| AppError::operation_failed())?;
        if relative == Path::new("resource-meta.json") {
            continue;
        }
        match node_type(&child_path)? {
            BackupEntryType::File => records.push(format!(
                "file:{}:{}",
                path_to_manifest_string(relative),
                file_checksum(&child_path)?
            )),
            BackupEntryType::Symlink => records.push(format!(
                "symlink:{}:{}",
                path_to_manifest_string(relative),
                node_checksum(&child_path)?
            )),
            BackupEntryType::Directory => {
                records.push(format!("directory:{}", path_to_manifest_string(relative)));
                collect_skill_checksum_records(root, &child_path, records)?;
            }
        }
    }
    Ok(())
}

/// 将已完成冲突确认的 Skill 复制或迁移至单版本 Library，并记录恢复时的 Library 连接。
pub fn organize_skills(
    request: &NativeOrganizeSkillsRequest,
) -> Result<NativeOrganizeSkillsResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    organize_skills_at_home(&user_home, request)
}

fn organize_skills_at_home(
    user_home: &Path,
    request: &NativeOrganizeSkillsRequest,
) -> Result<NativeOrganizeSkillsResult, AppError> {
    if !is_safe_backup_id(&request.backup_id) {
        return Err(AppError::invalid_request());
    }
    let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
    let manifest = read_backup_manifest(&backup_root, &request.backup_id)?;
    let prepared = prepare_skills_at_home(
        user_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: request
                .candidates
                .iter()
                .map(
                    |candidate| crate::models::skill_organize::NativeSkillOrganizeCandidate {
                        agent_id: candidate.agent_id.clone(),
                        original_path: candidate.original_path.clone(),
                        expected_entry_type: candidate.expected_entry_type,
                        source_mode: candidate.source_mode,
                        remove_source: candidate.remove_source,
                    },
                )
                .collect(),
        },
    )?;
    if prepared.candidates.len() != request.candidates.len()
        || prepared
            .candidates
            .iter()
            .zip(&request.candidates)
            .any(|(current, sent)| {
                current.original_path != sent.original_path
                    || current.agent_id != sent.agent_id
                    || current.checksum != sent.checksum
                    || current.entity_scope != sent.entity_scope
                    || current.resource_id != sent.resource_id
                    || current.resolved_entity_path != sent.resolved_entity_path
                    || current.source_mode != sent.source_mode
                    || current.remove_source != sent.remove_source
            })
    {
        return Err(AppError::precondition_failed());
    }

    let decision_by_path = request
        .decisions
        .iter()
        .map(|decision| (decision.original_path.as_str(), decision))
        .collect::<BTreeMap<_, _>>();
    if decision_by_path.len() != request.decisions.len()
        || request.decisions.iter().any(|decision| {
            !prepared
                .candidates
                .iter()
                .any(|candidate| candidate.original_path == decision.original_path)
        })
    {
        return Err(AppError::invalid_request());
    }

    let library_root = user_home.join(".ageneat/library");
    let registry_path = library_root.join("registry.json");
    let mut registry = read_registry(&registry_path)?;
    let staging_root = library_root.join(format!(".skill-import-{}", std::process::id()));
    if staging_root.exists() {
        return Err(AppError::operation_failed());
    }
    fs::create_dir(&staging_root).map_err(|_| AppError::operation_failed())?;

    let result = (|| {
        let mut imports = Vec::<(PreparedSkillCandidate, String, PathBuf)>::new();
        let mut organized = Vec::<OrganizedSkill>::new();
        let mut removed_candidates = Vec::<PreparedSkillCandidate>::new();
        let mut replaced_source_keys = BTreeSet::new();
        let mut staged_resource_checksums = BTreeMap::<String, String>::new();
        let mut execution_candidates = prepared.candidates.iter().collect::<Vec<_>>();
        let same_batch_conflict_paths = prepared
            .conflicts
            .iter()
            .filter(|conflict| conflict.existing_source != "Ageneat library")
            .map(|conflict| conflict.candidate.original_path.as_str())
            .collect::<BTreeSet<_>>();
        let mut first_by_resource = BTreeMap::<String, &PreparedSkillCandidate>::new();
        for candidate in &prepared.candidates {
            if let Some(first) = first_by_resource.get(&candidate.resource_id) {
                let decision = decision_by_path
                    .get(candidate.original_path.as_str())
                    .copied();
                if first.checksum != candidate.checksum
                    && same_batch_conflict_paths.contains(candidate.original_path.as_str())
                    && matches!(
                        decision.map(|value| value.resolution),
                        Some(SkillConflictResolution::Replace)
                    )
                {
                    replaced_source_keys
                        .insert(format!("{}:{}", first.agent_id, first.original_path));
                }
                continue;
            }
            first_by_resource.insert(candidate.resource_id.clone(), candidate);
        }
        // 同批冲突的 replace 先排除 A，确保 B 是唯一入库实体。 / For same-batch replace, exclude A before importing so B is the sole Library entity.
        for candidate in &prepared.candidates {
            let decision = decision_by_path
                .get(candidate.original_path.as_str())
                .copied();
            let key = format!("{}:{}", candidate.agent_id, candidate.original_path);
            if candidate.remove_source
                || replaced_source_keys.contains(&key)
                || matches!(
                    decision.map(|value| value.resolution),
                    Some(SkillConflictResolution::Remove)
                )
            {
                ensure_skill_backup_entry(user_home, &backup_root, &manifest, candidate)?;
            }
        }
        // 扫描实体优先入库，扫描外 Target 最后复制；所有来源删除均延后到 Library 提交后。 / Import scanned entities first and external targets last; defer every source removal until Library commit.
        execution_candidates.sort_by(|left, right| {
            skill_execution_rank(left)
                .cmp(&skill_execution_rank(right))
                .then_with(|| left.agent_id.cmp(&right.agent_id))
                .then_with(|| left.original_path.cmp(&right.original_path))
        });
        for candidate in execution_candidates {
            let candidate_key = format!("{}:{}", candidate.agent_id, candidate.original_path);
            if replaced_source_keys.contains(&candidate_key) {
                continue;
            }
            let decision = decision_by_path
                .get(candidate.original_path.as_str())
                .copied();
            let existing_checksum =
                library_skill_checksum(user_home, &registry, &candidate.resource_id)?;
            let (skill_name, mut import_required) = match existing_checksum {
                Some(checksum) if checksum == candidate.checksum => {
                    (candidate.skill_name.clone(), false)
                }
                Some(_) => match decision.map(|value| value.resolution) {
                    Some(SkillConflictResolution::Remove) => {
                        removed_candidates.push(candidate.clone());
                        continue;
                    }
                    Some(SkillConflictResolution::Replace) => (candidate.skill_name.clone(), true),
                    Some(SkillConflictResolution::New) => {
                        let name = decision
                            .and_then(|value| value.new_skill_name.clone())
                            .ok_or_else(AppError::invalid_request)?;
                        if !is_safe_skill_name(&name) {
                            return Err(AppError::invalid_request());
                        }
                        (name, true)
                    }
                    None => return Err(AppError::precondition_failed()),
                },
                None => (candidate.skill_name.clone(), true),
            };
            let resource_id = format!("skill/{skill_name}");
            if skill_name != candidate.skill_name
                && library_skill_checksum(user_home, &registry, &resource_id)?.is_some()
            {
                return Err(AppError::precondition_failed());
            }
            // 同批次内相同实体只创建一次 Library 副本，软链接仍按自己的来源规则清理。 / Import a same-batch entity once while each link still follows its own source cleanup rule.
            if import_required {
                if let Some(staged_checksum) = staged_resource_checksums.get(&resource_id) {
                    if staged_checksum != &candidate.checksum {
                        return Err(AppError::precondition_failed());
                    }
                    import_required = false;
                } else {
                    staged_resource_checksums
                        .insert(resource_id.clone(), candidate.checksum.clone());
                }
            }
            if import_required {
                let entity_path = resolved_skill_entity_path(user_home, candidate)?;
                let staged_path = staging_root.join(&skill_name);
                if staged_path.exists() {
                    return Err(AppError::precondition_failed());
                }
                copy_node(&entity_path, &staged_path)?;
                if skill_name != candidate.skill_name {
                    replace_skill_name(&staged_path.join("SKILL.md"), &skill_name)?;
                }
                let checksum = skill_package_checksum(&staged_path)?;
                write_skill_metadata(&staged_path, &resource_id, candidate, &checksum)?;
                imports.push((candidate.clone(), resource_id.clone(), staged_path));
            }
            organized.push(OrganizedSkill {
                agent_id: candidate.agent_id.clone(),
                library_path: format!("skills/{skill_name}"),
                original_path: candidate.original_path.clone(),
                resource_id,
                source_mode: candidate.source_mode,
            });
        }

        for (candidate, resource_id, staged_path) in &imports {
            let final_path = library_root
                .join("skills")
                .join(resource_id.trim_start_matches("skill/"));
            fs::create_dir_all(final_path.parent().ok_or_else(AppError::operation_failed)?)
                .map_err(|_| AppError::operation_failed())?;
            if final_path.exists() {
                fs::remove_dir_all(&final_path).map_err(|_| AppError::operation_failed())?;
            }
            fs::rename(staged_path, &final_path).map_err(|_| AppError::operation_failed())?;
            update_skill_registry(
                &mut registry,
                resource_id,
                candidate,
                resource_id.trim_start_matches("skill/"),
                &final_path,
            )?;
        }
        registry["updatedAt"] =
            serde_json::Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
        replace_file_atomically(
            &registry_path,
            &serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?,
        )?;

        let organized_keys = organized
            .iter()
            .map(|skill| format!("{}:{}", skill.agent_id, skill.original_path))
            .collect::<BTreeSet<_>>();
        // 先删除链接节点，再清理 move 的实体来源，避免任意链接在入库前悬空。 / Remove link nodes before moved entities so no link becomes dangling before import.
        for expected_entry_type in [BackupEntryType::Symlink, BackupEntryType::Directory] {
            for candidate in &prepared.candidates {
                let key = format!("{}:{}", candidate.agent_id, candidate.original_path);
                if candidate.expected_entry_type == expected_entry_type
                    && candidate.remove_source
                    && organized_keys.contains(&key)
                {
                    remove_skill_source(user_home, candidate)?;
                }
            }
        }
        for expected_entry_type in [BackupEntryType::Symlink, BackupEntryType::Directory] {
            for candidate in &removed_candidates {
                if candidate.expected_entry_type == expected_entry_type {
                    remove_skill_source(user_home, candidate)?;
                }
            }
            for candidate in &prepared.candidates {
                let key = format!("{}:{}", candidate.agent_id, candidate.original_path);
                if candidate.expected_entry_type == expected_entry_type
                    && replaced_source_keys.contains(&key)
                {
                    remove_skill_source(user_home, candidate)?;
                }
            }
        }
        write_skill_operation_record(&backup_root, &organized, &library_root)?;
        Ok(NativeOrganizeSkillsResult { skills: organized })
    })();
    let _ = fs::remove_dir_all(&staging_root);
    result
}

fn skill_execution_rank(candidate: &PreparedSkillCandidate) -> u8 {
    match candidate.entity_scope.as_str() {
        "source" => 0,
        "scannedTarget" => 1,
        "externalTarget" => 2,
        _ => 3,
    }
}

fn ensure_skill_backup_entry(
    user_home: &Path,
    backup_root: &Path,
    manifest: &BackupManifest,
    candidate: &PreparedSkillCandidate,
) -> Result<(), AppError> {
    let entry = manifest
        .entries
        .iter()
        .find(|entry| {
            entry.agent_id == candidate.agent_id
                && entry.original_path == candidate.original_path
                && entry.entry_type == candidate.expected_entry_type
                && entry
                    .modules
                    .contains(&crate::models::backup::BackupModule::Skill)
        })
        .ok_or_else(AppError::precondition_failed)?;
    let backup_path = backup_root.join(&entry.backup_path);
    if node_checksum(&backup_path)? != entry.checksum
        || node_checksum(&user_home.join(&candidate.original_path))? != entry.checksum
    {
        return Err(AppError::precondition_failed());
    }
    Ok(())
}

fn resolved_skill_entity_path(
    user_home: &Path,
    candidate: &PreparedSkillCandidate,
) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(&candidate.resolved_entity_path) {
        return Err(AppError::invalid_request());
    }
    let entity_path = user_home.join(&candidate.resolved_entity_path);
    if !entity_path.is_dir() || skill_package_checksum(&entity_path)? != candidate.checksum {
        return Err(AppError::precondition_failed());
    }
    Ok(entity_path)
}

fn replace_skill_name(path: &Path, new_name: &str) -> Result<(), AppError> {
    let contents = fs::read_to_string(path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?;
    let mut replaced = false;
    let rewritten = contents
        .lines()
        .map(|line| {
            if !replaced && line.starts_with("name:") {
                replaced = true;
                format!("name: {new_name}")
            } else {
                line.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    if !replaced {
        return Err(AppError::precondition_failed());
    }
    fs::write(path, format!("{rewritten}\n"))
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
}

fn write_skill_metadata(
    path: &Path,
    resource_id: &str,
    candidate: &PreparedSkillCandidate,
    checksum: &str,
) -> Result<(), AppError> {
    let metadata = serde_json::json!({
        "schemaVersion": DATA_SCHEMA_VERSION,
        "resourceId": resource_id,
        "type": "skill",
        "description": candidate.description,
        "importOrigin": candidate.import_origin,
        "source": { "observedPath": candidate.original_path, "discoveredBy": candidate.agent_id },
        "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        "spec": { "resourceTotalChecksum": checksum }
    });
    fs::write(
        path.join("resource-meta.json"),
        serde_json::to_vec_pretty(&metadata).map_err(|_| AppError::operation_failed())?,
    )
    .map_err(|error| {
        AppError::filesystem(
            FilesystemOperation::Write,
            &path.join("resource-meta.json"),
            &error,
        )
    })
}

fn update_skill_registry(
    registry: &mut serde_json::Value,
    resource_id: &str,
    candidate: &PreparedSkillCandidate,
    skill_name: &str,
    final_path: &Path,
) -> Result<(), AppError> {
    let entries = registry
        .get_mut("entries")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(AppError::precondition_failed)?;
    let size = skill_package_size(final_path)?;
    entries.insert(
        resource_id.to_owned(),
        serde_json::json!({
            "type": "skill",
            "path": format!("skills/{skill_name}"),
            "description": candidate.description,
            "status": "active",
            "summary": { "resourceTotalBytes": size }
        }),
    );
    Ok(())
}

fn skill_package_size(path: &Path) -> Result<u64, AppError> {
    let mut total = 0;
    for child in fs::read_dir(path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?
    {
        let child =
            child.map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?;
        if child.file_name() == "resource-meta.json" {
            continue;
        }
        match node_type(&child.path())? {
            BackupEntryType::File => {
                total += fs::metadata(child.path())
                    .map_err(|error| {
                        AppError::filesystem(FilesystemOperation::Read, &child.path(), &error)
                    })?
                    .len()
            }
            BackupEntryType::Directory => total += skill_package_size(&child.path())?,
            BackupEntryType::Symlink => {}
        }
    }
    Ok(total)
}

fn remove_skill_source(
    user_home: &Path,
    candidate: &PreparedSkillCandidate,
) -> Result<(), AppError> {
    let consumer_path = user_home.join(&candidate.original_path);
    let entity_path = if candidate.source_mode == SkillSourceMode::Move {
        Some(resolved_skill_entity_path(user_home, candidate)?)
    } else {
        None
    };
    if candidate.expected_entry_type == BackupEntryType::Symlink {
        fs::remove_file(&consumer_path).map_err(|error| {
            AppError::filesystem(FilesystemOperation::Remove, &consumer_path, &error)
        })?;
    }
    if candidate.source_mode == SkillSourceMode::Move {
        let entity = entity_path.ok_or_else(AppError::operation_failed)?;
        if entity != consumer_path {
            fs::remove_dir_all(&entity).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Remove, &entity, &error)
            })?;
        } else {
            fs::remove_dir_all(&consumer_path).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Remove, &consumer_path, &error)
            })?;
        }
    }
    Ok(())
}

fn write_skill_operation_record(
    backup_root: &Path,
    skills: &[OrganizedSkill],
    library_root: &Path,
) -> Result<(), AppError> {
    let entries = skills
        .iter()
        .map(|skill| {
            let library_path = library_root.join(&skill.library_path);
            Ok(serde_json::json!({
                "agentId": skill.agent_id,
                "originalPath": skill.original_path,
                "resourceId": skill.resource_id,
                "libraryPath": skill.library_path,
                "libraryChecksum": node_checksum(&library_path)?,
            }))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    replace_file_atomically(
        &backup_root.join("skill-organize.json"),
        &serde_json::to_vec_pretty(&serde_json::json!({ "schemaVersion": 1, "entries": entries }))
            .map_err(|_| AppError::operation_failed())?,
    )
}

/// 将 Adapter 提供的用户级备份计划保存为可恢复快照。所有副本先写入临时目录，
/// 仅在源节点与备份副本的三次校验一致后才提交为正式备份目录。
pub fn create_user_backup(request: &NativeBackupRequest) -> Result<NativeBackupResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    create_user_backup_at_home(&user_home, request)
}

fn create_user_backup_at_home(
    user_home: &Path,
    request: &NativeBackupRequest,
) -> Result<NativeBackupResult, AppError> {
    if request.plans.is_empty()
        || request
            .plans
            .iter()
            .any(|plan| agent_backup_directory(&plan.agent_id).is_err())
    {
        return Err(AppError::invalid_request()
            .with_diagnostic(|| "备份计划为空或包含当前未支持的 Agent。".to_owned()));
    }

    let mut agent_ids = BTreeSet::new();
    let mut source_keys = BTreeSet::new();
    for plan in &request.plans {
        if !agent_ids.insert(plan.agent_id.as_str()) {
            return Err(AppError::invalid_request()
                .with_diagnostic(|| format!("备份计划包含重复 Agent: agentId={}", plan.agent_id)));
        }
        for entry in &plan.entries {
            if entry.modules.is_empty()
                || !is_safe_relative_path(&entry.original_path)
                || !is_allowed_backup_path(&plan.agent_id, &entry.original_path)
                || !source_keys.insert(format!("{}:{}", plan.agent_id, entry.original_path))
            {
                return Err(AppError::invalid_request().with_diagnostic(|| {
                    format!(
                        "备份计划条目无效: agentId={}, originalPath={}",
                        plan.agent_id, entry.original_path
                    )
                }));
            }
        }
    }

    let backups_root = user_home.join(".ageneat/backups");
    fs::create_dir_all(&backups_root)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &backups_root, &error))?;
    set_private_directory_permissions(&backups_root)?;

    let backup_id = next_backup_id(&backups_root)?;
    let staging_root = backups_root.join(format!(".{}.tmp-{}", backup_id, std::process::id()));
    let final_root = backups_root.join(&backup_id);
    fs::create_dir(&staging_root)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &staging_root, &error))?;
    set_private_directory_permissions(&staging_root)?;

    let build_result = (|| {
        let mut entries = Vec::new();
        let mut agent_backup_counts = Vec::new();
        let mut agent_ids = Vec::new();

        for plan in &request.plans {
            let backup_agent_root = staging_root.join(agent_backup_directory(&plan.agent_id)?);
            fs::create_dir_all(&backup_agent_root).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, &backup_agent_root, &error)
            })?;
            set_private_directory_permissions(&backup_agent_root)?;

            for planned_entry in &plan.entries {
                let source_path = user_home.join(&planned_entry.original_path);
                let source_checksum_before = node_checksum(&source_path).map_err(|error| {
                    error.with_diagnostic(|| {
                        format!("读取备份源节点失败: path={}", source_path.display())
                    })
                })?;
                let source_type = node_type(&source_path).map_err(|error| {
                    error.with_diagnostic(|| {
                        format!("识别备份源节点类型失败: path={}", source_path.display())
                    })
                })?;
                if !operation_accepts_node_type(planned_entry.planned_operation, source_type) {
                    return Err(AppError::precondition_failed().with_diagnostic(|| {
                        format!(
                            "计划操作与源节点类型不匹配: path={}, operation={:?}, entryType={:?}",
                            source_path.display(),
                            planned_entry.planned_operation,
                            source_type
                        )
                    }));
                }
                if let Some(expected_type) = planned_entry.expected_entry_type {
                    if source_type != expected_type {
                        return Err(AppError::precondition_failed().with_diagnostic(|| {
                            format!(
                                "源节点类型已变化: path={}, expected={:?}, actual={:?}",
                                source_path.display(),
                                expected_type,
                                source_type
                            )
                        }));
                    }
                }

                let backup_relative_path = Path::new(agent_backup_directory(&plan.agent_id)?)
                    .join(&planned_entry.original_path);
                let backup_path = staging_root.join(&backup_relative_path);
                copy_node(&source_path, &backup_path).map_err(|error| {
                    error.with_diagnostic(|| {
                        format!(
                            "复制备份节点失败: source={}, destination={}",
                            source_path.display(),
                            backup_path.display()
                        )
                    })
                })?;
                protect_backup_node(&backup_path).map_err(|error| {
                    error.with_diagnostic(|| {
                        format!("设置备份节点权限失败: path={}", backup_path.display())
                    })
                })?;

                let backup_checksum = node_checksum(&backup_path).map_err(|error| {
                    error.with_diagnostic(|| {
                        format!("校验备份副本失败: path={}", backup_path.display())
                    })
                })?;
                let source_checksum_after = node_checksum(&source_path).map_err(|error| {
                    error.with_diagnostic(|| {
                        format!("复核备份源节点失败: path={}", source_path.display())
                    })
                })?;
                if source_checksum_before != backup_checksum
                    || source_checksum_before != source_checksum_after
                {
                    return Err(AppError::precondition_failed().with_diagnostic(|| {
                        format!(
                            "备份哈希校验不一致: source={}, backup={}",
                            source_path.display(),
                            backup_path.display()
                        )
                    }));
                }

                let (link_target, link_target_scope) = if source_type == BackupEntryType::Symlink {
                    let target = fs::read_link(&source_path).map_err(|error| {
                        AppError::filesystem(FilesystemOperation::Read, &source_path, &error)
                    })?;
                    (
                        Some(target.to_string_lossy().into_owned()),
                        Some(link_target_scope(&source_path, &target, user_home)),
                    )
                } else {
                    (None, None)
                };

                entries.push(BackupManifestEntry {
                    agent_id: plan.agent_id.clone(),
                    modules: planned_entry.modules.clone(),
                    original_path: planned_entry.original_path.clone(),
                    backup_path: path_to_manifest_string(&backup_relative_path),
                    entry_type: source_type,
                    planned_operation: planned_entry.planned_operation,
                    checksum: source_checksum_before,
                    link_target,
                    link_target_scope,
                });
            }

            agent_ids.push(plan.agent_id.clone());
            agent_backup_counts.push((plan.agent_id.clone(), plan.entries.len()));
        }

        let manifest = BackupManifest {
            schema_version: 1,
            backup_id: backup_id.clone(),
            created_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
            agent_ids: agent_ids.clone(),
            entries: entries.clone(),
        };
        let manifest_path = staging_root.join("manifest.json");
        fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).map_err(|error| {
                AppError::backup_failed()
                    .with_diagnostic(|| format!("序列化备份清单失败: error={error}"))
            })?,
        )
        .map_err(|error| {
            AppError::filesystem(FilesystemOperation::Write, &manifest_path, &error)
        })?;
        set_private_file_permissions(&manifest_path)?;

        fs::rename(&staging_root, &final_root).map_err(|error| {
            AppError::filesystem(FilesystemOperation::Move, &final_root, &error)
        })?;
        let agent_backups = agent_backup_counts
            .into_iter()
            .map(|(agent_id, entry_count)| {
                Ok(AgentBackupResult {
                    backup_path: final_root
                        .join(agent_backup_directory(&agent_id)?)
                        .to_string_lossy()
                        .into_owned(),
                    agent_id,
                    entry_count,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        Ok(NativeBackupResult {
            backup_id,
            backup_path: final_root.to_string_lossy().into_owned(),
            agent_ids,
            agent_backups,
            entries,
        })
    })();

    if build_result.is_err() {
        let _ = fs::remove_dir_all(&staging_root);
    }
    build_result
}

/// 按 manifest 中的快照恢复原生节点。恢复前会完整校验所有 payload，
/// 单个节点替换采用同目录暂存，避免在替换失败时丢失当前节点。
pub fn restore_backup(
    request: &NativeRestoreBackupRequest,
) -> Result<NativeRestoreBackupResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    restore_backup_at_home(&user_home, request)
}

struct RestoreEntry {
    source: RestoreSource,
    checksum: String,
    entry_type: BackupEntryType,
    original_path: PathBuf,
}

enum RestoreSource {
    Backup(PathBuf),
    LibraryLink(PathBuf),
}

fn restore_backup_at_home(
    user_home: &Path,
    request: &NativeRestoreBackupRequest,
) -> Result<NativeRestoreBackupResult, AppError> {
    if !is_safe_backup_id(&request.backup_id) {
        return Err(AppError::invalid_request());
    }
    if request
        .agent_id
        .as_deref()
        .is_some_and(|agent_id| agent_backup_directory(agent_id).is_err())
    {
        return Err(AppError::unsupported());
    }

    let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
    let manifest = read_backup_manifest(&backup_root, &request.backup_id)
        .map_err(|_| AppError::restore_failed())?;
    let skill_links = read_skill_operation_record(&backup_root)?;
    let mut entries = manifest
        .entries
        .iter()
        .filter(|entry| {
            request
                .agent_id
                .as_deref()
                .is_none_or(|agent_id| entry.agent_id == agent_id)
        })
        .map(|entry| {
            if let Some(library_path) =
                skill_links.get(&skill_operation_key(&entry.agent_id, &entry.original_path))
            {
                if entry.entry_type == BackupEntryType::Symlink
                    && entry
                        .modules
                        .contains(&crate::models::backup::BackupModule::Skill)
                {
                    return prepare_library_skill_link_restore_entry(
                        user_home,
                        library_path,
                        entry,
                    );
                }
            }
            prepare_restore_entry(user_home, &backup_root, entry)
        })
        .collect::<Result<Vec<_>, _>>()?;
    entries.sort_by(|left, right| {
        left.original_path
            .components()
            .count()
            .cmp(&right.original_path.components().count())
            .then_with(|| left.original_path.cmp(&right.original_path))
    });

    for entry in &entries {
        restore_node(entry)?;
    }

    Ok(NativeRestoreBackupResult {
        backup_id: request.backup_id.clone(),
        restored_entry_count: entries.len(),
    })
}

fn restore_initialization_backup_at_home(
    user_home: &Path,
    backup_id: &str,
) -> Result<(), AppError> {
    let backup_root = user_home.join(".ageneat/backups").join(backup_id);
    let manifest =
        read_backup_manifest(&backup_root, backup_id).map_err(|_| AppError::restore_failed())?;
    // 首次初始化回滚恢复备份快照本身，不能复用整理后指向 Library 的 Skill 链接。 / First-run rollback restores snapshot links, never post-organize Library links.
    let mut entries = manifest
        .entries
        .iter()
        .map(|entry| prepare_restore_entry(user_home, &backup_root, entry))
        .collect::<Result<Vec<_>, _>>()?;
    entries.sort_by(|left, right| {
        left.original_path
            .components()
            .count()
            .cmp(&right.original_path.components().count())
            .then_with(|| left.original_path.cmp(&right.original_path))
    });
    for entry in &entries {
        restore_node(entry)?;
    }
    Ok(())
}

fn prepare_restore_entry(
    user_home: &Path,
    backup_root: &Path,
    entry: &BackupManifestEntry,
) -> Result<RestoreEntry, AppError> {
    if !is_safe_relative_path(&entry.original_path)
        || !is_allowed_backup_path(&entry.agent_id, &entry.original_path)
    {
        return Err(AppError::restore_failed());
    }
    let expected_backup_path =
        Path::new(agent_backup_directory(&entry.agent_id)?).join(&entry.original_path);
    if path_to_manifest_string(&expected_backup_path) != entry.backup_path {
        return Err(AppError::restore_failed());
    }

    let backup_path = backup_root.join(&expected_backup_path);
    if node_type(&backup_path).map_err(|_| AppError::restore_failed())? != entry.entry_type
        || node_checksum(&backup_path).map_err(|_| AppError::restore_failed())? != entry.checksum
    {
        return Err(AppError::restore_failed());
    }

    Ok(RestoreEntry {
        source: RestoreSource::Backup(backup_path),
        checksum: entry.checksum.clone(),
        entry_type: entry.entry_type,
        original_path: user_home.join(&entry.original_path),
    })
}

fn read_skill_operation_record(backup_root: &Path) -> Result<BTreeMap<String, String>, AppError> {
    let path = backup_root.join("skill-organize.json");
    if !path.exists() {
        return Ok(BTreeMap::new());
    }
    let value: serde_json::Value =
        serde_json::from_slice(&fs::read(path).map_err(|_| AppError::restore_failed())?)
            .map_err(|_| AppError::restore_failed())?;
    let entries = value
        .get("entries")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(AppError::restore_failed)?;
    let mut result = BTreeMap::new();
    for entry in entries {
        let agent_id = entry
            .get("agentId")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(AppError::restore_failed)?;
        let original_path = entry
            .get("originalPath")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(AppError::restore_failed)?;
        let library_path = entry
            .get("libraryPath")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(AppError::restore_failed)?;
        if !is_safe_relative_path(original_path)
            || !is_safe_relative_path(library_path)
            || !library_path.starts_with("skills/")
            || result
                .insert(
                    skill_operation_key(agent_id, original_path),
                    library_path.to_owned(),
                )
                .is_some()
        {
            return Err(AppError::restore_failed());
        }
    }
    Ok(result)
}

fn skill_operation_key(agent_id: &str, original_path: &str) -> String {
    format!("{agent_id}:{original_path}")
}

fn prepare_library_skill_link_restore_entry(
    user_home: &Path,
    library_path: &str,
    manifest_entry: &BackupManifestEntry,
) -> Result<RestoreEntry, AppError> {
    if !is_allowed_backup_path(&manifest_entry.agent_id, &manifest_entry.original_path)
        || !manifest_entry.original_path.contains("/skills/")
    {
        return Err(AppError::restore_failed());
    }
    let library_node = user_home.join(".ageneat/library").join(library_path);
    // 软链接恢复始终指向当前 Library 实体，不比较用户自行维护的 Skill 版本。 / Restore links to the current Library entity without comparing user-managed Skill versions.
    if node_type(&library_node).map_err(|_| AppError::restore_failed())?
        != BackupEntryType::Directory
    {
        return Err(AppError::restore_failed());
    }
    let target = PathBuf::from("../../.ageneat/library").join(library_path);
    let checksum = sha256(target.as_os_str().as_encoded_bytes());
    Ok(RestoreEntry {
        source: RestoreSource::LibraryLink(target),
        checksum,
        entry_type: BackupEntryType::Symlink,
        original_path: user_home.join(&manifest_entry.original_path),
    })
}

fn restore_node(entry: &RestoreEntry) -> Result<(), AppError> {
    let parent = entry
        .original_path
        .parent()
        .ok_or_else(AppError::restore_failed)?;
    fs::create_dir_all(parent).map_err(|_| AppError::restore_failed())?;

    let sequence = INITIALIZATION_TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let staged_path = parent.join(format!(
        ".ageneat-restore-new-{}-{sequence}",
        std::process::id()
    ));
    let displaced_path = parent.join(format!(
        ".ageneat-restore-old-{}-{sequence}",
        std::process::id()
    ));
    copy_restore_source(&entry.source, &staged_path)?;

    let had_original = fs::symlink_metadata(&entry.original_path).is_ok();
    if had_original {
        fs::rename(&entry.original_path, &displaced_path).map_err(|_| {
            let _ = remove_node(&staged_path);
            AppError::restore_failed()
        })?;
    }
    if fs::rename(&staged_path, &entry.original_path).is_err() {
        if had_original {
            let _ = fs::rename(&displaced_path, &entry.original_path);
        }
        let _ = remove_node(&staged_path);
        return Err(AppError::restore_failed());
    }

    let restored = node_type(&entry.original_path).map_err(|_| AppError::restore_failed())?
        == entry.entry_type
        && node_checksum(&entry.original_path).map_err(|_| AppError::restore_failed())?
            == entry.checksum;
    if !restored {
        let _ = remove_node(&entry.original_path);
        if had_original {
            let _ = fs::rename(&displaced_path, &entry.original_path);
        }
        return Err(AppError::restore_failed());
    }
    if had_original {
        remove_node(&displaced_path)?;
    }
    Ok(())
}

fn copy_restore_source(source: &RestoreSource, destination: &Path) -> Result<(), AppError> {
    match source {
        RestoreSource::Backup(path) => copy_node_for_restore(path, destination),
        RestoreSource::LibraryLink(target) => create_restore_symlink(target, destination),
    }
}

fn copy_node_for_restore(source: &Path, destination: &Path) -> Result<(), AppError> {
    let destination_parent = destination.parent().ok_or_else(AppError::restore_failed)?;
    fs::create_dir_all(destination_parent).map_err(|_| AppError::restore_failed())?;
    match node_type(source).map_err(|_| AppError::restore_failed())? {
        BackupEntryType::File => {
            fs::copy(source, destination).map_err(|_| AppError::restore_failed())?;
            Ok(())
        }
        BackupEntryType::Directory => {
            fs::create_dir(destination).map_err(|_| AppError::restore_failed())?;
            for child in fs::read_dir(source).map_err(|_| AppError::restore_failed())? {
                let child = child.map_err(|_| AppError::restore_failed())?;
                copy_node_for_restore(&child.path(), &destination.join(child.file_name()))?;
            }
            Ok(())
        }
        BackupEntryType::Symlink => {
            copy_symlink(source, destination).map_err(|_| AppError::restore_failed())
        }
    }
}

fn create_restore_symlink(target: &Path, destination: &Path) -> Result<(), AppError> {
    let parent = destination.parent().ok_or_else(AppError::restore_failed)?;
    fs::create_dir_all(parent).map_err(|_| AppError::restore_failed())?;
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, destination).map_err(|_| AppError::restore_failed())
    }
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_dir(target, destination)
            .map_err(|_| AppError::restore_failed())
    }
}

fn remove_node(path: &Path) -> Result<(), AppError> {
    match fs::symlink_metadata(path)
        .map_err(|_| AppError::restore_failed())?
        .file_type()
    {
        file_type if file_type.is_dir() => {
            fs::remove_dir_all(path).map_err(|_| AppError::restore_failed())
        }
        _ => fs::remove_file(path).map_err(|_| AppError::restore_failed()),
    }
}

fn next_backup_id(backups_root: &Path) -> Result<String, AppError> {
    let base_id = Utc::now().format("%Y%m%d-%H%M%SZ").to_string();
    for sequence in 0..=99 {
        let backup_id = if sequence == 0 {
            base_id.clone()
        } else {
            format!("{}-{:02}", base_id, sequence)
        };
        if !backups_root.join(&backup_id).exists() {
            return Ok(backup_id);
        }
    }
    Err(AppError::backup_failed())
}

fn agent_backup_directory(agent_id: &str) -> Result<&'static str, AppError> {
    match agent_id {
        "claudeCli" => Ok("claude-cli"),
        "agentsSharedSkills" => Ok("agents-shared-skills"),
        _ => Err(AppError::invalid_request()),
    }
}

fn operation_accepts_node_type(
    operation: BackupPlannedOperation,
    entry_type: BackupEntryType,
) -> bool {
    match operation {
        BackupPlannedOperation::Modify => entry_type == BackupEntryType::File,
        BackupPlannedOperation::Move => {
            matches!(
                entry_type,
                BackupEntryType::File | BackupEntryType::Directory
            )
        }
        BackupPlannedOperation::Clear => entry_type == BackupEntryType::Directory,
        BackupPlannedOperation::Remove => true,
    }
}

fn node_type(path: &Path) -> Result<BackupEntryType, AppError> {
    let metadata = fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::precondition_failed()
        } else {
            AppError::filesystem(FilesystemOperation::Read, path, &error)
        }
    })?;
    let file_type = metadata.file_type();
    if file_type.is_file() {
        Ok(BackupEntryType::File)
    } else if file_type.is_dir() {
        Ok(BackupEntryType::Directory)
    } else if file_type.is_symlink() {
        Ok(BackupEntryType::Symlink)
    } else {
        Err(AppError::backup_failed())
    }
}

fn node_checksum(path: &Path) -> Result<String, AppError> {
    match node_type(path)? {
        BackupEntryType::File => file_checksum(path),
        BackupEntryType::Symlink => {
            let target = fs::read_link(path)
                .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?;
            Ok(sha256(target.as_os_str().as_encoded_bytes()))
        }
        BackupEntryType::Directory => directory_checksum(path),
    }
}

fn file_checksum(path: &Path) -> Result<String, AppError> {
    let bytes = fs::read(path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?;
    Ok(sha256(&bytes))
}

fn directory_checksum(root: &Path) -> Result<String, AppError> {
    let mut records = Vec::new();
    append_directory_checksum_records(root, Path::new(""), &mut records)?;
    Ok(sha256(records.join("\n").as_bytes()))
}

fn append_directory_checksum_records(
    directory: &Path,
    relative_directory: &Path,
    records: &mut Vec<String>,
) -> Result<(), AppError> {
    let mut children = fs::read_dir(directory)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, directory, &error))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, directory, &error))?;
    children.sort_by_key(|entry| entry.file_name());

    for child in children {
        let path = child.path();
        let relative_path = relative_directory.join(child.file_name());
        let path_text = path_to_manifest_string(&relative_path);
        match node_type(&path)? {
            BackupEntryType::Directory => {
                records.push(format!("directory:{}", path_text));
                append_directory_checksum_records(&path, &relative_path, records)?;
            }
            BackupEntryType::File => {
                records.push(format!("file:{}:{}", path_text, file_checksum(&path)?))
            }
            BackupEntryType::Symlink => {
                records.push(format!("symlink:{}:{}", path_text, node_checksum(&path)?))
            }
        }
    }
    Ok(())
}

fn sha256(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("sha256:{:x}", hasher.finalize())
}

fn copy_node(source: &Path, destination: &Path) -> Result<(), AppError> {
    let destination_parent = destination.parent().ok_or_else(AppError::backup_failed)?;
    fs::create_dir_all(destination_parent).map_err(|error| {
        AppError::filesystem(FilesystemOperation::Write, destination_parent, &error)
    })?;
    set_private_directory_permissions(destination_parent)?;
    match node_type(source)? {
        BackupEntryType::File => {
            fs::copy(source, destination).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Copy, destination, &error)
            })?;
            Ok(())
        }
        BackupEntryType::Directory => {
            fs::create_dir(destination).map_err(|error| {
                AppError::filesystem(FilesystemOperation::Write, destination, &error)
            })?;
            for child in fs::read_dir(source)
                .map_err(|error| AppError::filesystem(FilesystemOperation::Read, source, &error))?
            {
                let child = child.map_err(|error| {
                    AppError::filesystem(FilesystemOperation::Read, source, &error)
                })?;
                copy_node(&child.path(), &destination.join(child.file_name()))?;
            }
            Ok(())
        }
        BackupEntryType::Symlink => copy_symlink(source, destination),
    }
}

fn copy_symlink(source: &Path, destination: &Path) -> Result<(), AppError> {
    let target = fs::read_link(source)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, source, &error))?;
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, destination)
            .map_err(|error| AppError::filesystem(FilesystemOperation::Copy, destination, &error))
    }
    #[cfg(windows)]
    {
        let target_is_directory = fs::metadata(source)
            .map(|metadata| metadata.is_dir())
            .unwrap_or(false);
        if target_is_directory {
            std::os::windows::fs::symlink_dir(target, destination)
        } else {
            std::os::windows::fs::symlink_file(target, destination)
        }
        .map_err(|error| AppError::filesystem(FilesystemOperation::Copy, destination, &error))
    }
}

fn protect_backup_node(path: &Path) -> Result<(), AppError> {
    match node_type(path)? {
        BackupEntryType::Directory => {
            set_private_directory_permissions(path)?;
            for child in fs::read_dir(path)
                .map_err(|error| AppError::filesystem(FilesystemOperation::Read, path, &error))?
            {
                protect_backup_node(
                    &child
                        .map_err(|error| {
                            AppError::filesystem(FilesystemOperation::Read, path, &error)
                        })?
                        .path(),
                )?;
            }
            Ok(())
        }
        BackupEntryType::File => set_private_file_permissions(path),
        BackupEntryType::Symlink => Ok(()),
    }
}

#[cfg(unix)]
fn set_private_directory_permissions(path: &Path) -> Result<(), AppError> {
    use std::os::unix::fs::PermissionsExt;

    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
}

#[cfg(not(unix))]
fn set_private_directory_permissions(_path: &Path) -> Result<(), AppError> {
    Ok(())
}

#[cfg(unix)]
fn set_private_file_permissions(path: &Path) -> Result<(), AppError> {
    use std::os::unix::fs::PermissionsExt;

    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, path, &error))
}

#[cfg(not(unix))]
fn set_private_file_permissions(_path: &Path) -> Result<(), AppError> {
    Ok(())
}

fn link_target_scope(source_path: &Path, target: &Path, user_home: &Path) -> LinkTargetScope {
    let resolved_target = if target.is_absolute() {
        lexical_normalize(target)
    } else {
        lexical_normalize(&source_path.parent().unwrap_or(source_path).join(target))
    };
    if resolved_target.starts_with(user_home.join(".claude")) {
        LinkTargetScope::ClaudeInternal
    } else {
        LinkTargetScope::External
    }
}

fn lexical_normalize(path: &Path) -> PathBuf {
    use std::path::Component;

    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) => normalized.push(prefix.as_os_str()),
            Component::RootDir => normalized.push(Path::new("/")),
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            Component::Normal(segment) => normalized.push(segment),
        }
    }
    normalized
}

fn path_to_manifest_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub fn resolve_local_file(reference: &LocalFileReference) -> Result<PathBuf, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    resolve_local_file_at_home(&user_home, reference)
}

fn resolve_local_file_at_home(
    user_home: &Path,
    reference: &LocalFileReference,
) -> Result<PathBuf, AppError> {
    let requested_path = Path::new(&reference.path);
    if !requested_path.is_absolute() {
        return Err(AppError::invalid_request());
    }

    let canonical_home = fs::canonicalize(user_home).map_err(|_| AppError::scan_failed())?;
    let resolved_path = fs::canonicalize(requested_path).map_err(|_| AppError::not_found())?;
    let allowed = match reference.boundary {
        LocalFileBoundary::UserScan => {
            resolved_path.starts_with(canonical_home.join(".claude"))
                || resolved_path == canonical_home.join(".claude.json")
        }
        // 共享 Skill 来源与 Agent 配置分开授权，避免扩大 Claude 用户配置边界。 / Authorize the shared source separately to avoid widening the Claude configuration boundary.
        LocalFileBoundary::SharedSkillSource => {
            resolved_path.starts_with(canonical_home.join(".agents/skills"))
        }
        LocalFileBoundary::AgeneatLibrary => {
            resolved_path.starts_with(canonical_home.join(".ageneat/library"))
        }
        LocalFileBoundary::AgeneatBackup => {
            resolved_path.starts_with(canonical_home.join(".ageneat/backups"))
        }
    };

    if !allowed {
        return Err(AppError::path_out_of_bounds());
    }

    Ok(resolved_path)
}

fn scan_files_at_home(
    user_home: &Path,
    relative_paths: &[String],
    exact_file_paths: &[String],
) -> Result<NativeScanResult, AppError> {
    if (relative_paths.is_empty() && exact_file_paths.is_empty())
        || relative_paths
            .iter()
            .any(|path| !is_safe_relative_path(path) || !is_allowed_user_scan_path(path))
        || exact_file_paths
            .iter()
            .any(|path| !Path::new(path).is_absolute())
    {
        return Err(AppError::invalid_request());
    }

    let canonical_home = fs::canonicalize(&user_home).map_err(|_| AppError::scan_failed())?;
    let claude_root_available = match fs::metadata(user_home.join(".claude")) {
        Ok(metadata) => metadata.is_dir(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => return Err(AppError::scan_failed()),
    };

    if !claude_root_available {
        return Ok(NativeScanResult {
            claude_root_available,
            files: Vec::new(),
            skipped_paths: Vec::new(),
            symlink_paths: Vec::new(),
        });
    }

    let mut files = Vec::new();
    let mut skipped_paths = Vec::new();
    let mut symlink_paths = Vec::new();
    let mut visited_directories = BTreeSet::new();

    for relative_path in relative_paths {
        let source_path = user_home.join(relative_path);
        if !source_path.exists() {
            continue;
        }

        collect_path(
            &source_path,
            &canonical_home,
            0,
            &mut visited_directories,
            &mut files,
            &mut skipped_paths,
            &mut symlink_paths,
        )?;
    }

    for exact_file_path in exact_file_paths {
        collect_exact_file(Path::new(exact_file_path), &mut files);
    }

    files.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    skipped_paths.sort();
    skipped_paths.dedup();
    symlink_paths.sort();
    symlink_paths.dedup();

    Ok(NativeScanResult {
        claude_root_available,
        files,
        skipped_paths,
        symlink_paths,
    })
}

fn scan_shared_skills_at_home(user_home: &Path) -> Result<NativeSharedSkillScanResult, AppError> {
    let canonical_home = fs::canonicalize(user_home).map_err(|error| {
        AppError::scan_failed().with_diagnostic(|| {
            format!(
                "无法定位用户目录: path={}, osError={error}",
                user_home.display()
            )
        })
    })?;
    let agents_root = user_home.join(".agents");
    let agents_root_available = match fs::metadata(&agents_root) {
        Ok(metadata) => metadata.is_dir(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => {
            return Err(AppError::scan_failed().with_diagnostic(|| {
                format!(
                    "无法读取共享资源根目录: path={}, osError={error}",
                    agents_root.display()
                )
            }))
        }
    };

    if !agents_root_available {
        return Ok(NativeSharedSkillScanResult {
            agents_root_available,
            files: Vec::new(),
            skipped_paths: Vec::new(),
            symlink_paths: Vec::new(),
        });
    }

    let skills_root = agents_root.join("skills");
    match fs::symlink_metadata(&skills_root) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(NativeSharedSkillScanResult {
                agents_root_available,
                files: Vec::new(),
                skipped_paths: Vec::new(),
                symlink_paths: Vec::new(),
            })
        }
        Err(error) => {
            return Err(AppError::scan_failed().with_diagnostic(|| {
                format!(
                    "无法读取共享 Skill 目录: path={}, osError={error}",
                    skills_root.display()
                )
            }))
        }
    }

    let mut files = Vec::new();
    let mut skipped_paths = Vec::new();
    let mut symlink_paths = Vec::new();
    let mut visited_directories = BTreeSet::new();
    collect_path(
        &skills_root,
        &canonical_home,
        0,
        &mut visited_directories,
        &mut files,
        &mut skipped_paths,
        &mut symlink_paths,
    )?;
    files.sort_by(|left, right| left.source_path.cmp(&right.source_path));
    skipped_paths.sort();
    skipped_paths.dedup();
    symlink_paths.sort();
    symlink_paths.dedup();

    Ok(NativeSharedSkillScanResult {
        agents_root_available,
        files,
        skipped_paths,
        symlink_paths,
    })
}

/// `CLAUDE.md` 的一级 `@` 引用只允许读取一个精确目标；所有无效目标静默跳过。
fn collect_exact_file(source_path: &Path, files: &mut Vec<NativeScannedFile>) {
    if files.len() >= MAX_SCANNED_FILE_COUNT {
        return;
    }

    let Ok(resolved_path) = fs::canonicalize(source_path) else {
        return;
    };
    let Ok(metadata) = fs::metadata(&resolved_path) else {
        return;
    };
    if !metadata.is_file() || metadata.len() > MAX_TEXT_FILE_BYTES {
        return;
    }
    let Ok(content) = fs::read_to_string(&resolved_path) else {
        return;
    };

    files.push(NativeScannedFile {
        content: Some(content),
        resolved_path: resolved_path.to_string_lossy().into_owned(),
        size_bytes: metadata.len(),
        source_path: source_path.to_string_lossy().into_owned(),
    });
}

fn collect_path(
    source_path: &Path,
    canonical_home: &Path,
    depth: usize,
    visited_directories: &mut BTreeSet<PathBuf>,
    files: &mut Vec<NativeScannedFile>,
    skipped_paths: &mut Vec<String>,
    symlink_paths: &mut Vec<String>,
) -> Result<(), AppError> {
    if depth > MAX_SCAN_DEPTH || files.len() >= MAX_SCANNED_FILE_COUNT {
        skipped_paths.push(source_path.to_string_lossy().into_owned());
        return Ok(());
    }

    // 原始节点类型不能由解析后的目标推断，软链接身份需单独保留给 Adapter。 / Preserve the original link identity instead of inferring it from the resolved target.
    if fs::symlink_metadata(source_path)
        .map_err(|_| AppError::scan_failed())?
        .file_type()
        .is_symlink()
    {
        symlink_paths.push(source_path.to_string_lossy().into_owned());
    }

    let resolved_path = fs::canonicalize(source_path).map_err(|_| AppError::scan_failed())?;
    if !resolved_path.starts_with(canonical_home) {
        skipped_paths.push(source_path.to_string_lossy().into_owned());
        return Ok(());
    }

    let metadata = fs::metadata(&resolved_path).map_err(|_| AppError::scan_failed())?;
    if metadata.is_dir() {
        if !visited_directories.insert(resolved_path) {
            return Ok(());
        }

        for entry in fs::read_dir(source_path).map_err(|_| AppError::scan_failed())? {
            let entry = entry.map_err(|_| AppError::scan_failed())?;
            collect_path(
                &entry.path(),
                canonical_home,
                depth + 1,
                visited_directories,
                files,
                skipped_paths,
                symlink_paths,
            )?;
        }
        return Ok(());
    }

    if metadata.is_file() {
        let content = if metadata.len() <= MAX_TEXT_FILE_BYTES {
            fs::read_to_string(&resolved_path).ok()
        } else {
            None
        };

        files.push(NativeScannedFile {
            content,
            resolved_path: resolved_path.to_string_lossy().into_owned(),
            size_bytes: metadata.len(),
            source_path: source_path.to_string_lossy().into_owned(),
        });
    }

    Ok(())
}

/// MCP、Plugin 与 API Key 均由 Native 重新读取原生文件，避免前端传入定义或明文密钥。 / Native rereads sources so the frontend never submits definitions or plaintext keys.
pub fn prepare_resources(
    request: &NativePrepareResourceOrganizeRequest,
) -> Result<NativePrepareResourceOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_resources_at_home(&user_home, request)
}

fn prepare_resources_at_home(
    user_home: &Path,
    request: &NativePrepareResourceOrganizeRequest,
) -> Result<NativePrepareResourceOrganizeResult, AppError> {
    let library_root = user_home.join(".ageneat/library");
    // 扫描预检可在首次初始化前运行，缺少注册表时全部视为新资源。 / Scan preflight may run before initialization; a missing registry means every resource is new.
    let registry = read_registry_or_empty(&library_root.join("registry.json"))?;
    let mcps = request
        .mcps
        .iter()
        .map(|candidate| prepare_mcp_candidate(user_home, candidate))
        .collect::<Result<Vec<_>, _>>()?;
    let plugins = request
        .plugins
        .iter()
        .map(|candidate| prepare_plugin_candidate(user_home, candidate))
        .collect::<Result<Vec<_>, _>>()?;
    let api_keys = request
        .api_keys
        .iter()
        .map(|candidate| prepare_api_key_candidate(user_home, candidate))
        .collect::<Result<Vec<_>, _>>()?;
    let mut conflicts = Vec::new();
    for candidate in &mcps {
        if let Some(checksum) =
            existing_resource_checksum(&library_root, &registry, &candidate.resource_id)?
        {
            if checksum != candidate.checksum {
                conflicts.push(NativeResourceConflict {
                    candidate_key: mcp_candidate_key(&candidate.candidate),
                    existing_checksum: Some(checksum),
                    existing_name: candidate.candidate.name.clone(),
                    existing_path: library_resource_path(&registry, &candidate.resource_id)
                        .map(|path| format!(".ageneat/library/{path}"))
                        .unwrap_or_else(|| {
                            format!(
                                ".ageneat/library/{}",
                                mcp_library_path(&candidate.resource_id)
                            )
                        }),
                    existing_reveal_path: user_home
                        .join(".ageneat/library")
                        .join(
                            library_resource_path(&registry, &candidate.resource_id)
                                .unwrap_or_else(|| mcp_library_path(&candidate.resource_id)),
                        )
                        .to_string_lossy()
                        .into_owned(),
                    existing_source: "Ageneat library".to_owned(),
                    candidate_reveal_path: user_home
                        .join(&candidate.candidate.original_path)
                        .to_string_lossy()
                        .into_owned(),
                    kind: "mcp".to_owned(),
                    name: candidate.candidate.name.clone(),
                });
            }
        }
    }
    Ok(NativePrepareResourceOrganizeResult {
        api_keys,
        conflicts,
        mcps,
        plugins,
    })
}

pub fn organize_resources(
    request: &NativeResourceOrganizeRequest,
) -> Result<NativeResourceOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    organize_resources_at_home(&user_home, request)
}

fn organize_resources_at_home(
    user_home: &Path,
    request: &NativeResourceOrganizeRequest,
) -> Result<NativeResourceOrganizeResult, AppError> {
    if !is_safe_backup_id(&request.backup_id) {
        return Err(AppError::invalid_request());
    }
    let recomputed = prepare_resources_at_home(
        user_home,
        &NativePrepareResourceOrganizeRequest {
            api_keys: request.api_keys.clone(),
            mcps: request.mcps.clone(),
            plugins: request.plugins.clone(),
        },
    )?;
    if !resource_preparations_match(&recomputed, &request.prepared) {
        return Err(AppError::precondition_failed());
    }
    let decisions = resource_decisions_by_key(&request.decisions, &recomputed.conflicts)?;
    let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
    let manifest = read_backup_manifest(&backup_root, &request.backup_id)?;
    if !recomputed.mcps.is_empty() {
        ensure_resource_backup_entry(&manifest, "claudeCli", ".claude.json", BackupModule::Mcp)?;
    }
    if !recomputed.plugins.is_empty() {
        ensure_resource_backup_entry(
            &manifest,
            "claudeCli",
            ".claude/settings.json",
            BackupModule::Plugin,
        )?;
    }

    let library_root = user_home.join(".ageneat/library");
    let registry_path = library_root.join("registry.json");
    let mut registry = read_registry(&registry_path)?;
    let mut organized_mcps = Vec::new();
    let mut organized_plugins = Vec::new();
    let mut mcp_names_to_disable = Vec::new();
    let mut plugin_ids_to_disable = Vec::new();

    for candidate in &recomputed.mcps {
        let key = mcp_candidate_key(&candidate.candidate);
        let decision = decisions.get(key.as_str());
        if matches!(
            decision.map(|value| value.resolution),
            Some(ResourceConflictResolution::Remove)
        ) {
            mcp_names_to_disable.push(candidate.candidate.name.clone());
            organized_mcps.push(OrganizedMcp {
                action: "remove".to_owned(),
                agent_id: candidate.candidate.agent_id.clone(),
                name: candidate.candidate.name.clone(),
                resource_id: candidate.resource_id.clone(),
                user_state: "disabled".to_owned(),
            });
            continue;
        }
        let resource_id = resolved_mcp_resource_id(candidate, decisions.get(key.as_str()))?;
        if should_write_resource(
            &library_root,
            &registry,
            &resource_id,
            &candidate.checksum,
            decisions.get(key.as_str()),
        )? {
            write_mcp_resource(&library_root, &resource_id, candidate)?;
            update_resource_registry(
                &mut registry,
                &resource_id,
                "mcp",
                &mcp_library_path(&resource_id),
                "",
                serde_json::json!({ "transport": candidate.transport }),
            )?;
        }
        mcp_names_to_disable.push(candidate.candidate.name.clone());
        organized_mcps.push(OrganizedMcp {
            action: "userScopeDisable".to_owned(),
            agent_id: candidate.candidate.agent_id.clone(),
            name: candidate.candidate.name.clone(),
            resource_id,
            user_state: "disabled".to_owned(),
        });
    }
    for candidate in &recomputed.plugins {
        // Plugin 定义变化自动以 Agent 最新版本更新，不进入用户冲突选择。 / Plugin definition changes automatically update from the latest Agent version without user conflict selection.
        let resource_id = candidate.resource_id.clone();
        let existing_checksum =
            existing_resource_checksum(&library_root, &registry, &candidate.resource_id)?;
        let needs_update =
            matches!(&existing_checksum, Some(checksum) if checksum != &candidate.checksum);
        let needs_register = existing_checksum.is_none();
        if needs_register || needs_update {
            write_plugin_resource(&library_root, &resource_id, candidate)?;
            update_resource_registry(
                &mut registry,
                &resource_id,
                "plugin",
                &plugin_library_path(&resource_id),
                "",
                serde_json::json!({}),
            )?;
        }
        // 新 Plugin 即使原先为空禁用，也写入 false 以统一用户级禁用状态。 / New plugins write false even when absent so user-scope disabling has one canonical form.
        if candidate.user_enabled || needs_register {
            plugin_ids_to_disable.push(candidate.candidate.identifier.clone());
        }
        if needs_register || needs_update || candidate.user_enabled {
            let action = if needs_update && candidate.user_enabled {
                "updateAndDisable"
            } else if needs_update {
                "update"
            } else {
                "userScopeDisable"
            };
            organized_plugins.push(OrganizedPlugin {
                action: action.to_owned(),
                agent_id: candidate.candidate.agent_id.clone(),
                name: candidate.candidate.name.clone(),
                resource_id,
                user_state: "disabled".to_owned(),
            });
        }
    }
    registry["updatedAt"] =
        serde_json::Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
    replace_file_atomically(
        &registry_path,
        &serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?,
    )?;
    let organized_api_keys = collect_api_keys(user_home, &recomputed.api_keys)?;
    disable_mcp_entries(user_home, &mcp_names_to_disable)?;
    disable_plugin_entries(user_home, &plugin_ids_to_disable)?;
    Ok(NativeResourceOrganizeResult {
        api_keys: organized_api_keys,
        mcps: organized_mcps,
        plugins: organized_plugins,
    })
}

fn prepare_mcp_candidate(
    user_home: &Path,
    candidate: &NativeMcpOrganizeCandidate,
) -> Result<PreparedMcpCandidate, AppError> {
    if candidate.agent_id != "claudeCli"
        || candidate.original_path != ".claude.json"
        || !is_safe_resource_name(&candidate.name)
    {
        return Err(AppError::invalid_request());
    }
    let config = read_json_object(&user_home.join(&candidate.original_path))?;
    let definition = config
        .get("mcpServers")
        .and_then(serde_json::Value::as_object)
        .and_then(|servers| servers.get(&candidate.name))
        .cloned()
        .ok_or_else(AppError::precondition_failed)?;
    let transport = mcp_transport(&definition)?;
    let checksum = json_checksum(&definition)?;
    let library_root = user_home.join(".ageneat/library");
    let registry = read_registry_or_empty(&library_root.join("registry.json"))?;
    let resource_id = mcp_resource_id(&candidate.name, &transport);
    let library_status =
        if existing_resource_checksum(&library_root, &registry, &resource_id)?.is_some() {
            "existing"
        } else {
            "new"
        };
    Ok(PreparedMcpCandidate {
        candidate: candidate.clone(),
        checksum,
        library_status: library_status.to_owned(),
        resource_id,
        transport,
    })
}

fn prepare_plugin_candidate(
    user_home: &Path,
    candidate: &NativePluginOrganizeCandidate,
) -> Result<PreparedPluginCandidate, AppError> {
    if candidate.agent_id != "claudeCli"
        || candidate.settings_path != ".claude/settings.json"
        || !is_safe_relative_path(&candidate.original_path)
        || !candidate.original_path.starts_with(".claude/plugins/")
        || !is_safe_resource_name(&candidate.name)
    {
        return Err(AppError::invalid_request());
    }
    let root = user_home.join(&candidate.original_path);
    let manifest = read_optional_json_object(&root.join(".claude-plugin/plugin.json"))?;
    let catalog = plugin_catalog(&root)?;
    // 无 manifest 不等于无效 Plugin；安装登记提供身份，实体组件提供可分析能力。 / A missing manifest is valid when registry identity and package components exist.
    if !plugin_catalog_has_components(&catalog) {
        return Err(AppError::precondition_failed());
    }
    let checksum = json_checksum(
        &serde_json::json!({ "identifier": candidate.identifier, "manifest": manifest, "catalog": catalog }),
    )?;
    let settings = read_json_object(&user_home.join(&candidate.settings_path))?;
    let user_enabled = settings
        .get("enabledPlugins")
        .and_then(serde_json::Value::as_object)
        .and_then(|enabled| enabled.get(&candidate.identifier))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let library_root = user_home.join(".ageneat/library");
    let registry = read_registry_or_empty(&library_root.join("registry.json"))?;
    let resource_id = plugin_resource_id(&candidate.name);
    let existing_checksum = existing_resource_checksum(&library_root, &registry, &resource_id)?;
    let library_status = if existing_checksum.is_some() {
        "existing"
    } else {
        "new"
    };
    let library_action = match existing_checksum {
        None => "register",
        Some(existing) if existing == checksum => "upToDate",
        Some(_) => "update",
    };
    Ok(PreparedPluginCandidate {
        candidate: candidate.clone(),
        checksum,
        library_action: library_action.to_owned(),
        library_status: library_status.to_owned(),
        resource_id,
        user_enabled,
    })
}

fn prepare_api_key_candidate(
    user_home: &Path,
    candidate: &NativeApiKeyOrganizeCandidate,
) -> Result<PreparedApiKeyCandidate, AppError> {
    if candidate.agent_id != "claudeCli"
        || candidate.original_path != ".claude/settings.json"
        || !is_safe_resource_name(&candidate.key_name)
    {
        return Err(AppError::invalid_request());
    }
    let config = read_json_object(&user_home.join(&candidate.original_path))?;
    let value = config
        .get("env")
        .and_then(serde_json::Value::as_object)
        .and_then(|env| env.get(&candidate.key_name))
        .and_then(serde_json::Value::as_str)
        .ok_or_else(AppError::precondition_failed)?;
    let api_registry_path = user_home.join(".ageneat/secrets/api-registry.json");
    let library_status = api_key_registered(&api_registry_path, value)?;
    Ok(PreparedApiKeyCandidate {
        candidate: candidate.clone(),
        masked_value: mask_api_key(value),
        library_status,
    })
}

fn resource_preparations_match(
    left: &NativePrepareResourceOrganizeResult,
    right: &NativePrepareResourceOrganizeResult,
) -> bool {
    left.mcps
        .iter()
        .map(|item| (&item.candidate.name, &item.checksum, &item.resource_id))
        .eq(right
            .mcps
            .iter()
            .map(|item| (&item.candidate.name, &item.checksum, &item.resource_id)))
        && left
            .plugins
            .iter()
            .map(|item| {
                (
                    &item.candidate.original_path,
                    &item.checksum,
                    &item.resource_id,
                )
            })
            .eq(right.plugins.iter().map(|item| {
                (
                    &item.candidate.original_path,
                    &item.checksum,
                    &item.resource_id,
                )
            }))
        && left
            .api_keys
            .iter()
            .map(|item| (&item.candidate.key_name, &item.masked_value))
            .eq(right
                .api_keys
                .iter()
                .map(|item| (&item.candidate.key_name, &item.masked_value)))
}

fn resource_decisions_by_key<'a>(
    decisions: &'a [ResourceConflictDecision],
    conflicts: &[NativeResourceConflict],
) -> Result<BTreeMap<&'a str, &'a ResourceConflictDecision>, AppError> {
    let by_key = decisions
        .iter()
        .map(|decision| (decision.candidate_key.as_str(), decision))
        .collect::<BTreeMap<_, _>>();
    if by_key.len() != decisions.len()
        || decisions.iter().any(|decision| {
            !conflicts
                .iter()
                .any(|conflict| conflict.candidate_key == decision.candidate_key)
        })
    {
        return Err(AppError::invalid_request());
    }
    Ok(by_key)
}

fn ensure_resource_backup_entry(
    manifest: &BackupManifest,
    agent_id: &str,
    original_path: &str,
    module: BackupModule,
) -> Result<(), AppError> {
    manifest
        .entries
        .iter()
        .any(|entry| {
            entry.agent_id == agent_id
                && entry.original_path == original_path
                && entry.modules.contains(&module)
                && entry.planned_operation == BackupPlannedOperation::Modify
        })
        .then_some(())
        .ok_or_else(AppError::precondition_failed)
}

fn existing_resource_checksum(
    library_root: &Path,
    registry: &serde_json::Value,
    resource_id: &str,
) -> Result<Option<String>, AppError> {
    let Some(path) = registry
        .get("entries")
        .and_then(serde_json::Value::as_object)
        .and_then(|entries| entries.get(resource_id))
        .and_then(|entry| entry.get("path"))
        .and_then(serde_json::Value::as_str)
    else {
        return Ok(None);
    };
    let metadata = read_json_object(&library_root.join(path).join("resource-meta.json"))?;
    Ok(metadata
        .get("spec")
        .and_then(|spec| spec.get("definitionChecksum"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned))
}

fn should_write_resource(
    library_root: &Path,
    registry: &serde_json::Value,
    resource_id: &str,
    checksum: &str,
    decision: Option<&&ResourceConflictDecision>,
) -> Result<bool, AppError> {
    match existing_resource_checksum(library_root, registry, resource_id)? {
        None => Ok(true),
        Some(existing) if existing == checksum => Ok(false),
        Some(_) => match decision.map(|item| item.resolution) {
            Some(ResourceConflictResolution::Replace) | Some(ResourceConflictResolution::New) => {
                Ok(true)
            }
            Some(ResourceConflictResolution::Remove) => Ok(false),
            None => Err(AppError::precondition_failed()),
        },
    }
}

fn resolved_mcp_resource_id(
    candidate: &PreparedMcpCandidate,
    decision: Option<&&ResourceConflictDecision>,
) -> Result<String, AppError> {
    match decision.map(|item| item.resolution) {
        Some(ResourceConflictResolution::New) => decision
            .and_then(|item| item.new_name.as_deref())
            .filter(|name| is_safe_resource_name(name))
            .map(|name| {
                mcp_resource_id(
                    &format!("{}-{name}", candidate.candidate.name),
                    &candidate.transport,
                )
            })
            .ok_or_else(AppError::invalid_request),
        _ => Ok(candidate.resource_id.clone()),
    }
}

fn write_mcp_resource(
    library_root: &Path,
    resource_id: &str,
    candidate: &PreparedMcpCandidate,
) -> Result<(), AppError> {
    let path = library_root.join(mcp_library_path(resource_id));
    fs::create_dir_all(&path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &path, &error))?;
    let source = read_json_object(
        &library_root
            .parent()
            .ok_or_else(AppError::operation_failed)?
            .parent()
            .ok_or_else(AppError::operation_failed)?
            .join(&candidate.candidate.original_path),
    )?;
    let definition = source
        .get("mcpServers")
        .and_then(serde_json::Value::as_object)
        .and_then(|servers| servers.get(&candidate.candidate.name))
        .cloned()
        .ok_or_else(AppError::precondition_failed)?;
    let metadata = serde_json::json!({ "schemaVersion": DATA_SCHEMA_VERSION, "resourceId": resource_id, "type": "mcp", "description": definition.get("description").and_then(serde_json::Value::as_str).unwrap_or(""), "importOrigin": "native", "source": { "observedPath": candidate.candidate.original_path, "discoveredBy": candidate.candidate.agent_id }, "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true), "spec": { "definitionChecksum": candidate.checksum, "connection": definition } });
    replace_file_atomically(
        &path.join("resource-meta.json"),
        &serde_json::to_vec_pretty(&metadata).map_err(|_| AppError::operation_failed())?,
    )?;
    replace_file_atomically(
        &path.join("catalog.json"),
        b"{\n  \"tools\": [],\n  \"prompts\": [],\n  \"resources\": []\n}\n",
    )
}

fn write_plugin_resource(
    library_root: &Path,
    resource_id: &str,
    candidate: &PreparedPluginCandidate,
) -> Result<(), AppError> {
    let path = library_root.join(plugin_library_path(resource_id));
    fs::create_dir_all(&path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &path, &error))?;
    let user_home = library_root
        .parent()
        .ok_or_else(AppError::operation_failed)?
        .parent()
        .ok_or_else(AppError::operation_failed)?;
    let root = user_home.join(&candidate.candidate.original_path);
    let manifest = read_optional_json_object(&root.join(".claude-plugin/plugin.json"))?;
    let catalog = plugin_catalog(&root)?;
    let manifest_status = if manifest.is_some() {
        "present"
    } else {
        "missing"
    };
    let description = manifest
        .as_ref()
        .and_then(|value| value.get("description"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let metadata = serde_json::json!({ "schemaVersion": DATA_SCHEMA_VERSION, "resourceId": resource_id, "type": "plugin", "description": description, "importOrigin": "native", "source": { "observedPath": candidate.candidate.original_path, "discoveredBy": candidate.candidate.agent_id }, "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true), "spec": { "definitionChecksum": candidate.checksum, "identifier": candidate.candidate.identifier, "manifestStatus": manifest_status, "plugin": manifest } });
    replace_file_atomically(
        &path.join("resource-meta.json"),
        &serde_json::to_vec_pretty(&metadata).map_err(|_| AppError::operation_failed())?,
    )?;
    replace_file_atomically(
        &path.join("catalog.json"),
        &serde_json::to_vec_pretty(&catalog).map_err(|_| AppError::operation_failed())?,
    )
}

fn update_resource_registry(
    registry: &mut serde_json::Value,
    resource_id: &str,
    kind: &str,
    path: &str,
    description: &str,
    summary: serde_json::Value,
) -> Result<(), AppError> {
    let entries = registry
        .get_mut("entries")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(AppError::precondition_failed)?;
    entries.insert(resource_id.to_owned(), serde_json::json!({ "type": kind, "path": path, "description": description, "status": "active", "summary": summary }));
    Ok(())
}

fn disable_mcp_entries(user_home: &Path, names: &[String]) -> Result<(), AppError> {
    if names.is_empty() {
        return Ok(());
    }
    let path = user_home.join(".claude.json");
    let mut config = read_json_object(&path)?;
    let servers = config
        .get_mut("mcpServers")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(AppError::precondition_failed)?;
    for name in names {
        servers.remove(name);
    }
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&config).map_err(|_| AppError::operation_failed())?,
    )
}

fn disable_plugin_entries(user_home: &Path, identifiers: &[String]) -> Result<(), AppError> {
    if identifiers.is_empty() {
        return Ok(());
    }
    let path = user_home.join(".claude/settings.json");
    let mut config = read_json_object(&path)?;
    let enabled = config
        .as_object_mut()
        .ok_or_else(AppError::precondition_failed)?
        .entry("enabledPlugins")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or_else(AppError::precondition_failed)?;
    for identifier in identifiers {
        enabled.insert(identifier.clone(), serde_json::Value::Bool(false));
    }
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&config).map_err(|_| AppError::operation_failed())?,
    )
}

fn collect_api_keys(
    user_home: &Path,
    candidates: &[PreparedApiKeyCandidate],
) -> Result<Vec<OrganizedApiKey>, AppError> {
    if candidates.is_empty() {
        return Ok(Vec::new());
    }
    let path = user_home.join(".ageneat/secrets/api-registry.json");
    let parent = path.parent().ok_or_else(AppError::operation_failed)?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, parent, &error))?;
    let mut registry = if path.exists() {
        read_json_object(&path)?
    } else {
        serde_json::json!({ "schemaVersion": DATA_SCHEMA_VERSION, "entries": [] })
    };
    let entries = registry
        .get_mut("entries")
        .and_then(serde_json::Value::as_array_mut)
        .ok_or_else(AppError::precondition_failed)?;
    let mut organized = Vec::new();
    // 已登记密钥不在整理阶段重复收录或同步使用记录。 / Existing keys are neither re-collected nor usage-synced during organization.
    for candidate in candidates
        .iter()
        .filter(|candidate| candidate.library_status == "new")
    {
        let config = read_json_object(&user_home.join(&candidate.candidate.original_path))?;
        let environment = config
            .get("env")
            .and_then(serde_json::Value::as_object)
            .ok_or_else(AppError::precondition_failed)?;
        let value = environment
            .get(&candidate.candidate.key_name)
            .and_then(serde_json::Value::as_str)
            .ok_or_else(AppError::precondition_failed)?;
        let base_url = candidate
            .candidate
            .base_url_key
            .as_ref()
            .and_then(|key| environment.get(key))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned);
        // MVP 按明文值去重以合并跨 Agent 使用记录；前端结果始终只返回掩码。 / MVP deduplicates by plaintext value while UI results stay masked.
        let existing = entries
            .iter_mut()
            .find(|entry| entry.get("value").and_then(serde_json::Value::as_str) == Some(value));
        let entry = if let Some(entry) = existing {
            entry
        } else {
            let record_id = format!("api-key-{:06}", entries.len() + 1);
            entries
                .push(serde_json::json!({ "recordId": record_id, "value": value, "usages": [] }));
            entries.last_mut().ok_or_else(AppError::operation_failed)?
        };
        let record_id = entry
            .get("recordId")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let usages = entry
            .get_mut("usages")
            .and_then(serde_json::Value::as_array_mut)
            .ok_or_else(AppError::precondition_failed)?;
        let usage = serde_json::json!({ "scope": "global", "agentId": candidate.candidate.agent_id, "originalPath": candidate.candidate.original_path, "keyName": candidate.candidate.key_name, "baseUrl": base_url });
        if !usages.iter().any(|item| item == &usage) {
            usages.push(usage);
        }
        organized.push(OrganizedApiKey {
            base_url,
            key_name: candidate.candidate.key_name.clone(),
            masked_value: candidate.masked_value.clone(),
            record_id,
        });
    }
    registry["updatedAt"] =
        serde_json::Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
    replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(organized)
}

fn api_key_registered(path: &Path, value: &str) -> Result<String, AppError> {
    if !path.exists() {
        return Ok("new".to_owned());
    }
    let registry = read_json_object(path)?;
    let exists = registry
        .get("entries")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|entries| {
            entries
                .iter()
                .any(|entry| entry.get("value").and_then(serde_json::Value::as_str) == Some(value))
        });
    Ok(if exists { "existing" } else { "new" }.to_owned())
}

fn plugin_catalog(root: &Path) -> Result<serde_json::Value, AppError> {
    let mut files = Vec::new();
    collect_catalog_files(root, root, &mut files)?;
    let skills = files.iter().filter(|(path, _)| path.ends_with("/SKILL.md") || path == "SKILL.md").map(|(path, bytes)| serde_json::json!({ "path": path, "sizeBytes": bytes, "estimatedTokens": bytes / 4 })).collect::<Vec<_>>();
    let commands = files
        .iter()
        .filter(|(path, _)| path.starts_with("commands/") && path.ends_with(".md"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let agents = files
        .iter()
        .filter(|(path, _)| path.starts_with("agents/") && path.ends_with(".md"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let hooks = files
        .iter()
        .filter(|(path, _)| path.starts_with("hooks/"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let mcp_files = files
        .iter()
        .filter(|(path, _)| path.ends_with(".mcp.json"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let lsp_files = files
        .iter()
        .filter(|(path, _)| path.ends_with(".lsp.json"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let monitors = files
        .iter()
        .filter(|(path, _)| path == "monitors/monitors.json")
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let output_styles = files
        .iter()
        .filter(|(path, _)| path.starts_with("output-styles/") && path.ends_with(".md"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let themes = files
        .iter()
        .filter(|(path, _)| path.starts_with("themes/"))
        .map(|(path, _)| serde_json::json!({ "path": path }))
        .collect::<Vec<_>>();
    let executables = files
        .iter()
        .filter(|(path, _)| path.starts_with("bin/"))
        .map(|(path, bytes)| serde_json::json!({ "path": path, "sizeBytes": bytes }))
        .collect::<Vec<_>>();
    Ok(
        serde_json::json!({ "skills": skills, "mcpServers": mcp_files, "lspServers": lsp_files, "hooks": hooks, "commands": commands, "agents": agents, "monitors": monitors, "outputStyles": output_styles, "themes": themes, "executables": executables }),
    )
}

fn collect_catalog_files(
    root: &Path,
    directory: &Path,
    files: &mut Vec<(String, u64)>,
) -> Result<(), AppError> {
    for entry in fs::read_dir(directory).map_err(|_| AppError::precondition_failed())? {
        let entry = entry.map_err(|_| AppError::precondition_failed())?;
        let path = entry.path();
        let metadata = fs::symlink_metadata(&path).map_err(|_| AppError::precondition_failed())?;
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            collect_catalog_files(root, &path, files)?;
            continue;
        }
        if metadata.is_file() {
            let relative = path
                .strip_prefix(root)
                .map_err(|_| AppError::precondition_failed())?
                .to_string_lossy()
                .replace('\\', "/");
            files.push((relative, metadata.len()));
        }
    }
    Ok(())
}

fn read_json_object(path: &Path) -> Result<serde_json::Value, AppError> {
    let value: serde_json::Value = serde_json::from_slice(&fs::read(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::precondition_failed()
        } else {
            AppError::filesystem(FilesystemOperation::Read, path, &error)
        }
    })?)
    .map_err(|_| AppError::precondition_failed())?;
    value
        .is_object()
        .then_some(value)
        .ok_or_else(AppError::precondition_failed)
}

fn read_optional_json_object(path: &Path) -> Result<Option<serde_json::Value>, AppError> {
    if !path.exists() {
        return Ok(None);
    }
    read_json_object(path).map(Some)
}

fn plugin_catalog_has_components(catalog: &serde_json::Value) -> bool {
    [
        "skills",
        "mcpServers",
        "lspServers",
        "hooks",
        "commands",
        "agents",
        "monitors",
        "outputStyles",
        "themes",
        "executables",
    ]
    .iter()
    .any(|key| {
        catalog
            .get(key)
            .and_then(serde_json::Value::as_array)
            .is_some_and(|entries| !entries.is_empty())
    })
}

fn json_checksum(value: &serde_json::Value) -> Result<String, AppError> {
    serde_json::to_vec(value)
        .map(|bytes| sha256(&bytes))
        .map_err(|_| AppError::operation_failed())
}
fn mcp_transport(value: &serde_json::Value) -> Result<String, AppError> {
    let object = value
        .as_object()
        .ok_or_else(AppError::precondition_failed)?;
    if object
        .get("command")
        .and_then(serde_json::Value::as_str)
        .is_some()
    {
        Ok("stdio".to_owned())
    } else if object
        .get("url")
        .and_then(serde_json::Value::as_str)
        .is_some()
    {
        Ok("streamableHttp".to_owned())
    } else {
        Err(AppError::precondition_failed())
    }
}
fn is_safe_resource_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value.bytes().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, b'-' | b'_' | b'.' | b'@')
        })
}
fn resource_slug(value: &str) -> String {
    value
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_owned()
}
fn mcp_resource_id(name: &str, _transport: &str) -> String {
    // MCP 身份只由名称确定，传输或认证参数变化必须进入冲突确认。 / MCP identity is name-based so transport or auth changes require conflict review.
    format!("mcp/{}", resource_slug(name))
}
fn plugin_resource_id(name: &str) -> String {
    format!("plugin/claude-cli/{}", resource_slug(name))
}
fn mcp_library_path(resource_id: &str) -> String {
    format!("mcp/{}", resource_id.trim_start_matches("mcp/"))
}
fn plugin_library_path(resource_id: &str) -> String {
    format!(
        "plugins/claude-cli/{}",
        resource_id.rsplit('/').next().unwrap_or_default()
    )
}
fn mcp_candidate_key(candidate: &NativeMcpOrganizeCandidate) -> String {
    format!("mcp:{}:{}", candidate.original_path, candidate.name)
}
fn mask_api_key(value: &str) -> String {
    let characters = value.chars().collect::<Vec<_>>();
    if characters.len() <= 4 {
        return "•".repeat(characters.len());
    }

    // 仅返回掩码，首尾各保留最多四字符以与扫描详情一致；明文不会进入前端。 / Return only a mask, keeping up to four leading and trailing characters to match scan details; the plaintext never reaches the frontend.
    let visible_length = usize::min(4, (characters.len() - 1) / 2);
    let hidden_length = characters.len() - (visible_length * 2);
    format!(
        "{}{}{}",
        characters[..visible_length].iter().collect::<String>(),
        "•".repeat(hidden_length),
        characters[characters.len() - visible_length..]
            .iter()
            .collect::<String>()
    )
}

fn current_user_home() -> Result<PathBuf, AppError> {
    let variable = if cfg!(target_os = "windows") {
        "USERPROFILE"
    } else {
        "HOME"
    };
    env::var_os(variable)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or_else(AppError::scan_failed)
}

#[cfg(test)]
mod tests {
    use super::{
        apply_new_instruction_at_home, complete_initialization_at_home, create_user_backup_at_home,
        get_initialization_status_at_home, initialize_ageneat_data_at_home, is_command_name_safe,
        operation_accepts_node_type, organize_instructions_at_home, organize_resources_at_home,
        organize_skills_at_home, prepare_instructions_at_home, prepare_new_instruction_at_home,
        prepare_resources_at_home, prepare_skills_at_home,
        recover_interrupted_initialization_at_home, resolve_local_file_at_home,
        restore_backup_at_home, scan_files_at_home, scan_shared_skills_at_home,
        set_initialization_status_at_home, PlatformCommandResolver, MAX_TEXT_FILE_BYTES,
    };
    use crate::models::backup::{
        AgentBackupPlan, BackupEntryType, BackupModule, BackupPlanEntry, BackupPlannedOperation,
        NativeBackupRequest, NativeRestoreBackupRequest,
    };
    use crate::models::initialization::{
        InitializationStage, NativeSetInitializationStatusRequest,
    };
    use crate::models::instruction_organize::{
        InstructionOrganizeSource, InstructionSourceType, NativeInstructionOrganizeRequest,
        NativePrepareInstructionOrganizeRequest,
    };
    use crate::models::local_file_action::{LocalFileBoundary, LocalFileReference};
    use crate::models::new_instruction::{
        NativeApplyNewInstructionRequest, NativeApplyNewInstructionTarget,
        NativePrepareNewInstructionRequest, NewInstructionTarget,
    };
    use crate::models::resource_organize::{
        NativeApiKeyOrganizeCandidate, NativeMcpOrganizeCandidate, NativePluginOrganizeCandidate,
        NativePrepareResourceOrganizeRequest, NativeResourceOrganizeRequest,
    };
    use crate::models::scan_result::SupportedPlatform;
    use crate::models::skill_organize::{
        NativeOrganizeSkillsRequest, NativePrepareSkillOrganizeRequest,
        NativeSkillOrganizeCandidate,
    };
    use std::collections::BTreeSet;
    use std::ffi::OsString;
    use std::fs;

    #[test]
    fn writes_only_the_selected_claude_main_instruction() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-new-instruction-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let claude_root = temporary_home.join(".claude");
        fs::create_dir_all(claude_root.join("rules")).expect("应创建 Claude 目录");
        fs::write(claude_root.join("CLAUDE.md"), "原始主提示词").expect("应写入主提示词");
        fs::write(claude_root.join("rules/keep.md"), "保留规则").expect("应写入规则");
        let target = NewInstructionTarget {
            agent_id: "claudeCli".to_owned(),
            file_name: "CLAUDE.md".to_owned(),
            original_path: ".claude/CLAUDE.md".to_owned(),
        };
        let prepared = prepare_new_instruction_at_home(
            &temporary_home,
            &NativePrepareNewInstructionRequest {
                targets: vec![target],
            },
        )
        .expect("应预检新提示词");
        assert_eq!(prepared.targets[0].current_estimated_tokens, 5);
        apply_new_instruction_at_home(
            &temporary_home,
            &NativeApplyNewInstructionRequest {
                content: "新的最小提示词".to_owned(),
                targets: vec![NativeApplyNewInstructionTarget {
                    agent_id: "claudeCli".to_owned(),
                    expected_checksum: prepared.targets[0].current_checksum.clone(),
                    file_name: "CLAUDE.md".to_owned(),
                    original_path: ".claude/CLAUDE.md".to_owned(),
                }],
            },
        )
        .expect("应写入新提示词");
        assert_eq!(
            fs::read_to_string(claude_root.join("CLAUDE.md")).expect("应读取主提示词"),
            "新的最小提示词"
        );
        assert_eq!(
            fs::read_to_string(claude_root.join("rules/keep.md")).expect("应读取规则"),
            "保留规则"
        );
        fs::remove_dir_all(temporary_home).expect("应清理临时目录");
    }

    #[test]
    fn registers_resources_then_disables_only_their_native_entries() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-resource-organize-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let plugin_root = temporary_home.join(".claude/plugins/cache/market/example");
        let manifestless_plugin_root =
            temporary_home.join(".claude/plugins/cache/official/session-report/abc123");
        fs::create_dir_all(plugin_root.join(".claude-plugin")).expect("应创建 Plugin 目录");
        fs::write(
            plugin_root.join(".claude-plugin/plugin.json"),
            r#"{"name":"example","description":"Example plugin"}"#,
        )
        .expect("应写入 Plugin 清单");
        fs::create_dir_all(plugin_root.join("skills/example")).expect("应创建 Plugin Skill 目录");
        fs::write(
            plugin_root.join("skills/example/SKILL.md"),
            "# Example skill\n",
        )
        .expect("应写入 Plugin Skill");
        fs::create_dir_all(manifestless_plugin_root.join("skills/session-report"))
            .expect("应创建无 manifest Plugin 目录");
        fs::write(
            manifestless_plugin_root.join("skills/session-report/SKILL.md"),
            "---\nname: session-report\n---\n# Session report\n",
        )
        .expect("应写入无 manifest Plugin Skill");
        fs::create_dir_all(temporary_home.join(".claude")).expect("应创建 Claude 目录");
        fs::write(
            temporary_home.join(".claude.json"),
            r#"{"mcpServers":{"github":{"command":"github-mcp","args":["serve"]}}}"#,
        )
        .expect("应写入 MCP 配置");
        fs::write(
            temporary_home.join(".claude/settings.json"),
            r#"{"enabledPlugins":{"example@market":true,"session-report@official":false},"env":{"ANTHROPIC_AUTH_TOKEN":"sk-test-secret","ANTHROPIC_BASE_URL":"https://api.example.test"}}"#,
        )
        .expect("应写入设置");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

        let preparation_request = NativePrepareResourceOrganizeRequest {
            api_keys: vec![NativeApiKeyOrganizeCandidate {
                agent_id: "claudeCli".to_owned(),
                base_url_key: Some("ANTHROPIC_BASE_URL".to_owned()),
                key_name: "ANTHROPIC_AUTH_TOKEN".to_owned(),
                original_path: ".claude/settings.json".to_owned(),
            }],
            mcps: vec![NativeMcpOrganizeCandidate {
                agent_id: "claudeCli".to_owned(),
                name: "github".to_owned(),
                original_path: ".claude.json".to_owned(),
            }],
            plugins: vec![
                NativePluginOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    identifier: "example@market".to_owned(),
                    name: "example".to_owned(),
                    original_path: ".claude/plugins/cache/market/example".to_owned(),
                    settings_path: ".claude/settings.json".to_owned(),
                },
                NativePluginOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    identifier: "session-report@official".to_owned(),
                    name: "session-report".to_owned(),
                    original_path: ".claude/plugins/cache/official/session-report/abc123"
                        .to_owned(),
                    settings_path: ".claude/settings.json".to_owned(),
                },
            ],
        };
        let preparation = prepare_resources_at_home(&temporary_home, &preparation_request)
            .expect("应完成资源预检");
        assert!(preparation.conflicts.is_empty());
        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "claudeCli".to_owned(),
                    entries: vec![
                        BackupPlanEntry {
                            expected_entry_type: Some(BackupEntryType::File),
                            modules: vec![BackupModule::Mcp],
                            original_path: ".claude.json".to_owned(),
                            planned_operation: BackupPlannedOperation::Modify,
                        },
                        BackupPlanEntry {
                            expected_entry_type: Some(BackupEntryType::File),
                            modules: vec![BackupModule::Plugin],
                            original_path: ".claude/settings.json".to_owned(),
                            planned_operation: BackupPlannedOperation::Modify,
                        },
                    ],
                }],
            },
        )
        .expect("应创建资源备份");
        let result = organize_resources_at_home(
            &temporary_home,
            &NativeResourceOrganizeRequest {
                api_keys: preparation_request.api_keys,
                backup_id: backup.backup_id,
                decisions: vec![],
                mcps: preparation_request.mcps,
                plugins: preparation_request.plugins,
                prepared: preparation,
            },
        )
        .expect("应入库资源");

        assert_eq!(result.mcps.len(), 1);
        assert_eq!(result.plugins.len(), 2);
        assert!(result
            .plugins
            .iter()
            .all(|plugin| plugin.action == "userScopeDisable"));
        assert_eq!(result.api_keys[0].masked_value, "sk-t••••••cret");
        let mcp_config: serde_json::Value = serde_json::from_slice(
            &fs::read(temporary_home.join(".claude.json")).expect("应读取更新后的 MCP 配置"),
        )
        .expect("MCP 配置应为 JSON");
        assert!(mcp_config["mcpServers"]["github"].is_null());
        let settings: serde_json::Value = serde_json::from_slice(
            &fs::read(temporary_home.join(".claude/settings.json")).expect("应读取更新后的设置"),
        )
        .expect("设置应为 JSON");
        assert_eq!(settings["enabledPlugins"]["example@market"], false);
        assert_eq!(settings["enabledPlugins"]["session-report@official"], false);
        assert_eq!(settings["env"]["ANTHROPIC_AUTH_TOKEN"], "sk-test-secret");
        let unchanged_plugin = prepare_resources_at_home(
            &temporary_home,
            &NativePrepareResourceOrganizeRequest {
                api_keys: vec![],
                mcps: vec![],
                plugins: vec![NativePluginOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    identifier: "example@market".to_owned(),
                    name: "example".to_owned(),
                    original_path: ".claude/plugins/cache/market/example".to_owned(),
                    settings_path: ".claude/settings.json".to_owned(),
                }],
            },
        )
        .expect("已禁用的既有 Plugin 应可预检");
        assert!(unchanged_plugin.conflicts.is_empty());
        assert_eq!(unchanged_plugin.plugins[0].library_action, "upToDate");
        assert!(!unchanged_plugin.plugins[0].user_enabled);
        fs::write(
            plugin_root.join("skills/example/SKILL.md"),
            "# Changed plugin skill\n",
        )
        .expect("应修改 Plugin 定义");
        let updated_plugin = prepare_resources_at_home(
            &temporary_home,
            &NativePrepareResourceOrganizeRequest {
                api_keys: vec![],
                mcps: vec![],
                plugins: vec![NativePluginOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    identifier: "example@market".to_owned(),
                    name: "example".to_owned(),
                    original_path: ".claude/plugins/cache/market/example".to_owned(),
                    settings_path: ".claude/settings.json".to_owned(),
                }],
            },
        )
        .expect("变化后的 Plugin 应可预检");
        assert!(
            updated_plugin.conflicts.is_empty(),
            "Plugin 变化应自动更新而非冲突"
        );
        assert_eq!(updated_plugin.plugins[0].library_action, "update");
        let existing_key = prepare_resources_at_home(
            &temporary_home,
            &NativePrepareResourceOrganizeRequest {
                api_keys: vec![NativeApiKeyOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    base_url_key: Some("ANTHROPIC_BASE_URL".to_owned()),
                    key_name: "ANTHROPIC_AUTH_TOKEN".to_owned(),
                    original_path: ".claude/settings.json".to_owned(),
                }],
                mcps: vec![],
                plugins: vec![],
            },
        )
        .expect("既有 API Key 应可预检");
        assert_eq!(existing_key.api_keys[0].library_status, "existing");
        assert!(temporary_home
            .join(".ageneat/library/mcp/github/resource-meta.json")
            .is_file());
        assert!(temporary_home
            .join(".ageneat/library/plugins/claude-cli/example/catalog.json")
            .is_file());
        let manifestless_metadata: serde_json::Value = serde_json::from_slice(
            &fs::read(
                temporary_home
                    .join(".ageneat/library/plugins/claude-cli/session-report/resource-meta.json"),
            )
            .expect("应读取无 manifest Plugin 元数据"),
        )
        .expect("无 manifest Plugin 元数据应为 JSON");
        assert_eq!(manifestless_metadata["spec"]["manifestStatus"], "missing");
        fs::write(
            temporary_home.join(".claude.json"),
            r#"{"mcpServers":{"github":{"url":"https://mcp.example.test"}}}"#,
        )
        .expect("应写入变更后的 MCP 配置");
        let changed_mcp = prepare_resources_at_home(
            &temporary_home,
            &NativePrepareResourceOrganizeRequest {
                api_keys: vec![],
                mcps: vec![NativeMcpOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    name: "github".to_owned(),
                    original_path: ".claude.json".to_owned(),
                }],
                plugins: vec![],
            },
        )
        .expect("变更后的 MCP 应可预检");
        assert_eq!(changed_mcp.conflicts.len(), 1, "同名但参数不同必须冲突");
        let keys: serde_json::Value = serde_json::from_slice(
            &fs::read(temporary_home.join(".ageneat/secrets/api-registry.json"))
                .expect("应读取密钥注册表"),
        )
        .expect("密钥注册表应为 JSON");
        assert_eq!(keys["entries"][0]["value"], "sk-test-secret");
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn imports_a_claude_skill_and_restores_its_original_directory() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-skill-organize-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let skill = temporary_home.join(".claude/skills/example-skill");
        fs::create_dir_all(&skill).expect("应创建 Skill");
        fs::write(
            skill.join("SKILL.md"),
            "---\nname: example-skill\ndescription: Example skill\n---\n# Skill\n",
        )
        .expect("应写入 Skill");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![NativeSkillOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    original_path: ".claude/skills/example-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                }],
            },
        )
        .expect("应完成 Skill 预检");
        assert!(preparation.conflicts.is_empty());
        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "claudeCli".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Directory),
                        modules: vec![BackupModule::Skill],
                        original_path: ".claude/skills/example-skill".to_owned(),
                        planned_operation: BackupPlannedOperation::Move,
                    }],
                }],
            },
        )
        .expect("应创建 Skill 备份");
        let result = organize_skills_at_home(
            &temporary_home,
            &NativeOrganizeSkillsRequest {
                backup_id: backup.backup_id.clone(),
                candidates: preparation.candidates,
                decisions: vec![],
            },
        )
        .expect("应入库 Skill");
        assert_eq!(result.skills.len(), 1);
        assert!(!skill.exists());
        assert!(temporary_home
            .join(".ageneat/library/skills/example-skill/SKILL.md")
            .is_file());
        restore_backup_at_home(
            &temporary_home,
            &NativeRestoreBackupRequest {
                backup_id: backup.backup_id.clone(),
                agent_id: Some("claudeCli".to_owned()),
            },
        )
        .expect("应恢复 Claude Skill 目录");
        assert!(skill.join("SKILL.md").is_file());
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[cfg(unix)]
    #[test]
    fn copies_an_unselected_agent_skill_and_keeps_its_source() {
        use std::os::unix::fs::symlink;

        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-skill-copy-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let source_skill = temporary_home.join("custom-skills/shared-skill");
        let claude_link = temporary_home.join(".claude/skills/shared-skill");
        fs::create_dir_all(&source_skill).expect("应创建自定义 Skill");
        fs::create_dir_all(claude_link.parent().expect("应创建 Claude Skill 目录"))
            .expect("应创建 Claude Skill 目录");
        fs::write(
            source_skill.join("SKILL.md"),
            "---\nname: shared-skill\ndescription: Shared skill\n---\n# Skill\n",
        )
        .expect("应写入 Pi Skill");
        symlink("../../custom-skills/shared-skill", &claude_link).expect("应创建 Claude 链接");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![NativeSkillOrganizeCandidate {
                    agent_id: "claudeCli".to_owned(),
                    original_path: ".claude/skills/shared-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Symlink,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                    remove_source: true,
                }],
            },
        )
        .expect("应预检目录外来源的 Skill");
        assert_eq!(
            preparation.candidates[0].source_mode,
            crate::models::skill_organize::SkillSourceMode::Copy
        );
        assert_eq!(preparation.candidates[0].entity_scope, "externalTarget");
        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "claudeCli".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Symlink),
                        modules: vec![BackupModule::Skill],
                        original_path: ".claude/skills/shared-skill".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    }],
                }],
            },
        )
        .expect("应创建软链接备份");
        organize_skills_at_home(
            &temporary_home,
            &NativeOrganizeSkillsRequest {
                backup_id: backup.backup_id.clone(),
                candidates: preparation.candidates,
                decisions: vec![],
            },
        )
        .expect("应复制入库");
        assert!(!claude_link.exists());
        assert!(source_skill.is_dir(), "未选择整理的外部来源不得被改动");
        assert!(temporary_home
            .join(".ageneat/library/skills/shared-skill")
            .is_dir());
        fs::write(
            temporary_home.join(".ageneat/library/skills/shared-skill/SKILL.md"),
            "---\nname: shared-skill\ndescription: Updated by user\n---\n# Updated\n",
        )
        .expect("用户可更新 Library Skill");
        restore_backup_at_home(
            &temporary_home,
            &NativeRestoreBackupRequest {
                backup_id: backup.backup_id,
                agent_id: Some("claudeCli".to_owned()),
            },
        )
        .expect("恢复软链接不应校验 Library Skill 版本");
        assert_eq!(
            fs::read_link(&claude_link).expect("应恢复为 Library 链接"),
            std::path::PathBuf::from("../../.ageneat/library/skills/shared-skill")
        );
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[cfg(unix)]
    #[test]
    fn classifies_a_link_target_in_the_scanned_entity_batch() {
        use std::os::unix::fs::symlink;

        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-scanned-link-target-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let shared_skill = temporary_home.join(".agents/skills/shared-skill");
        let claude_link = temporary_home.join(".claude/skills/shared-skill");
        fs::create_dir_all(&shared_skill).expect("应创建共享 Skill");
        fs::create_dir_all(claude_link.parent().expect("应创建 Claude Skill 目录"))
            .expect("应创建 Claude Skill 目录");
        fs::write(
            shared_skill.join("SKILL.md"),
            "---\nname: shared-skill\ndescription: Shared skill\n---\n# Skill\n",
        )
        .expect("应写入共享 Skill");
        symlink("../../.agents/skills/shared-skill", &claude_link).expect("应创建 Claude 链接");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![
                    NativeSkillOrganizeCandidate {
                        agent_id: "claudeCli".to_owned(),
                        original_path: ".claude/skills/shared-skill".to_owned(),
                        expected_entry_type: BackupEntryType::Symlink,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                        remove_source: true,
                    },
                    NativeSkillOrganizeCandidate {
                        agent_id: "agentsSharedSkills".to_owned(),
                        original_path: ".agents/skills/shared-skill".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                        remove_source: true,
                    },
                ],
            },
        )
        .expect("应预检扫描内链接 Target");

        assert!(preparation
            .candidates
            .iter()
            .any(
                |candidate| candidate.expected_entry_type == BackupEntryType::Directory
                    && candidate.entity_scope == "source"
            ));
        assert!(preparation
            .candidates
            .iter()
            .any(
                |candidate| candidate.expected_entry_type == BackupEntryType::Symlink
                    && candidate.entity_scope == "scannedTarget"
            ));
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn moves_shared_skill_to_library_and_keeps_custom_copy_source() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-shared-skill-organize-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let moved_skill = temporary_home.join(".agents/skills/moved-skill");
        let copied_skill = temporary_home.join(".agents/skills/copied-skill");
        for skill in [&moved_skill, &copied_skill] {
            fs::create_dir_all(skill).expect("应创建共享 Skill");
            let name = skill.file_name().expect("应有名称").to_string_lossy();
            fs::write(
                skill.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: Shared skill\n---\n# Skill\n"),
            )
            .expect("应写入共享 Skill");
        }
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![
                    NativeSkillOrganizeCandidate {
                        agent_id: "agentsSharedSkills".to_owned(),
                        original_path: ".agents/skills/moved-skill".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                        remove_source: true,
                    },
                    NativeSkillOrganizeCandidate {
                        agent_id: "agentsSharedSkills".to_owned(),
                        original_path: ".agents/skills/copied-skill".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                        remove_source: false,
                    },
                ],
            },
        )
        .expect("应预检共享 Skill");
        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "agentsSharedSkills".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Directory),
                        modules: vec![BackupModule::Skill],
                        original_path: ".agents/skills/moved-skill".to_owned(),
                        planned_operation: BackupPlannedOperation::Move,
                    }],
                }],
            },
        )
        .expect("应备份待迁移共享 Skill");
        organize_skills_at_home(
            &temporary_home,
            &NativeOrganizeSkillsRequest {
                backup_id: backup.backup_id,
                candidates: preparation.candidates,
                decisions: vec![],
            },
        )
        .expect("应整理共享 Skill");
        assert!(!moved_skill.exists(), "move 后共享来源应保持干净");
        assert!(copied_skill.is_dir(), "Custom 未选中的 Skill 应保留原实体");
        assert!(temporary_home
            .join(".ageneat/library/skills/moved-skill")
            .is_dir());
        assert!(temporary_home
            .join(".ageneat/library/skills/copied-skill")
            .is_dir());
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn compares_every_same_name_skill_with_library_when_all_differ() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-library-skill-conflicts-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let library_skill = temporary_home.join(".ageneat/library/skills/shared-name");
        let claude_skill = temporary_home.join(".claude/skills/shared-name");
        let shared_skill = temporary_home.join(".agents/skills/shared-name");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        fs::create_dir_all(&library_skill).expect("应创建 Library Skill");
        fs::write(
            library_skill.join("SKILL.md"),
            "---\nname: shared-name\ndescription: Shared skill\n---\n# Library\n",
        )
        .expect("应写入 Library Skill");
        let registry_path = temporary_home.join(".ageneat/library/registry.json");
        let mut registry: serde_json::Value =
            serde_json::from_slice(&fs::read(&registry_path).expect("应读取 Registry"))
                .expect("Registry 应为 JSON");
        registry["entries"]["skill/shared-name"] = serde_json::json!({
            "path": "skills/shared-name",
            "type": "skill",
        });
        fs::write(
            &registry_path,
            serde_json::to_vec(&registry).expect("应序列化 Registry"),
        )
        .expect("应写入 Registry");
        for (path, body) in [(&claude_skill, "# Claude\n"), (&shared_skill, "# Shared\n")] {
            fs::create_dir_all(path).expect("应创建 Agent Skill");
            fs::write(
                path.join("SKILL.md"),
                format!("---\nname: shared-name\ndescription: Shared skill\n---\n{body}"),
            )
            .expect("应写入 Agent Skill");
        }

        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![
                    NativeSkillOrganizeCandidate {
                        agent_id: "claudeCli".to_owned(),
                        original_path: ".claude/skills/shared-name".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                        remove_source: true,
                    },
                    NativeSkillOrganizeCandidate {
                        agent_id: "agentsSharedSkills".to_owned(),
                        original_path: ".agents/skills/shared-name".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                        remove_source: true,
                    },
                ],
            },
        )
        .expect("应预检与 Library 的同名 Skill 冲突");

        assert_eq!(preparation.conflicts.len(), 2);
        assert!(preparation
            .conflicts
            .iter()
            .all(|conflict| conflict.existing_source == "Ageneat library"));
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn replaces_the_first_same_batch_skill_with_the_later_conflict_peer() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-skill-conflict-replace-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let claude_skill = temporary_home.join(".claude/skills/shared-name");
        let shared_skill = temporary_home.join(".agents/skills/shared-name");
        for (path, body) in [(&claude_skill, "# Claude\n"), (&shared_skill, "# Shared\n")] {
            fs::create_dir_all(path).expect("应创建 Skill 目录");
            fs::write(
                path.join("SKILL.md"),
                format!("---\nname: shared-name\ndescription: Shared skill\n---\n{body}"),
            )
            .expect("应写入 Skill");
        }
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![
                    NativeSkillOrganizeCandidate {
                        agent_id: "claudeCli".to_owned(),
                        original_path: ".claude/skills/shared-name".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                        remove_source: true,
                    },
                    NativeSkillOrganizeCandidate {
                        agent_id: "agentsSharedSkills".to_owned(),
                        original_path: ".agents/skills/shared-name".to_owned(),
                        expected_entry_type: BackupEntryType::Directory,
                        source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                        remove_source: true,
                    },
                ],
            },
        )
        .expect("应预检同批 Skill 冲突");
        assert_eq!(preparation.conflicts.len(), 1);
        assert_eq!(preparation.conflicts[0].existing_source, "/.agents");

        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![
                    AgentBackupPlan {
                        agent_id: "claudeCli".to_owned(),
                        entries: vec![BackupPlanEntry {
                            expected_entry_type: Some(BackupEntryType::Directory),
                            modules: vec![BackupModule::Skill],
                            original_path: ".claude/skills/shared-name".to_owned(),
                            planned_operation: BackupPlannedOperation::Move,
                        }],
                    },
                    AgentBackupPlan {
                        agent_id: "agentsSharedSkills".to_owned(),
                        entries: vec![BackupPlanEntry {
                            expected_entry_type: Some(BackupEntryType::Directory),
                            modules: vec![BackupModule::Skill],
                            original_path: ".agents/skills/shared-name".to_owned(),
                            planned_operation: BackupPlannedOperation::Move,
                        }],
                    },
                ],
            },
        )
        .expect("应备份同批 Skill");
        let result = organize_skills_at_home(
            &temporary_home,
            &NativeOrganizeSkillsRequest {
                backup_id: backup.backup_id,
                candidates: preparation.candidates,
                decisions: vec![crate::models::skill_organize::SkillConflictDecision {
                    original_path: ".claude/skills/shared-name".to_owned(),
                    resolution: crate::models::skill_organize::SkillConflictResolution::Replace,
                    new_skill_name: None,
                }],
            },
        )
        .expect("replace 应以 B 写入 Library");
        assert_eq!(result.skills.len(), 1);
        assert!(!shared_skill.exists(), "A 应在替换后清理");
        assert!(!claude_skill.exists(), "B 完成迁移后应清理");
        assert!(
            fs::read_to_string(temporary_home.join(".ageneat/library/skills/shared-name/SKILL.md"))
                .expect("应读取入库 Skill")
                .contains("# Claude"),
            "Library 应保留 B 的内容"
        );
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn initializes_core_data_and_preserves_user_changed_presets() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-initialization-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        fs::create_dir_all(&temporary_home).expect("应创建临时用户目录");

        initialize_ageneat_data_at_home(&temporary_home).expect("应完成初始化");

        let data_root = temporary_home.join(".ageneat");
        let setting: serde_json::Value = serde_json::from_slice(
            &fs::read(data_root.join("setting.json")).expect("应读取设置文件"),
        )
        .expect("设置文件应为 JSON");
        assert_eq!(setting["locale"], "en-US");
        assert_eq!(setting["theme"], "light");

        let registry: serde_json::Value = serde_json::from_slice(
            &fs::read(data_root.join("library/registry.json")).expect("应读取注册表"),
        )
        .expect("注册表应为 JSON");
        assert_eq!(
            registry["entries"].as_object().map(|entries| entries.len()),
            Some(2)
        );
        assert_eq!(
            registry["entries"]["instruction/ageneat-default-user"]["summary"]["scope"],
            "user"
        );

        let user_module = data_root.join("library/instructions/user/ageneat-default-user.md");
        let project_module =
            data_root.join("library/instructions/project/ageneat-default-project.md");
        assert!(user_module.is_file());
        assert!(project_module.is_file());
        let user_contents = fs::read_to_string(&user_module).expect("应读取用户预设");
        assert!(user_contents.contains("authorOrigin: preset"));
        assert!(user_contents.contains("bodySizeBytes:"));

        fs::write(&user_module, "# 用户自定义内容\n").expect("应修改用户预设");
        fs::remove_file(&project_module).expect("应删除项目预设");
        initialize_ageneat_data_at_home(&temporary_home).expect("再次初始化应成功");

        assert_eq!(
            fs::read_to_string(&user_module).expect("应保留用户修改"),
            "# 用户自定义内容\n"
        );
        assert!(!project_module.exists(), "已删除的预设不应自动恢复");
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn tracks_completion_separately_from_ageneat_directory_creation() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-completion-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        fs::create_dir_all(&temporary_home).expect("应创建临时用户目录");

        assert_eq!(
            get_initialization_status_at_home(&temporary_home)
                .expect("应读取缺失目录状态")
                .status,
            InitializationStage::FindAgent
        );
        initialize_ageneat_data_at_home(&temporary_home).expect("应创建 Ageneat 数据目录");
        assert_eq!(
            get_initialization_status_at_home(&temporary_home)
                .expect("创建目录后仍应读取状态")
                .status,
            InitializationStage::FindAgent
        );
        complete_initialization_at_home(&temporary_home).expect("应提交初始化完成状态");
        assert_eq!(
            get_initialization_status_at_home(&temporary_home)
                .expect("应读取完成状态")
                .status,
            InitializationStage::Done
        );

        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn restores_backup_and_resets_first_run_data_after_organize_interruption() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-interrupted-initialization-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let source = temporary_home.join(".claude/CLAUDE.md");
        fs::create_dir_all(source.parent().expect("应有父目录")).expect("应创建 Claude 目录");
        fs::write(&source, "整理前内容").expect("应写入原始提示词");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "claudeCli".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::File),
                        modules: vec![BackupModule::Instruction],
                        original_path: ".claude/CLAUDE.md".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    }],
                }],
            },
        )
        .expect("应创建初始化备份");
        fs::write(&source, "整理中改写内容").expect("应模拟整理改写");
        fs::write(
            temporary_home.join(".ageneat/library/interrupted-resource.txt"),
            "本次整理数据",
        )
        .expect("应模拟 Library 写入");
        set_initialization_status_at_home(
            &temporary_home,
            &NativeSetInitializationStatusRequest {
                status: InitializationStage::Organize,
                backup_id: Some(backup.backup_id.clone()),
            },
        )
        .expect("应写入整理中状态");

        let recovered = recover_interrupted_initialization_at_home(&temporary_home)
            .expect("应恢复中断的初始化");

        assert_eq!(recovered.status, InitializationStage::FindAgent);
        assert_eq!(
            fs::read_to_string(&source).expect("应恢复原始提示词"),
            "整理前内容"
        );
        assert!(!temporary_home.join(".ageneat/library").exists());
        assert!(!temporary_home
            .join(".ageneat/backups")
            .join(backup.backup_id)
            .exists());
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn restarts_non_mutating_stages_and_preserves_new_instruction_page() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-initialization-stage-recovery-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        set_initialization_status_at_home(
            &temporary_home,
            &NativeSetInitializationStatusRequest {
                status: InitializationStage::ConflictCheck,
                backup_id: Some("20260914-041505Z".to_owned()),
            },
        )
        .expect("应写入冲突检查状态");
        let interrupted_backup = temporary_home.join(".ageneat/backups/20260914-041505Z");
        fs::create_dir_all(&interrupted_backup).expect("应创建待清理备份");

        assert_eq!(
            recover_interrupted_initialization_at_home(&temporary_home)
                .expect("应重置无改动阶段")
                .status,
            InitializationStage::FindAgent
        );
        assert!(!interrupted_backup.exists(), "冲突检查中断应删除本次备份");

        set_initialization_status_at_home(
            &temporary_home,
            &NativeSetInitializationStatusRequest {
                status: InitializationStage::NewInstruction,
                backup_id: None,
            },
        )
        .expect("应写入新提示词状态");
        assert_eq!(
            recover_interrupted_initialization_at_home(&temporary_home)
                .expect("应保留新提示词页面")
                .status,
            InitializationStage::NewInstruction
        );
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn disambiguates_same_name_instruction_modules_with_parent_paths() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-instruction-name-disambiguation-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        for path in [
            temporary_home.join(".claude/rules/frontend/style.md"),
            temporary_home.join(".claude/rules/backend/style.md"),
        ] {
            fs::create_dir_all(path.parent().expect("应创建规则目录")).expect("应创建规则目录");
            fs::write(path, "# Style\n").expect("应写入规则文件");
        }
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

        let preparation = prepare_instructions_at_home(
            &temporary_home,
            &NativePrepareInstructionOrganizeRequest {
                agent_id: "claudeCli".to_owned(),
                sources: vec![
                    InstructionOrganizeSource {
                        original_path: ".claude/rules/frontend/style.md".to_owned(),
                        source_type: InstructionSourceType::Rule,
                    },
                    InstructionOrganizeSource {
                        original_path: ".claude/rules/backend/style.md".to_owned(),
                        source_type: InstructionSourceType::Rule,
                    },
                ],
            },
        )
        .expect("应预检同名规则");
        let names = preparation
            .candidates
            .iter()
            .map(|candidate| candidate.module_file_name.as_str())
            .collect::<BTreeSet<_>>();
        assert_eq!(
            names,
            BTreeSet::from([
                "claude-cli-rule-backend-style.md",
                "claude-cli-rule-frontend-style.md",
            ])
        );
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn migrates_backed_up_claude_instructions_and_keeps_included_files() {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-instruction-organize-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let claude_root = temporary_home.join(".claude");
        let main_path = claude_root.join("CLAUDE.md");
        let rule_path = claude_root.join("rules/style.md");
        let included_path = claude_root.join("additional.md");
        fs::create_dir_all(rule_path.parent().expect("应创建规则目录")).expect("应创建规则目录");
        fs::write(&main_path, "# Main\n@additional.md\n").expect("应写入主 Instruction");
        fs::write(&rule_path, "# Rule\n").expect("应写入规则 Instruction");
        fs::write(&included_path, "# Included\n").expect("应写入引用 Instruction");
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let preparation = prepare_instructions_at_home(
            &temporary_home,
            &NativePrepareInstructionOrganizeRequest {
                agent_id: "claudeCli".to_owned(),
                sources: vec![
                    InstructionOrganizeSource {
                        original_path: ".claude/CLAUDE.md".to_owned(),
                        source_type: InstructionSourceType::Main,
                    },
                    InstructionOrganizeSource {
                        original_path: ".claude/rules/style.md".to_owned(),
                        source_type: InstructionSourceType::Rule,
                    },
                    InstructionOrganizeSource {
                        original_path: ".claude/additional.md".to_owned(),
                        source_type: InstructionSourceType::Included,
                    },
                ],
            },
        )
        .expect("应预检 Instruction");

        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "claudeCli".to_owned(),
                    entries: vec![
                        BackupPlanEntry {
                            expected_entry_type: Some(BackupEntryType::File),
                            modules: vec![BackupModule::Instruction],
                            original_path: ".claude/CLAUDE.md".to_owned(),
                            planned_operation: BackupPlannedOperation::Remove,
                        },
                        BackupPlanEntry {
                            expected_entry_type: Some(BackupEntryType::File),
                            modules: vec![BackupModule::Instruction],
                            original_path: ".claude/rules/style.md".to_owned(),
                            planned_operation: BackupPlannedOperation::Remove,
                        },
                    ],
                }],
            },
        )
        .expect("应创建 Instruction 备份");

        let result = organize_instructions_at_home(
            &temporary_home,
            &NativeInstructionOrganizeRequest {
                agent_id: "claudeCli".to_owned(),
                backup_id: backup.backup_id.clone(),
                candidates: preparation.candidates,
                sources: vec![
                    InstructionOrganizeSource {
                        original_path: ".claude/CLAUDE.md".to_owned(),
                        source_type: InstructionSourceType::Main,
                    },
                    InstructionOrganizeSource {
                        original_path: ".claude/rules/style.md".to_owned(),
                        source_type: InstructionSourceType::Rule,
                    },
                    InstructionOrganizeSource {
                        original_path: ".claude/additional.md".to_owned(),
                        source_type: InstructionSourceType::Included,
                    },
                ],
            },
        )
        .expect("应迁移 Instruction");

        assert_eq!(result.modules.len(), 3);
        assert!(!main_path.exists(), "主文件应已删除");
        assert!(!rule_path.exists(), "规则文件应已删除");
        assert_eq!(
            fs::read_to_string(&included_path).expect("应保留引用文件"),
            "# Included\n"
        );

        let migrated_directory = temporary_home.join(".ageneat/library/instructions/user/migrated");
        let migrated_files = fs::read_dir(&migrated_directory)
            .expect("应读取迁移目录")
            .collect::<Result<Vec<_>, _>>()
            .expect("应读取迁移文件");
        assert_eq!(migrated_files.len(), 3);
        let migrated_contents = migrated_files
            .iter()
            .map(|entry| fs::read_to_string(entry.path()).expect("应读取迁移 Module"))
            .collect::<Vec<_>>();
        assert!(migrated_contents
            .iter()
            .all(|contents| contents.contains("authorOrigin: nativeMigrated")));
        assert!(migrated_contents
            .iter()
            .any(|contents| contents.ends_with("# Main\n@additional.md\n")));
        assert!(migrated_directory
            .join("claude-cli-main-CLAUDE.md")
            .is_file());

        let registry: serde_json::Value = serde_json::from_slice(
            &fs::read(temporary_home.join(".ageneat/library/registry.json")).expect("应读取注册表"),
        )
        .expect("注册表应为 JSON");
        assert_eq!(
            registry["entries"].as_object().map(|entries| entries.len()),
            Some(5)
        );

        let restore = restore_backup_at_home(
            &temporary_home,
            &NativeRestoreBackupRequest {
                backup_id: backup.backup_id,
                agent_id: None,
            },
        )
        .expect("应恢复 Instruction 备份");
        assert_eq!(restore.restored_entry_count, 2);
        assert_eq!(
            fs::read_to_string(&main_path).expect("应恢复主文件"),
            "# Main\n@additional.md\n"
        );
        assert_eq!(
            fs::read_to_string(&rule_path).expect("应恢复规则文件"),
            "# Rule\n"
        );
        let repeated_preparation = prepare_instructions_at_home(
            &temporary_home,
            &NativePrepareInstructionOrganizeRequest {
                agent_id: "claudeCli".to_owned(),
                sources: vec![InstructionOrganizeSource {
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    source_type: InstructionSourceType::Main,
                }],
            },
        )
        .expect("相同 Instruction 应可重复预检");
        assert_eq!(repeated_preparation.candidates.len(), 1);
        fs::write(&main_path, "# Updated Main\n").expect("应改写主 Instruction");
        let changed_preparation = prepare_instructions_at_home(
            &temporary_home,
            &NativePrepareInstructionOrganizeRequest {
                agent_id: "claudeCli".to_owned(),
                sources: vec![InstructionOrganizeSource {
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    source_type: InstructionSourceType::Main,
                }],
            },
        )
        .expect("变化 Instruction 应可预检");
        assert_eq!(changed_preparation.candidates.len(), 1);
        let second_backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: "claudeCli".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::File),
                        modules: vec![BackupModule::Instruction],
                        original_path: ".claude/CLAUDE.md".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    }],
                }],
            },
        )
        .expect("应备份再次选中的主 Instruction");
        let repeated_result = organize_instructions_at_home(
            &temporary_home,
            &NativeInstructionOrganizeRequest {
                agent_id: "claudeCli".to_owned(),
                backup_id: second_backup.backup_id,
                candidates: changed_preparation.candidates,
                sources: vec![InstructionOrganizeSource {
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    source_type: InstructionSourceType::Main,
                }],
            },
        )
        .expect("已有 migrate module 时应直接清理再次选中的主文件");
        assert!(!main_path.exists());
        assert_eq!(repeated_result.modules[0].source_action, "remove");
        assert!(
            fs::read_to_string(migrated_directory.join("claude-cli-main-CLAUDE.md"))
                .expect("应读取首次迁移 module")
                .ends_with("# Main\n@additional.md\n"),
            "首次迁移版本不应被后续原生内容覆盖"
        );
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }

    #[test]
    fn finds_a_macos_executable_in_path() {
        let temporary_directory = std::env::temp_dir().join(format!(
            "ageneat-macos-command-resolver-{}",
            std::process::id()
        ));
        fs::create_dir_all(&temporary_directory).expect("应创建临时目录");
        let executable = temporary_directory.join("claude");
        fs::write(&executable, "#!/bin/sh\n").expect("应创建测试可执行文件");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&executable)
                .expect("应读取测试文件")
                .permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&executable, permissions).expect("应设置可执行权限");
        }

        let resolver = PlatformCommandResolver::for_test(
            SupportedPlatform::Macos,
            vec![temporary_directory.clone()],
            Vec::new(),
        );
        assert_eq!(
            resolver
                .find_executable(&["claude".to_owned()])
                .expect("应解析命令"),
            Some(executable)
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn finds_a_windows_command_using_pathext() {
        let temporary_directory = std::env::temp_dir().join(format!(
            "ageneat-windows-command-resolver-{}",
            std::process::id()
        ));
        fs::create_dir_all(&temporary_directory).expect("应创建临时目录");
        let executable = temporary_directory.join("claude.CMD");
        fs::write(&executable, "@echo off\r\n").expect("应创建测试命令文件");

        let resolver = PlatformCommandResolver::for_test(
            SupportedPlatform::Windows,
            vec![temporary_directory.clone()],
            vec![OsString::from(".EXE"), OsString::from(".CMD")],
        );
        assert_eq!(
            resolver
                .find_executable(&["claude".to_owned()])
                .expect("应解析命令"),
            Some(executable)
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn rejects_command_names_that_contain_paths() {
        assert!(!is_command_name_safe("../claude"));
        assert!(!is_command_name_safe("C:\\claude"));
        assert!(is_command_name_safe("claude"));
    }

    #[test]
    fn scans_text_files_and_reports_resolved_paths() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-user-scan-{}", std::process::id()));
        let skill_file = temporary_directory.join(".claude/skills/example/SKILL.md");
        fs::create_dir_all(skill_file.parent().expect("应创建 Skill 目录"))
            .expect("应创建 Skill 目录");
        fs::write(&skill_file, "---\ndescription: Example\n---\n# Skill\n")
            .expect("应写入 Skill 文件");

        let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
            .expect("应扫描用户目录");

        assert_eq!(result.files.len(), 1);
        assert_eq!(
            result.files[0].content.as_deref(),
            Some("---\ndescription: Example\n---\n# Skill\n")
        );
        assert!(result.claude_root_available);
        assert!(result.files[0].resolved_path.ends_with("SKILL.md"));
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[cfg(unix)]
    #[test]
    fn records_the_original_skill_symlink_while_reading_its_target() {
        use std::os::unix::fs::symlink;

        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-skill-symlink-{}", std::process::id()));
        let target_skill = temporary_directory.join(".agents/skills/linked-skill/SKILL.md");
        let source_skill = temporary_directory.join(".claude/skills/linked-skill");
        fs::create_dir_all(target_skill.parent().expect("应创建目标 Skill 目录"))
            .expect("应创建目标 Skill 目录");
        fs::create_dir_all(source_skill.parent().expect("应创建 Claude Skill 目录"))
            .expect("应创建 Claude Skill 目录");
        fs::write(&target_skill, "# Linked Skill\n").expect("应写入目标 Skill");
        symlink("../../.agents/skills/linked-skill", &source_skill).expect("应创建 Skill 软链接");

        let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
            .expect("应扫描软链接 Skill");

        assert_eq!(result.files.len(), 1);
        assert_eq!(
            result.symlink_paths,
            vec![source_skill.to_string_lossy().into_owned()]
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn returns_an_empty_normal_result_when_the_claude_root_is_missing() {
        let temporary_directory = std::env::temp_dir().join(format!(
            "ageneat-missing-claude-root-{}",
            std::process::id()
        ));
        fs::create_dir_all(&temporary_directory).expect("应创建用户目录");

        let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
            .expect("缺少 Claude 根目录应返回正常空结果");

        assert!(!result.claude_root_available);
        assert!(result.files.is_empty());
        assert!(result.skipped_paths.is_empty());
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn scans_shared_skills_without_requiring_a_claude_root() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-shared-skill-scan-{}", std::process::id()));
        let skill_file = temporary_directory.join(".agents/skills/example/SKILL.md");
        fs::create_dir_all(skill_file.parent().expect("应创建共享 Skill 目录"))
            .expect("应创建共享 Skill 目录");
        fs::write(
            &skill_file,
            "---\ndescription: Shared\n---\n# Shared skill\n",
        )
        .expect("应写入共享 Skill");

        let result = scan_shared_skills_at_home(&temporary_directory).expect("应扫描共享 Skill");

        assert!(result.agents_root_available);
        assert_eq!(result.files.len(), 1);
        assert!(result.files[0]
            .source_path
            .ends_with(".agents/skills/example/SKILL.md"));
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn rejects_scan_roots_outside_the_claude_configuration_boundary() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-user-scan-boundary-{}", std::process::id()));
        fs::create_dir_all(&temporary_directory).expect("应创建临时目录");

        let error = scan_files_at_home(&temporary_directory, &["Documents".to_owned()], &[])
            .expect_err("应拒绝 Claude 配置目录外的扫描请求");

        assert_eq!(error.code, "invalidRequest");
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[test]
    fn exact_file_scan_reads_only_eligible_files_and_silently_skips_invalid_targets() {
        let temporary_home =
            std::env::temp_dir().join(format!("ageneat-exact-file-home-{}", std::process::id()));
        let temporary_external = std::env::temp_dir().join(format!(
            "ageneat-exact-file-external-{}",
            std::process::id()
        ));
        let valid_file = temporary_external.join("instruction.md");
        let directory_target = temporary_external.join("directory-target");
        let oversized_file = temporary_external.join("oversized.md");
        let binary_file = temporary_external.join("binary.bin");
        let missing_file = temporary_external.join("missing.md");

        fs::create_dir_all(&temporary_home).expect("应创建用户目录");
        fs::create_dir_all(temporary_home.join(".claude")).expect("应创建 Claude 根目录");
        fs::create_dir_all(&directory_target).expect("应创建目录目标");
        fs::write(&valid_file, "# 外部指令\n").expect("应创建外部指令");
        fs::write(
            &oversized_file,
            vec![b'a'; (MAX_TEXT_FILE_BYTES + 1) as usize],
        )
        .expect("应创建超限文件");
        fs::write(&binary_file, [0xff, 0x00]).expect("应创建二进制文件");

        let result = scan_files_at_home(
            &temporary_home,
            &[],
            &[
                valid_file.to_string_lossy().into_owned(),
                directory_target.to_string_lossy().into_owned(),
                oversized_file.to_string_lossy().into_owned(),
                binary_file.to_string_lossy().into_owned(),
                missing_file.to_string_lossy().into_owned(),
            ],
        )
        .expect("精确文件扫描不应因无效目标失败");

        assert_eq!(result.files.len(), 1);
        assert!(result.claude_root_available);
        assert_eq!(result.files[0].source_path, valid_file.to_string_lossy());
        assert!(result.skipped_paths.is_empty());
        fs::remove_dir_all(temporary_home).expect("应清理用户目录");
        fs::remove_dir_all(temporary_external).expect("应清理外部目录");
    }

    #[test]
    fn permits_local_file_actions_only_within_declared_boundaries() {
        let temporary_directory =
            std::env::temp_dir().join(format!("ageneat-local-file-actions-{}", std::process::id()));
        let claude_file = temporary_directory.join(".claude/CLAUDE.md");
        let shared_skill_file = temporary_directory.join(".agents/skills/example/SKILL.md");
        let library_file = temporary_directory.join(".ageneat/library/skill/example/SKILL.md");
        let backup_directory =
            temporary_directory.join(".ageneat/backups/20260908-010000/claude-cli");
        let outside_file = temporary_directory.join("private.txt");
        fs::create_dir_all(claude_file.parent().expect("应存在 Claude 父目录"))
            .expect("应创建 Claude 目录");
        fs::create_dir_all(shared_skill_file.parent().expect("应存在共享 Skill 父目录"))
            .expect("应创建共享 Skill 目录");
        fs::create_dir_all(library_file.parent().expect("应存在 Library 父目录"))
            .expect("应创建 Library 目录");
        fs::create_dir_all(&backup_directory).expect("应创建备份目录");
        fs::write(&claude_file, "# Claude").expect("应创建 Claude 文件");
        fs::write(&shared_skill_file, "# Shared skill").expect("应创建共享 Skill 文件");
        fs::write(&library_file, "# Skill").expect("应创建 Library 文件");
        fs::write(&outside_file, "private").expect("应创建边界外文件");

        let user_scan_reference = LocalFileReference {
            boundary: LocalFileBoundary::UserScan,
            path: claude_file.to_string_lossy().into_owned(),
        };
        let library_reference = LocalFileReference {
            boundary: LocalFileBoundary::AgeneatLibrary,
            path: library_file.to_string_lossy().into_owned(),
        };
        let shared_skill_reference = LocalFileReference {
            boundary: LocalFileBoundary::SharedSkillSource,
            path: shared_skill_file.to_string_lossy().into_owned(),
        };
        let backup_reference = LocalFileReference {
            boundary: LocalFileBoundary::AgeneatBackup,
            path: backup_directory.to_string_lossy().into_owned(),
        };
        let outside_reference = LocalFileReference {
            boundary: LocalFileBoundary::UserScan,
            path: outside_file.to_string_lossy().into_owned(),
        };

        assert!(resolve_local_file_at_home(&temporary_directory, &user_scan_reference).is_ok());
        assert!(resolve_local_file_at_home(&temporary_directory, &shared_skill_reference).is_ok());
        assert!(resolve_local_file_at_home(&temporary_directory, &library_reference).is_ok());
        assert!(resolve_local_file_at_home(&temporary_directory, &backup_reference).is_ok());
        assert_eq!(
            resolve_local_file_at_home(&temporary_directory, &outside_reference)
                .expect_err("应拒绝边界外文件")
                .code,
            "pathOutOfBounds"
        );
        fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
    }

    #[cfg(unix)]
    #[test]
    fn creates_a_verified_backup_with_a_skill_symlink_node() {
        use std::os::unix::fs::symlink;

        let temporary_home =
            std::env::temp_dir().join(format!("ageneat-user-backup-{}", std::process::id()));
        let regular_skill = temporary_home.join(".claude/skills/example");
        let external_skill = temporary_home.join("external-skill");
        let symlink_skill = temporary_home.join(".claude/skills/external-skill");
        fs::create_dir_all(&regular_skill).expect("应创建普通 Skill");
        fs::create_dir_all(&external_skill).expect("应创建外部 Skill");
        fs::write(regular_skill.join("SKILL.md"), "# Example").expect("应写入 Skill");
        fs::write(external_skill.join("SKILL.md"), "# External").expect("应写入外部 Skill");
        symlink("../../external-skill", &symlink_skill).expect("应创建 Skill 软链接");

        let request = NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claudeCli".to_owned(),
                entries: vec![
                    BackupPlanEntry {
                        expected_entry_type: None,
                        modules: vec![BackupModule::Skill],
                        original_path: ".claude/skills/example".to_owned(),
                        planned_operation: BackupPlannedOperation::Move,
                    },
                    BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Symlink),
                        modules: vec![BackupModule::Skill],
                        original_path: ".claude/skills/external-skill".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    },
                ],
            }],
        };

        let result = create_user_backup_at_home(&temporary_home, &request).expect("应创建备份");
        assert_eq!(result.agent_ids, ["claudeCli"]);
        assert_eq!(result.entries.len(), 2);
        assert!(result.backup_id.ends_with('Z'));
        assert!(temporary_home
            .join(".ageneat/backups")
            .join(&result.backup_id)
            .join("manifest.json")
            .is_file());
        let final_agent_directory = temporary_home
            .join(".ageneat/backups")
            .join(&result.backup_id)
            .join("claude-cli");
        assert_eq!(
            result.agent_backups[0].backup_path,
            final_agent_directory.to_string_lossy()
        );
        assert!(final_agent_directory.is_dir());
        assert!(!result.agent_backups[0].backup_path.contains(".tmp-"));
        let copied_link = temporary_home
            .join(".ageneat/backups")
            .join(&result.backup_id)
            .join("claude-cli/.claude/skills/external-skill");
        assert!(fs::symlink_metadata(&copied_link)
            .expect("应读取备份软链接")
            .file_type()
            .is_symlink());
        assert_eq!(
            fs::read_link(&copied_link).expect("应读取备份软链接 target"),
            std::path::PathBuf::from("../../external-skill")
        );
        assert_eq!(
            result
                .entries
                .iter()
                .find(|entry| entry.entry_type == BackupEntryType::Symlink)
                .expect("应包含软链接条目")
                .planned_operation,
            BackupPlannedOperation::Remove
        );

        fs::remove_dir_all(temporary_home).expect("应清理临时目录");
    }

    #[test]
    fn validates_backup_operation_node_boundaries() {
        assert!(operation_accepts_node_type(
            BackupPlannedOperation::Modify,
            BackupEntryType::File
        ));
        assert!(!operation_accepts_node_type(
            BackupPlannedOperation::Modify,
            BackupEntryType::Directory
        ));
        assert!(operation_accepts_node_type(
            BackupPlannedOperation::Move,
            BackupEntryType::Directory
        ));
        assert!(!operation_accepts_node_type(
            BackupPlannedOperation::Move,
            BackupEntryType::Symlink
        ));
        assert!(operation_accepts_node_type(
            BackupPlannedOperation::Clear,
            BackupEntryType::Directory
        ));
        assert!(!operation_accepts_node_type(
            BackupPlannedOperation::Clear,
            BackupEntryType::File
        ));
        for entry_type in [
            BackupEntryType::File,
            BackupEntryType::Directory,
            BackupEntryType::Symlink,
        ] {
            assert!(operation_accepts_node_type(
                BackupPlannedOperation::Remove,
                entry_type
            ));
        }
    }
}
