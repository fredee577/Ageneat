use super::{
    constants::{MAX_SCANNED_FILE_COUNT, MAX_TEXT_FILE_BYTES},
    new_instruction::estimate_text_tokens,
    path_guard::is_safe_relative_path,
};
use crate::{
    errors::AppError,
    models::library::{LibraryCatalog, LibraryResource, SkillMetrics},
};
use serde_json::Value;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

pub(crate) fn read_library() -> Result<LibraryCatalog, AppError> {
    let home = crate::platform::current_user_home()?;
    super::with_write_lock(|| {
        super::preset::recover_pending(&home)?;
        read_library_at_home(&home)
    })
}

// Preset 从目录读取，其他资源沿用 Registry。 / Read presets from their directory; other resources use the registry.
pub(crate) fn read_library_at_home(home: &Path) -> Result<LibraryCatalog, AppError> {
    let registry_path = guarded_library_path(home, "registry.json")?;
    let mut catalog = LibraryCatalog {
        resources: Vec::new(),
        unavailable_count: 0,
    };
    if !registry_path
        .try_exists()
        .map_err(|_| AppError::operation_failed())?
    {
        read_presets(home, &mut catalog)?;
        return Ok(catalog);
    }
    let mut budget = 16 * MAX_TEXT_FILE_BYTES;
    let registry: Value = serde_json::from_str(&read_text(&registry_path, &mut budget)?)
        .map_err(|_| AppError::precondition_failed())?;
    let entries = registry["entries"]
        .as_object()
        .ok_or_else(AppError::precondition_failed)?;
    if entries.len() > MAX_SCANNED_FILE_COUNT {
        return Err(AppError::precondition_failed());
    }
    for (id, entry) in entries {
        if entry["status"].as_str() != Some("active") {
            continue;
        }
        if !matches!(
            entry["type"].as_str(),
            Some("instruction" | "skill" | "plugin" | "mcp")
        ) {
            continue;
        }
        match read_resource(home, id, entry, &mut budget) {
            Ok(resource) => catalog.resources.push(resource),
            Err(_) => catalog.unavailable_count += 1,
        }
    }
    read_presets(home, &mut catalog)?;
    Ok(catalog)
}

fn read_presets(home: &Path, catalog: &mut LibraryCatalog) -> Result<(), AppError> {
    let directory = guarded_library_path(home, "presets")?;
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(AppError::operation_failed()),
    };
    let mut budget = 16 * MAX_TEXT_FILE_BYTES;
    for (index, entry) in entries.enumerate() {
        if index >= MAX_SCANNED_FILE_COUNT {
            return Err(AppError::precondition_failed());
        }
        let result = (|| -> Result<Option<LibraryResource>, AppError> {
            let entry = entry.map_err(|_| AppError::operation_failed())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(slug) = name.strip_suffix(".json") else {
                return Ok(None);
            };
            let kind = entry
                .file_type()
                .map_err(|_| AppError::operation_failed())?;
            if kind.is_dir() {
                return Ok(None);
            }
            if !kind.is_file() {
                return Err(AppError::path_out_of_bounds());
            }
            let id = format!("preset/{slug}");
            let relative = super::preset::preset_relative_path(&id)?;
            let descriptor = serde_json::json!({"type": "preset", "path": relative});
            read_resource(home, &id, &descriptor, &mut budget).map(Some)
        })();
        match result {
            Ok(Some(resource)) => catalog.resources.push(resource),
            Ok(None) => (),
            Err(_) => catalog.unavailable_count += 1,
        }
    }
    Ok(())
}

pub(crate) fn read_resource(
    home: &Path,
    id: &str,
    entry: &Value,
    budget: &mut u64,
) -> Result<LibraryResource, AppError> {
    let kind = entry["type"]
        .as_str()
        .ok_or_else(AppError::precondition_failed)?;
    if !id.starts_with(&format!("{kind}/")) || !is_safe_relative_path(id) {
        return Err(AppError::invalid_request());
    }
    let relative = entry["path"]
        .as_str()
        .ok_or_else(AppError::precondition_failed)?;
    let root = match kind {
        "instruction" => "instructions/",
        "skill" => "skills/",
        "plugin" => "plugins/",
        "mcp" => "mcp/",
        "preset" => "presets/",
        _ => return Err(AppError::invalid_request()),
    };
    if !relative.starts_with(root) {
        return Err(AppError::path_out_of_bounds());
    }
    let path = guarded_library_path(home, relative)?;
    if kind == "preset" {
        if relative != super::preset::preset_relative_path(id)? {
            return Err(AppError::path_out_of_bounds());
        }
        let text = read_text(&path, budget)?;
        let preset: crate::models::preset::PresetDefinition =
            serde_json::from_str(&text).map_err(|_| AppError::precondition_failed())?;
        super::preset::validate_definition(&preset)?;
        if preset.resource_id != id {
            return Err(AppError::precondition_failed());
        }
        return Ok(LibraryResource {
            id: id.to_owned(),
            kind: kind.to_owned(),
            name: preset.name.clone(),
            description: preset.description.clone().unwrap_or_default(),
            path: format!("~/.ageneat/library/{relative}"),
            tags: vec![],
            estimated_tokens: 0,
            version: None,
            skill_metrics: None,
            scope: None,
            checksum: Some(super::filesystem::sha256(text.as_bytes())),
            preset: Some(preset),
        });
    }
    let mut scope = None;
    let mut version = None;
    let mut description = String::new();
    let mut tags = Vec::new();
    let mut estimated_tokens = 0;
    let mut skill_metrics = None;
    let mut name = id.rsplit('/').next().unwrap_or(id).to_owned();
    if kind == "instruction" {
        let text = read_text(&path, budget)?;
        let (frontmatter, body) = split_frontmatter(&text);
        scope = frontmatter_value(frontmatter, "scope");
        for (field, expected) in [("resourceId", id), ("type", kind)] {
            if frontmatter_value(frontmatter, field).is_some_and(|value| value != expected) {
                return Err(AppError::precondition_failed());
            }
        }
        if let Some(value) = frontmatter_value(frontmatter, "description") {
            if !matches!(value.as_str(), "|" | ">" | "|-" | ">-") {
                description = value;
            }
        }
        tags = frontmatter_tags(frontmatter);
        estimated_tokens = estimate_text_tokens(body.as_bytes());
    } else {
        let meta_path = guarded_library_path(home, &format!("{relative}/resource-meta.json"))?;
        let meta: Value = serde_json::from_str(&read_text(&meta_path, budget)?)
            .map_err(|_| AppError::precondition_failed())?;
        if meta["resourceId"].as_str() != Some(id) || meta["type"].as_str() != Some(kind) {
            return Err(AppError::precondition_failed());
        }
        if let Some(value) = meta["description"].as_str() {
            description = value.to_owned();
        }
        if let Some(value) = meta["name"].as_str() {
            name = value.to_owned();
        }
        if let Some(values) = meta["tags"].as_array() {
            tags = values
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect();
        }
        if kind == "plugin" {
            version = meta["spec"]["plugin"]["version"]
                .as_str()
                .filter(|value| !value.trim().is_empty())
                .map(str::to_owned);
        }
        if kind == "skill" {
            skill_metrics = parse_skill_metrics(&meta);
            let skill = read_text(
                &guarded_library_path(home, &format!("{relative}/SKILL.md"))?,
                budget,
            )?;
            tags.extend(frontmatter_tags(split_frontmatter(&skill).0));
        }
    }
    tags.sort();
    tags.dedup();
    Ok(LibraryResource {
        id: id.to_owned(),
        kind: kind.to_owned(),
        scope,
        name,
        description,
        path: format!("~/.ageneat/library/{relative}"),
        tags,
        estimated_tokens,
        version,
        skill_metrics,
        preset: None,
        checksum: None,
    })
}

fn parse_skill_metrics(meta: &Value) -> Option<SkillMetrics> {
    let metrics = meta["metrics"].as_object()?;
    Some(SkillMetrics {
        skill_total_bytes: metrics.get("skillTotalBytes")?.as_u64()?,
        preload_bytes: metrics.get("preloadBytes")?.as_u64()?,
        full_load_bytes: metrics.get("fullLoadBytes")?.as_u64()?,
        extra_file_count: metrics.get("extraFileCount")?.as_u64()?,
    })
}

pub(crate) fn guarded_library_path(home: &Path, relative: &str) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(relative) {
        return Err(AppError::path_out_of_bounds());
    }
    let mut current = home.to_path_buf();
    for part in Path::new(".ageneat/library").join(relative).components() {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err(AppError::path_out_of_bounds())
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(AppError::operation_failed()),
        }
    }
    Ok(current)
}

pub(crate) fn read_text(path: &Path, budget: &mut u64) -> Result<String, AppError> {
    let file = fs::File::open(path).map_err(|_| AppError::operation_failed())?;
    let meta = file.metadata().map_err(|_| AppError::operation_failed())?;
    if !meta.is_file() || meta.len() > MAX_TEXT_FILE_BYTES || meta.len() > *budget {
        return Err(AppError::precondition_failed());
    }
    let mut text = String::new();
    file.take(MAX_TEXT_FILE_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|_| AppError::operation_failed())?;
    if text.len() as u64 > MAX_TEXT_FILE_BYTES || text.len() as u64 > *budget {
        return Err(AppError::precondition_failed());
    }
    *budget -= text.len() as u64;
    Ok(text)
}

fn split_frontmatter(text: &str) -> (&str, &str) {
    let Some(first_end) = text.find('\n') else {
        return ("", text);
    };
    if text[..first_end].trim_end_matches('\r') != "---" {
        return ("", text);
    }
    let start = first_end + 1;
    let mut offset = start;
    for line in text[start..].split_inclusive('\n') {
        if line.trim_end_matches(['\r', '\n']) == "---" {
            return (&text[start..offset], &text[offset + line.len()..]);
        }
        offset += line.len();
    }
    ("", text)
}

fn frontmatter_value(frontmatter: &str, field: &str) -> Option<String> {
    let prefix = format!("{field}:");
    frontmatter.lines().find_map(|line| {
        line.strip_prefix(&prefix)
            .map(super::skill::trim_frontmatter_value)
    })
}

// 标签仅支持现有元数据的行内数组与块列表；正文不参与解析。 / Parse existing inline and block tag lists, excluding Markdown body.
fn frontmatter_tags(frontmatter: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut in_tags = false;
    for line in frontmatter.lines() {
        if let Some(value) = line.strip_prefix("tags:") {
            let value = value.trim();
            in_tags = value.is_empty();
            if value.starts_with('[') && value.ends_with(']') {
                tags.extend(
                    value[1..value.len() - 1]
                        .split(',')
                        .map(super::skill::trim_frontmatter_value)
                        .filter(|tag| !tag.is_empty()),
                );
            }
        } else if in_tags {
            if let Some(value) = line.trim_start().strip_prefix("- ") {
                let tag = super::skill::trim_frontmatter_value(value);
                if !tag.is_empty() {
                    tags.push(tag);
                }
            } else if !line.trim().is_empty() {
                in_tags = false;
            }
        }
    }
    tags
}

#[cfg(test)]
mod tests;
