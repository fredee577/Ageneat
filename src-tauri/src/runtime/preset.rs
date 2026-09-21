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
use serde_json::{json, Value};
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
    if !boundary(&preset.agent_id)?.native_agent {
        return Err(failure("unsupportedAgent"));
    }
    if preset.resources.is_empty() || preset.resources.len() > 256 {
        return Err(failure("emptySelection"));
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
                if reference.order.is_some()
                    || reference
                        .version
                        .as_ref()
                        .is_some_and(|version| version.trim().is_empty() || version.len() > 200)
                {
                    return Err(failure("invalidVersion"));
                }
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
    previous_registry: Option<String>,
    next_preset_checksum: String,
    next_registry_checksum: String,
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

// 写入前保存两份旧内容；中断后只在文件仍匹配本事务时恢复。 / Snapshot both files before writing; recover only while files match this transaction.
pub(crate) fn recover_pending(home: &Path) -> Result<(), AppError> {
    let Some(text) = read_optional(home, JOURNAL_PATH)? else {
        return Ok(());
    };
    let journal: PresetWriteJournal =
        serde_json::from_str(&text).map_err(|_| failure("recoveryFailed"))?;
    let relative = preset_relative_path(&journal.resource_id)?;
    let preset = read_optional(home, &relative)?;
    let registry = read_optional(home, "registry.json")?;
    let preset_done = checksum(&preset).as_deref() == Some(&journal.next_preset_checksum);
    let registry_done = checksum(&registry).as_deref() == Some(&journal.next_registry_checksum);
    if (!preset_done && checksum(&preset) != checksum(&journal.previous_preset))
        || (!registry_done && checksum(&registry) != checksum(&journal.previous_registry))
    {
        return Err(failure("recoveryFailed"));
    }
    if !(preset_done && registry_done) {
        for (path, previous) in [
            (&relative[..], &journal.previous_preset),
            ("registry.json", &journal.previous_registry),
        ] {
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
    recover_pending(home)?;
    validate_definition(&request.preset)?;
    let preset = &request.preset;
    let relative = preset_relative_path(&preset.resource_id)?;
    let previous_preset = read_optional(home, &relative)?;
    let previous_registry = read_optional(home, "registry.json")?;
    let mut registry: Value = match &previous_registry {
        Some(text) => serde_json::from_str(text).map_err(|_| AppError::precondition_failed())?,
        None => json!({"schemaVersion":"1.0", "entries":{}}),
    };
    let entries = registry["entries"]
        .as_object()
        .ok_or_else(AppError::precondition_failed)?;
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
        if old.resource_id != preset.resource_id
            || old.name != preset.name
            || old.description != preset.description
            || entries.get(&preset.resource_id).is_none_or(|entry| {
                entry["path"].as_str() != Some(&relative)
                    || entry["status"] != "active"
                    || entry["type"] != "preset"
            })
        {
            return Err(failure("stalePreset"));
        }
    } else if previous_preset.is_some() || entries.contains_key(&preset.resource_id) {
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
    for reference in &preset.resources {
        let resource = catalog
            .resources
            .iter()
            .find(|resource| resource.id == reference.resource_id)
            .ok_or_else(|| failure("missingResource"))?;
        if resource.kind == "plugin"
            && resource
                .version
                .as_ref()
                .zip(reference.version.as_ref())
                .is_some_and(|(current, saved)| current != saved)
        {
            return Err(failure("versionChanged"));
        }
    }
    let entry = json!({"type":"preset", "path":relative, "description":preset.description.clone().unwrap_or_default(), "status":"active", "summary":{"name":preset.name, "agentId":preset.agent_id, "resourceCount":preset.resources.len()}});
    registry["entries"][&preset.resource_id] = entry.clone();
    registry["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
    let next_preset =
        serde_json::to_string_pretty(preset).map_err(|_| AppError::operation_failed())?;
    let next_registry =
        serde_json::to_string_pretty(&registry).map_err(|_| AppError::operation_failed())?;
    let journal = PresetWriteJournal {
        resource_id: preset.resource_id.clone(),
        previous_preset,
        previous_registry,
        next_preset_checksum: sha256(next_preset.as_bytes()),
        next_registry_checksum: sha256(next_registry.as_bytes()),
    };
    let backup = serde_json::to_string(&journal).map_err(|_| AppError::operation_failed())?;
    if [next_preset.len(), next_registry.len(), backup.len()]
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
    if read_optional(home, &relative)? != journal.previous_preset
        || read_optional(home, "registry.json")? != journal.previous_registry
    {
        return Err(failure("stalePreset"));
    }
    let journal_path = guarded_library_path(home, JOURNAL_PATH)?;
    replace_file_atomically(&journal_path, backup.as_bytes())?;
    let write_result = (|| {
        replace_file_atomically(
            &guarded_library_path(home, &relative)?,
            next_preset.as_bytes(),
        )?;
        replace_file_atomically(
            &guarded_library_path(home, "registry.json")?,
            next_registry.as_bytes(),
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
