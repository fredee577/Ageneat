use super::{
    constants::DATA_SCHEMA_VERSION, filesystem::replace_file_atomically,
    resource::plugin_library_path,
};
use crate::errors::{AppError, FilesystemOperation};
use crate::models::resource_organize::PreparedPluginCandidate;
use chrono::{SecondsFormat, Utc};
use std::{fs, path::Path};

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PluginImportOutcome {
    Added,
    Updated,
    Unchanged,
}

// 只写 Library；来源校验由准备阶段完成，原生启停由调用流程独立执行。 / Write Library only; preparation validates sources and callers handle native activation separately.
pub(crate) fn store(
    library_root: &Path,
    candidate: &PreparedPluginCandidate,
) -> Result<PluginImportOutcome, AppError> {
    let resource_id = &candidate.resource_id;
    let relative = plugin_library_path(resource_id);
    if !super::path_guard::is_safe_relative_path(&relative) {
        return Err(AppError::invalid_request());
    }
    let path = library_root.join(&relative);
    let mut checked = library_root.to_path_buf();
    for part in std::iter::once("").chain(relative.split('/')) {
        checked.push(part);
        match fs::symlink_metadata(&checked) {
            Ok(meta) if !meta.is_dir() || meta.file_type().is_symlink() => {
                return Err(AppError::invalid_request())
            }
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(AppError::operation_failed())
            }
            _ => {}
        }
    }
    let meta_path = path.join("resource-meta.json");
    let previous = match fs::symlink_metadata(&meta_path) {
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => Some(
            serde_json::from_slice::<serde_json::Value>(
                &fs::read(&meta_path).map_err(|_| AppError::operation_failed())?,
            )
            .map_err(|_| AppError::invalid_request())?,
        ),
        Ok(_) => return Err(AppError::invalid_request()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return Err(AppError::operation_failed()),
    };
    if previous.as_ref().is_some_and(|meta| {
        meta["spec"]["definitionChecksum"].as_str() == Some(&candidate.checksum)
    }) {
        return Ok(PluginImportOutcome::Unchanged);
    }
    let mut tags: Vec<String> = if let Some(meta) = &previous {
        serde_json::from_value(meta.get("tags").cloned().unwrap_or(serde_json::json!([])))
            .map_err(|_| AppError::invalid_request())?
    } else {
        let mut tags = candidate.candidate.tags.clone();
        tags.push(candidate.candidate.agent_id.clone());
        tags
    };
    for tag in &mut tags {
        *tag = tag.trim().to_owned();
    }
    tags.retain(|tag| !tag.is_empty());
    if tags.iter().any(|tag| tag.contains(['\r', '\n', '\0'])) {
        return Err(AppError::invalid_request());
    }
    tags.sort();
    tags.dedup();
    fs::create_dir_all(&path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &path, &error))?;
    let manifest = &candidate.candidate.manifest;
    let catalog = &candidate.candidate.catalog;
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
    let mut metadata = serde_json::json!({ "schemaVersion": DATA_SCHEMA_VERSION, "resourceId": resource_id, "type": "plugin", "name": candidate.candidate.name, "description": description, "importOrigin": "native", "source": { "observedPath": candidate.candidate.original_path, "discoveredBy": candidate.candidate.agent_id }, "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true), "spec": { "definitionChecksum": candidate.checksum, "identifier": candidate.candidate.identifier, "manifestStatus": manifest_status, "plugin": manifest } });
    metadata["tags"] = serde_json::json!(tags);
    if let Some(meta) = &previous {
        for key in ["createdAt", "note"] {
            if let Some(value) = meta.get(key) {
                metadata[key] = value.clone();
            }
        }
    }
    // 元数据最后发布，未完成的新资源不参与发现。 / Publish metadata last so incomplete new resources stay undiscoverable.
    replace_file_atomically(
        &path.join("catalog.json"),
        &serde_json::to_vec_pretty(&catalog).map_err(|_| AppError::operation_failed())?,
    )?;
    replace_file_atomically(
        &path.join("resource-meta.json"),
        &serde_json::to_vec_pretty(&metadata).map_err(|_| AppError::operation_failed())?,
    )?;
    Ok(if previous.is_some() {
        PluginImportOutcome::Updated
    } else {
        PluginImportOutcome::Added
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::resource_organize::NativePluginOrganizeCandidate;

    #[test]
    fn creation_merges_tags_updates_preserve_edits_and_never_change_native_files() {
        let home =
            std::env::temp_dir().join(format!("ageneat-plugin-import-{}", uuid::Uuid::new_v4()));
        let root = home.join(".ageneat/library");
        fs::create_dir_all(&root).unwrap();
        let native = home.join("settings.json");
        fs::write(&native, "enabled").unwrap();
        let mut candidate = PreparedPluginCandidate {
            candidate: NativePluginOrganizeCandidate {
                agent_id: "claude".into(),
                name: "demo".into(),
                identifier: "demo@market".into(),
                tags: vec![" research ".into(), "claude".into(), "research".into()],
                native_enabled: true,
                settings_path: "settings.json".into(),
                ..Default::default()
            },
            checksum: "one".into(),
            resource_id: "plugin/claude/demo".into(),
            library_action: "new".into(),
            library_status: "new".into(),
            user_enabled: true,
        };
        assert_eq!(
            store(&root, &candidate).unwrap(),
            PluginImportOutcome::Added
        );
        let path = root.join("plugins/claude/demo/resource-meta.json");
        let mut meta: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(meta["tags"], serde_json::json!(["claude", "research"]));
        meta["tags"] = serde_json::json!(["custom"]);
        meta["note"] = serde_json::json!("keep note");
        fs::write(&path, serde_json::to_vec(&meta).unwrap()).unwrap();
        assert_eq!(
            store(&root, &candidate).unwrap(),
            PluginImportOutcome::Unchanged
        );
        candidate.checksum = "two".into();
        assert_eq!(
            store(&root, &candidate).unwrap(),
            PluginImportOutcome::Updated
        );
        let updated: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(updated["tags"], meta["tags"]);
        assert_eq!(updated["note"], meta["note"]);
        assert_eq!(updated["createdAt"], meta["createdAt"]);
        assert_eq!(fs::read_to_string(native).unwrap(), "enabled");
        fs::remove_dir_all(home).unwrap();
    }
}
