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
        super::library_skill_delete::recover(&home)?;
        super::library_instruction::recover_delete(&home)?;
        super::preset::recover_pending(&home)?;
        read_library_at_home(&home)
    })
}

// 每轮读取构建内存目录；不持久化路径索引。 / Build an in-memory catalog per load, without a persisted path index.
pub(crate) struct LibraryInventory {
    pub catalog: LibraryCatalog,
    paths: std::collections::BTreeMap<String, String>,
    rejected: std::collections::BTreeSet<String>,
}

impl LibraryInventory {
    pub fn record_written(&mut self, id: &str, path: String) {
        self.paths.insert(id.to_owned(), path);
    }
    pub fn path(&self, id: &str) -> Result<Option<&str>, AppError> {
        if self.rejected.contains(id) {
            return Err(AppError::precondition_failed());
        }
        Ok(self.paths.get(id).map(String::as_str))
    }
}

pub(crate) fn read_library_at_home(home: &Path) -> Result<LibraryCatalog, AppError> {
    Ok(discover_library(home)?.catalog)
}

pub(crate) fn discover_library(home: &Path) -> Result<LibraryInventory, AppError> {
    let mut inventory = LibraryInventory {
        catalog: LibraryCatalog {
            resources: Vec::new(),
            unavailable_count: 0,
            issues: Vec::new(),
        },
        paths: Default::default(),
        rejected: Default::default(),
    };
    let mut budget = 16 * MAX_TEXT_FILE_BYTES;
    let mut remaining = MAX_SCANNED_FILE_COUNT;
    let mut seen = std::collections::BTreeSet::new();
    for (root, kind) in [
        ("instructions", "instruction"),
        ("skills", "skill"),
        ("mcp", "mcp"),
        ("plugins", "plugin"),
    ] {
        discover_directory(
            home,
            root,
            kind,
            0,
            &mut remaining,
            &mut budget,
            &mut seen,
            &mut inventory,
        )?;
    }
    read_presets(home, &mut inventory.catalog)?;
    inventory.catalog.issues.sort_by(|a, b| a.path.cmp(&b.path).then(a.reason.cmp(&b.reason)));
    Ok(inventory)
}

fn discover_directory(
    home: &Path,
    relative: &str,
    kind: &str,
    depth: usize,
    remaining: &mut usize,
    budget: &mut u64,
    seen: &mut std::collections::BTreeSet<String>,
    inventory: &mut LibraryInventory,
) -> Result<(), AppError> {
    if depth > 32 {
        return Err(AppError::precondition_failed());
    }
    let directory = guarded_library_path(home, relative)?;
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(AppError::operation_failed()),
    };
    let mut bounded = Vec::new();
    for entry in entries {
        if bounded.len() >= *remaining {
            return Err(AppError::precondition_failed());
        }
        bounded.push(entry.map_err(|_| AppError::operation_failed())?);
    }
    let mut entries = bounded;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        if *remaining == 0 {
            return Err(AppError::precondition_failed());
        }
        *remaining -= 1;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = format!("{relative}/{name}");
        let file_type = entry
            .file_type()
            .map_err(|_| AppError::operation_failed())?;
        if file_type.is_symlink() {
            record_issue(home, &mut inventory.catalog, kind, &path, &AppError::path_out_of_bounds().with_reason("symlink"));
            continue;
        }
        if file_type.is_dir() && kind == "instruction" {
            discover_directory(
                home,
                &path,
                kind,
                depth + 1,
                remaining,
                budget,
                seen,
                inventory,
            )?;
            continue;
        }
        let identity = if kind == "instruction" && file_type.is_file() && name.ends_with(".md") {
            read_text(&guarded_library_path(home, &path)?, budget).and_then(|text| {
                let (header, _) = split_frontmatter(&text);
                frontmatter_value(header, "resourceId").ok_or_else(|| AppError::precondition_failed().with_reason("missingIdentity"))
            })
        } else if kind != "instruction" && file_type.is_dir() {
            let meta = entry.path().join("resource-meta.json");
            if fs::symlink_metadata(&meta)
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
            {
                discover_directory(
                    home,
                    &path,
                    kind,
                    depth + 1,
                    remaining,
                    budget,
                    seen,
                    inventory,
                )?;
                continue;
            }
            guarded_library_path(home, &format!("{path}/resource-meta.json")).and_then(|meta| {
                let value: Value = serde_json::from_str(&read_text(&meta, budget)?)
                    .map_err(json_read_error)?;
                value["resourceId"]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| AppError::precondition_failed().with_reason("missingIdentity"))
            })
        } else {
            continue;
        };
        let id = match identity { Ok(id) => id, Err(error) => { record_issue(home, &mut inventory.catalog, kind, &path, &error); continue; } };
        // 重复身份全部排除，写入时不能将其当作新资源。 / Reject every duplicate identity; writes must not treat it as new.
        if !seen.insert(id.clone()) {
            if let Some(previous) = inventory.paths.remove(&id) {
                inventory
                    .catalog
                    .resources
                    .retain(|resource| resource.id != id);
                record_issue(home, &mut inventory.catalog, kind, &previous, &AppError::precondition_failed().with_reason("duplicateIdentity"));
            }
            inventory.rejected.insert(id);
            record_issue(home, &mut inventory.catalog, kind, &path, &AppError::precondition_failed().with_reason("duplicateIdentity"));
            continue;
        }
        match read_resource(
            home,
            &id,
            &serde_json::json!({"type": kind, "path": path}),
            budget,
        ) {
            Ok(resource) => {
                inventory.paths.insert(id, path);
                inventory.catalog.resources.push(resource);
            }
            Err(error) => {
                inventory.rejected.insert(id);
                record_issue(home, &mut inventory.catalog, kind, &path, &error);
            }
        }
    }
    Ok(())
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
        let issue_path = entry.as_ref().ok().map(|entry| format!("presets/{}", entry.file_name().to_string_lossy())).unwrap_or_else(|| "presets".into());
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
            Err(error) => record_issue(home, catalog, "preset", &issue_path, &error),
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
        let mut preset: crate::models::preset::PresetDefinition =
            serde_json::from_str(&text).map_err(json_read_error)?;
        super::preset::validate_definition(&preset)?;
        super::preset::normalize_scope(&mut preset);
        if preset.resource_id != id {
            return Err(AppError::precondition_failed().with_reason("identityMismatch"));
        }
        return Ok(LibraryResource {
            source: None,
            note: preset.note.clone(),
            access: "managed".into(),
            id: id.to_owned(),
            kind: kind.to_owned(),
            name: preset.name.clone(),
            description: String::new(),
            path: format!("~/.ageneat/library/{relative}"),
            tags: vec![],
            estimated_tokens: 0,
            version: None,
            skill_metrics: None,
            checksum: Some(super::filesystem::sha256(text.as_bytes())),
            preset: Some(preset),
        });
    }
    let mut access = "managed".to_string();
    let mut source = None;
    let mut note = None;
    let mut version = None;
    let mut description = String::new();
    let mut tags = Vec::new();
    let mut estimated_tokens = 0;
    let mut skill_metrics = None;
    let mut name = id.rsplit('/').next().unwrap_or(id).to_owned();
    if kind == "instruction" {
        let text = read_text(&path, budget)?;
        let (frontmatter, body) = split_frontmatter(&text);
        if let Some(value) = frontmatter_value(frontmatter, "name").filter(|value| !value.trim().is_empty()) { name = value; }
        for (field, expected) in [("resourceId", id), ("type", kind)] {
            if frontmatter_value(frontmatter, field).is_some_and(|value| value != expected) {
                return Err(AppError::precondition_failed().with_reason("identityMismatch"));
            }
        }
        if let Some(value) = frontmatter_value(frontmatter, "note") {
            if !matches!(value.as_str(), "|" | ">" | "|-" | ">-") {
                note = Some(value);
            }
        }
        tags = frontmatter_tags(frontmatter);
        estimated_tokens = estimate_text_tokens(body.as_bytes());
    } else {
        let meta_path = guarded_library_path(home, &format!("{relative}/resource-meta.json"))?;
        let meta: Value = serde_json::from_str(&read_text(&meta_path, budget)?)
            .map_err(json_read_error)?;
        if meta["resourceId"].as_str() != Some(id) || meta["type"].as_str() != Some(kind) {
            return Err(AppError::precondition_failed().with_reason("identityMismatch"));
        }
        access = super::resource_policy::metadata_access(&meta);
        note = meta["note"].as_str().map(str::to_owned);
        source = serde_json::from_value(meta["source"].clone()).ok();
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
            let (native_name, native_description) = super::skill::skill_frontmatter_fields(&skill);
            description = native_description.unwrap_or_default();
            // 只更新正文派生统计，不遍历 Skill 包；身份及目录统计保留。 / Refresh text-derived metrics only; preserve identity and package statistics.
            if let Some(metrics) = skill_metrics.as_mut() {
                let preload_name = native_name.filter(|value| !value.is_empty()).unwrap_or_else(|| name.clone());
                metrics.preload_bytes = (preload_name.len() + if description.is_empty() { 0 } else { 1 + description.len() }) as u64;
                metrics.full_load_bytes = skill.len() as u64;
            }
            // 显式标签覆盖原始标签，允许删除；未编辑时沿用正文元数据。 / Explicit tags override source tags so removals persist; otherwise use frontmatter.
            if !meta["tags"].is_array() {
                tags.extend(frontmatter_tags(split_frontmatter(&skill).0));
            }
        }
    }
    tags.sort();
    tags.dedup();
    Ok(LibraryResource {
        source,
        note,
        access,
        id: id.to_owned(),
        kind: kind.to_owned(),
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

// 仅返回字段名，不把配置值或密钥放入错误信息。 / Report field names, never configuration values or secrets.
fn json_read_error(error: serde_json::Error) -> AppError {
    let message = error.to_string();
    for (prefix, reason) in [("unknown field `", "unknownField"), ("missing field `", "missingField")] {
        if let Some(rest) = message.strip_prefix(prefix) {
            let mut result = AppError::precondition_failed().with_reason(reason);
            result.params.insert("field".into(), rest.split('`').next().unwrap_or("").into());
            return result;
        }
    }
    AppError::precondition_failed().with_reason(if error.is_syntax() || error.is_eof() { "invalidJson" } else { "invalidStructure" })
}

fn record_issue(home: &Path, catalog: &mut LibraryCatalog, kind: &str, relative: &str, error: &AppError) {
    let fallback = Path::new(relative).file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let metadata = if kind == "preset" || kind == "instruction" { relative.to_owned() } else { format!("{relative}/resource-meta.json") };
    let mut name_budget = MAX_TEXT_FILE_BYTES;
    let name = guarded_library_path(home, &metadata).ok()
        .and_then(|path| read_text(&path, &mut name_budget).ok())
        .and_then(|text| if kind == "instruction" { frontmatter_value(split_frontmatter(&text).0, "name") }
            else { serde_json::from_str::<Value>(&text).ok().and_then(|value| value["name"].as_str().map(str::to_owned)) })
        .filter(|name| !name.trim().is_empty()).unwrap_or(fallback);
    catalog.unavailable_count += 1;
    catalog.issues.push(crate::models::library::LibraryReadIssue {
        kind: kind.into(), name, path: format!("~/.ageneat/library/{relative}"),
        reason: error.params.get("reason").and_then(Value::as_str).unwrap_or(match error.code {
            "pathOutOfBounds" => "unsafePath", "operationFailed" => "readFailed", _ => "invalidStructure",
        }).into(),
        field: error.params.get("field").and_then(Value::as_str).map(str::to_owned),
    });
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
    let file = fs::File::open(path).map_err(|error| AppError::operation_failed().with_reason(match error.kind() {
        std::io::ErrorKind::NotFound => "missingFile",
        std::io::ErrorKind::PermissionDenied => "permissionDenied",
        _ => "readFailed",
    }))?;
    let meta = file.metadata().map_err(|_| AppError::operation_failed())?;
    if !meta.is_file() { return Err(AppError::precondition_failed().with_reason("notFile")); }
    if meta.len() > MAX_TEXT_FILE_BYTES { return Err(AppError::precondition_failed().with_reason("fileTooLarge")); }
    if meta.len() > *budget { return Err(AppError::precondition_failed().with_reason("readBudgetExceeded")); }
    let mut text = String::new();
    file.take(MAX_TEXT_FILE_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|error| AppError::operation_failed().with_reason(if error.kind() == std::io::ErrorKind::InvalidData { "invalidEncoding" } else { "readFailed" }))?;
    if text.len() as u64 > MAX_TEXT_FILE_BYTES || text.len() as u64 > *budget {
        return Err(AppError::precondition_failed());
    }
    *budget -= text.len() as u64;
    Ok(text)
}

pub(crate) fn split_frontmatter(text: &str) -> (&str, &str) {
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

pub(crate) fn frontmatter_value(frontmatter: &str, field: &str) -> Option<String> {
    let prefix = format!("{field}:");
    frontmatter.lines().find_map(|line| {
        line.strip_prefix(&prefix)
            .map(|value| {
                if matches!(field, "description" | "note") {
                    if let Ok(decoded) = serde_json::from_str::<String>(value.trim()) { return decoded; }
                }
                super::skill::trim_frontmatter_value(value)
            })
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
            if let Ok(values) = serde_json::from_str::<Vec<String>>(value) {
                tags.extend(values);
            } else if value.starts_with('[') && value.ends_with(']') {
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
