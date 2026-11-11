use super::{
    constants::{ATOMIC_FILE_SEQUENCE, MAX_TEXT_FILE_BYTES},
    filesystem::{replace_file_atomically, sha256},
    library::{guarded_library_path, read_library_at_home, read_resource, read_text},
    path_guard::boundary,
};
use crate::{
    errors::AppError,
    models::{
        library::LibraryResource,
        preset::{PresetDefinition, SavePresetRequest},
    },
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{collections::BTreeSet, fs, path::Path, sync::atomic::Ordering};

const JOURNAL_PATH: &str = "preset-write.json";

fn failure(reason: &str) -> AppError {
    let mut error = AppError::precondition_failed();
    error.params.insert("reason".to_owned(), json!(reason));
    error
}

pub(crate) fn preset_relative_path(id: &str) -> Result<String, AppError> {
    let slug = id
        .strip_prefix("preset/")
        .ok_or_else(AppError::invalid_request)?;
    if slug.is_empty()
        || slug.len() > 100
        || !slug.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        })
    {
        return Err(AppError::invalid_request());
    }
    Ok(format!("presets/{slug}.json"))
}

pub(crate) fn validate_definition(preset: &PresetDefinition) -> Result<(), AppError> {
    preset_relative_path(&preset.resource_id)?;
    if preset.kind != "preset"
        || preset.name.trim().is_empty()
        || preset.name != preset.name.trim()
        || preset.name.chars().count() > 100
        || preset
            .description
            .as_ref()
            .is_some_and(|value| value.chars().count() > 2000)
    {
        return Err(failure("invalidName"));
    }
    if preset.agent_id != "all" && !boundary(&preset.agent_id)?.native_agent {
        return Err(failure("unsupportedAgent"));
    }
    if preset.resources.len() > 256 {
        return Err(failure("emptySelection"));
    }
    for (id, mode) in &preset.skill_modes {
        if !id.starts_with("skill/") || !preset.resources.iter().any(|item| &item.resource_id == id) || !matches!(mode.as_str(), "copy" | "symlink") { return Err(failure("invalidVersion")); }
    }
    let mut ids = BTreeSet::new();
    let mut orders = BTreeSet::new();
    for reference in &preset.resources {
        if !super::path_guard::is_safe_relative_path(&reference.resource_id)
            || !ids.insert(&reference.resource_id)
        {
            return Err(failure("duplicateResource"));
        }
        let kind = reference.resource_id.split('/').next().unwrap_or_default();
        match kind {
            "instruction" => {
                if reference.order.is_none()
                    || !orders.insert(reference.order.unwrap())
                    || reference.version.is_some()
                {
                    return Err(failure("invalidOrder"));
                }
            }
            "skill" | "mcp" => {
                if reference.order.is_some() || reference.version.is_some() {
                    return Err(failure("invalidVersion"));
                }
            }
            "plugin" => {
                if preset.agent_id == "all" { return Err(failure("incompatibleResource")); }
                if reference.order.is_some() { return Err(failure("invalidOrder")); }
                // 宿主标识来自共享边界声明，不在 Rust 写 Agent 业务分支。 / Host identity comes from shared boundaries, not Agent-specific Rust branches.
                if !reference.resource_id.starts_with(&format!(
                    "plugin/{}/",
                    boundary(&preset.agent_id)?.directory
                )) {
                    return Err(failure("incompatibleResource"));
                }
            }
            _ => return Err(failure("nestedPreset")),
        }
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PresetWriteJournal {
    resource_id: String,
    previous_preset: Option<String>,
    next_preset_checksum: String,
}

fn read_optional(home: &Path, relative: &str) -> Result<Option<String>, AppError> {
    let path = guarded_library_path(home, relative)?;
    if !path
        .try_exists()
        .map_err(|_| AppError::operation_failed())?
    {
        return Ok(None);
    }
    let mut budget = MAX_TEXT_FILE_BYTES;
    read_text(&path, &mut budget).map(Some)
}

fn checksum(contents: &Option<String>) -> Option<String> {
    contents.as_ref().map(|text| sha256(text.as_bytes()))
}

// 新事务仅恢复 Preset；旧双文件事务仍按原规则恢复。 / Recover only presets for new transactions; preserve legacy two-file recovery.
pub(crate) fn recover_pending(home: &Path) -> Result<(), AppError> {
    let Some(text) = read_optional(home, JOURNAL_PATH)? else {
        return Ok(());
    };
    let journal: PresetWriteJournal =
        serde_json::from_str(&text).map_err(|_| failure("recoveryFailed"))?;
    let relative = preset_relative_path(&journal.resource_id)?;
    let preset = read_optional(home, &relative)?;
    let preset_done = checksum(&preset).as_deref() == Some(&journal.next_preset_checksum);
    if !preset_done && checksum(&preset) != checksum(&journal.previous_preset) {
        return Err(failure("recoveryFailed"));
    }
    if !preset_done {
        let targets = vec![(&relative[..], &journal.previous_preset)];
        for (path, previous) in targets {
            let target = guarded_library_path(home, path)?;
            if let Some(contents) = previous {
                replace_file_atomically(&target, contents.as_bytes())?;
            } else if target.exists() {
                fs::remove_file(target).map_err(|_| AppError::operation_failed())?;
            }
        }
    }
    fs::remove_file(guarded_library_path(home, JOURNAL_PATH)?)
        .map_err(|_| AppError::operation_failed())
}

pub(crate) fn save_preset(request: &SavePresetRequest) -> Result<LibraryResource, AppError> {
    let home = crate::platform::current_user_home()?;
    super::with_write_lock(|| save_preset_at_home(&home, request))
}

pub(crate) fn save_preset_at_home(
    home: &Path,
    request: &SavePresetRequest,
) -> Result<LibraryResource, AppError> {
    save_preset_inner(home, request, false)
}

fn save_preset_inner(home: &Path, request: &SavePresetRequest, details_only: bool) -> Result<LibraryResource, AppError> {
    super::library_instruction::recover_delete(home)?;
    recover_pending(home)?;
    validate_definition(&request.preset)?;
    let mut definition = request.preset.clone();
    normalize_scope(&mut definition);
    // Preset 只保存插件身份，不锁定安装版本。 / Presets reference plugin identity, not installed versions.
    for reference in definition.resources.iter_mut().filter(|_| !details_only) { if reference.resource_id.starts_with("plugin/") { reference.version = None; } }
    let preset = &definition;
    let relative = preset_relative_path(&preset.resource_id)?;
    let previous_preset = read_optional(home, &relative)?;
    // 允许保留旧只读引用，但禁止新加入；仍校验原文件哈希。 / Retain existing readonly references only, guarded by the original checksum.
    let mut retained_ids = BTreeSet::new();
    if let Some(expected) = &request.expected_checksum {
        if checksum(&previous_preset).as_ref() != Some(expected) {
            return Err(failure("stalePreset"));
        }
        let old: PresetDefinition = serde_json::from_str(
            previous_preset
                .as_ref()
                .ok_or_else(|| failure("stalePreset"))?,
        )
        .map_err(|_| failure("stalePreset"))?;
        retained_ids.extend(old.resources.iter().map(|item| item.resource_id.clone()));
        if old.resource_id != preset.resource_id {
            return Err(failure("stalePreset"));
        }
    } else if previous_preset.is_some() {
        return Err(failure("duplicateName"));
    }
    let catalog = read_library_at_home(home)?;
    if catalog.resources.iter().any(|resource| {
        resource.kind == "preset"
            && resource.id != preset.resource_id
            && resource.name.to_lowercase() == preset.name.to_lowercase()
    }) {
        return Err(failure("duplicateName"));
    }
    for reference in preset.resources.iter().filter(|_| !details_only) {
        catalog
            .resources
            .iter()
            .find(|resource| resource.id == reference.resource_id && (resource.access != "readOnly" || retained_ids.contains(&resource.id)))
            .ok_or_else(|| failure("missingResource"))?;
    }
    let entry = json!({"type":"preset", "path":relative, "status":"active"});
    let next_preset =
        serde_json::to_string_pretty(preset).map_err(|_| AppError::operation_failed())?;
    let journal = PresetWriteJournal {
        resource_id: preset.resource_id.clone(),
        previous_preset,
        next_preset_checksum: sha256(next_preset.as_bytes()),
    };
    let backup = serde_json::to_string(&journal).map_err(|_| AppError::operation_failed())?;
    if [next_preset.len(), backup.len()]
        .iter()
        .any(|size| *size as u64 > MAX_TEXT_FILE_BYTES)
    {
        return Err(AppError::precondition_failed());
    }
    for directory in ["presets", "preset-backups"] {
        fs::create_dir_all(guarded_library_path(home, directory)?)
            .map_err(|_| AppError::operation_failed())?;
        guarded_library_path(home, directory)?;
    }
    let sequence = ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let backup_relative = format!(
        "preset-backups/{}-{}-{sequence}.json",
        chrono::Utc::now().timestamp_micros(),
        std::process::id()
    );
    let backup_path = guarded_library_path(home, &backup_relative)?;
    super::filesystem::write_file_if_absent(&backup_path, backup.as_bytes())?;
    let mut backup_budget = MAX_TEXT_FILE_BYTES;
    if read_text(&backup_path, &mut backup_budget)? != backup {
        return Err(failure("backupFailed"));
    }
    if read_optional(home, &relative)? != journal.previous_preset {
        return Err(failure("stalePreset"));
    }
    let journal_path = guarded_library_path(home, JOURNAL_PATH)?;
    replace_file_atomically(&journal_path, backup.as_bytes())?;
    let write_result = (|| {
        replace_file_atomically(
            &guarded_library_path(home, &relative)?,
            next_preset.as_bytes(),
        )?;
        Ok::<(), AppError>(())
    })();
    recover_pending(home)?;
    write_result?;
    let mut resource_budget = MAX_TEXT_FILE_BYTES;
    read_resource(home, &preset.resource_id, &entry, &mut resource_budget)
}

#[cfg(test)]
mod tests;

pub(crate) fn remove_preset_at_home(home: &Path, id: &str) -> Result<(), AppError> {
    super::library_instruction::recover_delete(home)?;
    recover_pending(home)?;
    let relative = preset_relative_path(id)?;
    let text = read_optional(home, &relative)?.ok_or_else(AppError::not_found)?;
    let preset: PresetDefinition = serde_json::from_str(&text).map_err(|_| AppError::invalid_request())?;
    if preset.resource_id != id { return Err(AppError::precondition_failed()); }
    // 只删除定义，保留引用的资源及已写入配置。 / Delete only the definition, preserving resources and applied configuration.
    super::library_archive::set(home, id, false)?;
    fs::remove_file(guarded_library_path(home, &relative)?).map_err(|_| AppError::operation_failed())
}

// 通用性按引用推导，读取不回写，保存时统一持久化。 / Derive scope on read without writes; normalize when saving.
pub(crate) fn normalize_scope(preset: &mut PresetDefinition) {
    if !preset.resources.iter().any(|reference| reference.resource_id.starts_with("plugin/")) { preset.agent_id = "all".into(); }
}


pub(crate) fn update_details_at_home(home: &Path, request: &crate::models::preset::UpdatePresetDetailsRequest) -> Result<LibraryResource, AppError> {
    super::library_instruction::recover_delete(home)?;
    recover_pending(home)?;
    if request.name.is_some() == request.description.is_some() { return Err(AppError::invalid_request()); }
    let relative = preset_relative_path(&request.resource_id)?;
    let text = read_optional(home, &relative)?.ok_or_else(AppError::not_found)?;
    if sha256(text.as_bytes()) != request.expected_checksum { return Err(failure("stalePreset")); }
    let mut preset: PresetDefinition = serde_json::from_str(&text).map_err(|_| AppError::invalid_request())?;
    if preset.resource_id != request.resource_id { return Err(AppError::precondition_failed()); }
    if let Some(name) = &request.name {
        if name.chars().any(char::is_control) { return Err(AppError::invalid_request()); }
        preset.name = name.trim().into();
    }
    if let Some(description) = &request.description {
        if description.chars().any(char::is_control) { return Err(AppError::invalid_request()); }
        preset.description = Some(description.trim().into());
    }
    // 元数据编辑保留身份和引用，复用原事务及过期检查。 / Preserve identity/references and reuse transactional freshness checks.
    save_preset_inner(home, &SavePresetRequest { preset, expected_checksum: Some(request.expected_checksum.clone()) }, true)
}

// 仅移除当前只读引用，其他字段和引用不变。 / Remove only currently read-only references.
pub(crate) fn remove_readonly_references(home: &Path, id: &str, expected: &str) -> Result<LibraryResource, AppError> {
    recover_pending(home)?;
    let text = read_optional(home, &preset_relative_path(id)?)?.ok_or_else(AppError::not_found)?;
    if sha256(text.as_bytes()) != expected { return Err(failure("stalePreset")); }
    let mut preset: PresetDefinition = serde_json::from_str(&text).map_err(|_| AppError::invalid_request())?;
    if preset.resource_id != id { return Err(AppError::precondition_failed()); }
    let catalog = read_library_at_home(home)?;
    preset.resources.retain(|reference| !catalog.resources.iter().any(|item| item.id == reference.resource_id && item.access == "readOnly"));
    preset.skill_modes.retain(|id, _| preset.resources.iter().any(|item| &item.resource_id == id));
    save_preset_inner(home, &SavePresetRequest { preset, expected_checksum: Some(expected.into()) }, true)
}
