use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use crate::errors::{AppError, FilesystemOperation};
use crate::models::new_instruction::{
    NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult,
    NativeApplyNewInstructionTarget, NativePrepareNewInstructionRequest,
    NativePrepareNewInstructionResult, NewInstructionFileState, NewInstructionTarget,
    PreparedNewInstructionTarget,
};

use crate::platform::{current_platform, current_user_home};
use crate::runtime::filesystem::{replace_file_atomically, sha256};

pub(crate) const TOKEN_ESTIMATE_BYTES_PER_TOKEN: u64 = 4;

pub(crate) fn prepare_new_instruction(
    request: &NativePrepareNewInstructionRequest,
) -> Result<NativePrepareNewInstructionResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_new_instruction_at_home(&user_home, request)
}

pub(crate) fn prepare_new_instruction_at_home(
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
        let path = crate::runtime::path_guard::guarded_source(
            user_home,
            &target.agent_id,
            &target.original_path,
        )?;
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

pub(crate) fn apply_new_instruction(
    request: &NativeApplyNewInstructionRequest,
) -> Result<NativeApplyNewInstructionResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    apply_new_instruction_at_home(&user_home, request)
}

pub(crate) fn apply_new_instruction_at_home(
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
        let path = crate::runtime::path_guard::guarded_source(
            user_home,
            &target.agent_id,
            &target.original_path,
        )?;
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
        let path = crate::runtime::path_guard::guarded_source(
            user_home,
            &target.agent_id,
            &target.original_path,
        )?;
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

pub(crate) fn validate_new_instruction_target(
    target: &NewInstructionTarget,
) -> Result<(), AppError> {
    let scope = crate::runtime::path_guard::boundary(&target.agent_id)?;
    if !scope.instruction_files.contains(&target.original_path)
        || std::path::Path::new(&target.original_path)
            .file_name()
            .and_then(|name| name.to_str())
            != Some(&target.file_name)
    {
        return Err(AppError::invalid_request());
    }
    Ok(())
}

pub(crate) fn validate_new_instruction_apply_target(
    target: &NativeApplyNewInstructionTarget,
) -> Result<(), AppError> {
    validate_new_instruction_target(&NewInstructionTarget {
        agent_id: target.agent_id.clone(),
        file_name: target.file_name.clone(),
        original_path: target.original_path.clone(),
    })
}

pub(crate) fn estimate_text_tokens(contents: &[u8]) -> u64 {
    (contents.len() as u64).div_ceil(TOKEN_ESTIMATE_BYTES_PER_TOKEN)
}
