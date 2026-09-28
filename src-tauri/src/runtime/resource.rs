use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use chrono::{SecondsFormat, Utc};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::backup::{BackupManifest, BackupModule, BackupPlannedOperation};
use crate::models::resource_organize::{
    NativeApiKeyOrganizeCandidate, NativeMcpOrganizeCandidate, NativePluginOrganizeCandidate,
    NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult,
    NativeResourceConflict, NativeResourceOrganizeRequest, NativeResourceOrganizeResult,
    OrganizedMcp, OrganizedPlugin, PreparedApiKeyCandidate, PreparedMcpCandidate,
    PreparedPluginCandidate, ResourceConflictDecision, ResourceConflictResolution,
};

use crate::platform::{current_platform, current_user_home};
use crate::runtime::backup::read_backup_manifest;
use crate::runtime::constants::DATA_SCHEMA_VERSION;
use crate::runtime::filesystem::{replace_file_atomically, sha256};
use crate::runtime::path_guard::{is_safe_backup_id, is_safe_relative_path};
use crate::runtime::storage::library_resource_path;
use crate::runtime::storage::{read_json_object, read_registry, read_registry_or_empty};

pub(crate) fn prepare_resources(
    request: &NativePrepareResourceOrganizeRequest,
) -> Result<NativePrepareResourceOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_resources_at_home(&user_home, request)
}

pub(crate) fn prepare_resources_at_home(
    user_home: &Path,
    request: &NativePrepareResourceOrganizeRequest,
) -> Result<NativePrepareResourceOrganizeResult, AppError> {
    let library_root = user_home.join(".ageneat/library");
    // 扫描预检可在首次初始化前运行，缺少注册表时全部视为新资源。 / Scan preflight may run before initialization; a missing registry means every resource is new.
    let registry =
        read_registry_or_empty(&library_root.join("registry.json")).map_err(|error| {
            crate::runtime::organize_error::shared_error(
                error,
                "readRegistry",
                &library_root.join("registry.json"),
            )
        })?;
    let mcps = request
        .mcps
        .iter()
        .map(|candidate| {
            prepare_mcp_candidate(user_home, candidate).map_err(|error| {
                error.organize_item(&candidate.original_path, "prepareResource", &candidate.name)
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let plugins = request
        .plugins
        .iter()
        .map(|candidate| {
            prepare_plugin_candidate(user_home, candidate).map_err(|error| {
                error.organize_item(
                    &candidate.original_path,
                    "prepareResource",
                    &candidate.identifier,
                )
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let api_keys = request
        .api_keys
        .iter()
        .map(|candidate| {
            prepare_api_key_candidate(user_home, candidate).map_err(|error| {
                error.organize_item(
                    &candidate.original_path,
                    "prepareResource",
                    &candidate.key_name,
                )
            })
        })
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
    // 同批 MCP 以名称为 Library 身份；同名不同内容必须由用户决定最终版本。 / Same-batch MCPs share a name-based Library identity, so differing content requires a user decision.
    let mut first_by_resource = BTreeMap::<String, &PreparedMcpCandidate>::new();
    for candidate in &mcps {
        if let Some(first) = first_by_resource.get(&candidate.resource_id) {
            if first.checksum != candidate.checksum {
                conflicts.push(NativeResourceConflict {
                    candidate_key: mcp_candidate_key(&candidate.candidate),
                    existing_checksum: Some(first.checksum.clone()),
                    existing_name: first.candidate.name.clone(),
                    existing_path: first.candidate.original_path.clone(),
                    existing_reveal_path: user_home
                        .join(&first.candidate.original_path)
                        .to_string_lossy()
                        .into_owned(),
                    existing_source: first.candidate.agent_id.clone(),
                    candidate_reveal_path: user_home
                        .join(&candidate.candidate.original_path)
                        .to_string_lossy()
                        .into_owned(),
                    kind: "mcp".to_owned(),
                    name: candidate.candidate.name.clone(),
                });
            }
            continue;
        }
        first_by_resource.insert(candidate.resource_id.clone(), candidate);
    }
    Ok(NativePrepareResourceOrganizeResult {
        api_keys,
        conflicts,
        mcps,
        plugins,
    })
}

pub(crate) fn organize_resources(
    request: &NativeResourceOrganizeRequest,
) -> Result<NativeResourceOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    organize_resources_at_home(&user_home, request)
}

pub(crate) fn organize_resources_at_home(
    user_home: &Path,
    request: &NativeResourceOrganizeRequest,
) -> Result<NativeResourceOrganizeResult, AppError> {
    let mut progress = crate::runtime::organize_error::OrganizeProgress::new();
    let result = (|| {
        if !is_safe_backup_id(&request.backup_id) {
            return Err(AppError::invalid_request());
        }
        progress.step("validateSource", user_home, "", false, false);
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
        // 冲突项不得借用户跳过绕开已有决策。 / User skip cannot bypass conflict decisions.
        if recomputed.mcps.iter().any(|item| {
            item.candidate.user_skip && recomputed.conflicts.iter().any(|conflict| {
                recomputed.mcps.iter().any(|peer| peer.resource_id == item.resource_id
                    && conflict.candidate_key == mcp_candidate_key(&peer.candidate))
            })
        }) {
            return Err(AppError::invalid_request());
        }
        let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
        progress.step("validateBackup", &backup_root, "", false, true);
        let manifest = read_backup_manifest(&backup_root, &request.backup_id)?;
        let mut expected_writes = BTreeMap::new();
        for candidate in &recomputed.mcps {
            progress.item(&candidate.candidate.name);
            progress.step(
                "validateSource",
                &user_home.join(&candidate.candidate.original_path),
                &candidate.candidate.original_path,
                false,
                false,
            );
            let source = candidate
                .candidate
                .source
                .as_ref()
                .ok_or_else(AppError::invalid_request)?;
            if candidate.candidate.user_skip {
                continue;
            }
            expected_writes.insert(
                (source.agent_id.clone(), source.path.clone()),
                source.checksum.clone(),
            );
            ensure_resource_backup_entry(
                &manifest,
                &source.agent_id,
                &source.path,
                BackupModule::Mcp,
            )?;
        }
        for candidate in &recomputed.plugins {
            progress.item(&candidate.candidate.identifier);
            progress.step(
                "validateSource",
                &user_home.join(&candidate.candidate.original_path),
                &candidate.candidate.original_path,
                false,
                false,
            );
            if !candidate.candidate.user_skip && (candidate.user_enabled || candidate.library_action == "register") {
                let source = candidate
                    .candidate
                    .settings
                    .as_ref()
                    .ok_or_else(AppError::invalid_request)?;
                expected_writes.insert(
                    (source.agent_id.clone(), source.path.clone()),
                    source.checksum.clone(),
                );
                ensure_resource_backup_entry(
                    &manifest,
                    &source.agent_id,
                    &source.path,
                    BackupModule::Plugin,
                )?;
            }
        }
        if request.native_writes.len() != expected_writes.len() {
            return Err(AppError::invalid_request());
        }
        for write in &request.native_writes {
            progress.step(
                "validateSettings",
                &user_home.join(&write.original_path),
                &write.original_path,
                false,
                false,
            );
            if expected_writes
                .remove(&(write.agent_id.clone(), write.original_path.clone()))
                .as_ref()
                != Some(&write.expected_checksum)
            {
                return Err(AppError::invalid_request());
            }
            let entry = manifest
                .entries
                .iter()
                .find(|entry| {
                    entry.agent_id == write.agent_id && entry.original_path == write.original_path
                })
                .ok_or_else(AppError::precondition_failed)?;
            if entry.checksum != write.expected_checksum {
                return Err(AppError::precondition_failed());
            }
            crate::runtime::source_snapshot::validate_source(
                user_home,
                &write.agent_id,
                &write.original_path,
                &write.expected_checksum,
            )?;
        }

        let library_root = user_home.join(".ageneat/library");
        let registry_path = library_root.join("registry.json");
        progress.step("readRegistry", &registry_path, "", false, true);
        let mut registry = read_registry(&registry_path)?;
        let mut organized_mcps = Vec::new();
        let mut organized_plugins = Vec::new();

        for candidate in &recomputed.mcps {
            progress.item(&candidate.candidate.name);
            progress.step(
                "validateSource",
                &user_home.join(&candidate.candidate.original_path),
                &candidate.candidate.original_path,
                false,
                false,
            );
            let key = mcp_candidate_key(&candidate.candidate);
            let decision = decisions.get(key.as_str());
            if matches!(
                decision.map(|value| value.resolution),
                Some(ResourceConflictResolution::Remove)
            ) {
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
                progress.step(
                    "writeLibrary",
                    &library_root.join(mcp_library_path(&resource_id)),
                    &candidate.candidate.original_path,
                    true,
                    false,
                );
                write_mcp_resource(&library_root, &resource_id, candidate)?;
                update_resource_registry(
                    &mut registry,
                    &resource_id,
                    "mcp",
                    &mcp_library_path(&resource_id),
                )?;
            }
            organized_mcps.push(OrganizedMcp {
                action: if candidate.candidate.user_skip { "userSkip" } else { "userScopeDisable" }.to_owned(),
                agent_id: candidate.candidate.agent_id.clone(),
                name: candidate.candidate.name.clone(),
                resource_id,
                user_state: if candidate.candidate.user_skip { "unchanged" } else { "disabled" }.to_owned(),
            });
        }
        for candidate in &recomputed.plugins {
            progress.item(&candidate.candidate.identifier);
            progress.step(
                "validateSource",
                &user_home.join(&candidate.candidate.original_path),
                &candidate.candidate.original_path,
                false,
                false,
            );
            // Plugin 定义变化自动以 Agent 最新版本更新，不进入用户冲突选择。 / Plugin definition changes automatically update from the latest Agent version without user conflict selection.
            let resource_id = candidate.resource_id.clone();
            let existing_checksum =
                existing_resource_checksum(&library_root, &registry, &candidate.resource_id)?;
            let needs_update =
                matches!(&existing_checksum, Some(checksum) if checksum != &candidate.checksum);
            let needs_register = existing_checksum.is_none();
            if needs_register || needs_update {
                progress.step(
                    "writeLibrary",
                    &library_root.join(plugin_library_path(&resource_id)),
                    &candidate.candidate.original_path,
                    true,
                    false,
                );
                write_plugin_resource(&library_root, &resource_id, candidate)?;
                update_resource_registry(
                    &mut registry,
                    &resource_id,
                    "plugin",
                    &plugin_library_path(&resource_id),
                )?;
            }
            if needs_register || needs_update || candidate.user_enabled {
                let action = if candidate.candidate.user_skip {
                    "userSkip"
                } else if needs_update && candidate.user_enabled {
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
                    user_state: if candidate.candidate.user_skip { "unchanged" } else { "disabled" }.to_owned(),
                });
            }
        }
        progress.item("");
        progress.step("writeRegistry", &registry_path, "", true, true);
        registry["updatedAt"] =
            serde_json::Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
        replace_file_atomically(
            &registry_path,
            &serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?,
        )?;
        progress.step(
            "writeApiKeys",
            &user_home.join(".ageneat/secrets/api-registry.json"),
            "",
            !recomputed.api_keys.is_empty(),
            true,
        );
        let organized_api_keys = crate::runtime::api_key_registry::collect_scanned_api_keys(user_home, &recomputed.api_keys)?;
        progress.step(
            "writeSettings",
            user_home,
            "",
            !request.native_writes.is_empty(),
            false,
        );
        crate::runtime::source_snapshot::execute_native_writes(user_home, &request.native_writes)?;
        Ok(NativeResourceOrganizeResult {
            api_keys: organized_api_keys,
            mcps: organized_mcps,
            plugins: organized_plugins,
        })
    })();
    result.map_err(|error| progress.error(error))
}

pub(crate) fn prepare_mcp_candidate(
    user_home: &Path,
    candidate: &NativeMcpOrganizeCandidate,
) -> Result<PreparedMcpCandidate, AppError> {
    validate_candidate_source(
        user_home,
        &candidate.agent_id,
        &candidate.original_path,
        candidate.source.as_ref(),
    )?;
    if !is_safe_resource_name(&candidate.name)
        || !candidate.definition.is_object()
        || candidate.definition_transport.is_empty()
    {
        return Err(AppError::invalid_request());
    }
    let checksum = json_checksum(&candidate.definition)?;
    let library_root = user_home.join(".ageneat/library");
    let registry =
        read_registry_or_empty(&library_root.join("registry.json")).map_err(|error| {
            crate::runtime::organize_error::shared_error(
                error,
                "readRegistry",
                &library_root.join("registry.json"),
            )
        })?;
    let resource_id = mcp_resource_id(&candidate.name, &candidate.definition_transport);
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
        transport: candidate.definition_transport.clone(),
    })
}

fn validate_candidate_source(
    home: &Path,
    agent_id: &str,
    path: &str,
    snapshot: Option<&crate::models::source_snapshot::SourceSnapshot>,
) -> Result<(), AppError> {
    let snapshot = snapshot.ok_or_else(AppError::invalid_request)?;
    if snapshot.agent_id != agent_id || snapshot.path != path {
        return Err(AppError::invalid_request());
    }
    crate::runtime::source_snapshot::validate_snapshot_source(home, snapshot)
}

pub(crate) fn prepare_plugin_candidate(
    user_home: &Path,
    candidate: &NativePluginOrganizeCandidate,
) -> Result<PreparedPluginCandidate, AppError> {
    validate_candidate_source(
        user_home,
        &candidate.agent_id,
        &candidate.original_path,
        candidate.source.as_ref(),
    )?;
    validate_candidate_source(
        user_home,
        &candidate.agent_id,
        &candidate.settings_path,
        candidate.settings.as_ref(),
    )?;
    if !is_safe_resource_name(&candidate.name)
        || !is_safe_relative_path(&candidate.library_resource_id)
        || !candidate.library_resource_id.starts_with("plugin/")
        || !candidate.catalog.is_object()
    {
        return Err(AppError::invalid_request());
    }
    let checksum = json_checksum(
        &serde_json::json!({ "identifier": candidate.identifier, "manifest": candidate.manifest, "catalog": candidate.catalog }),
    )?;
    let library_root = user_home.join(".ageneat/library");
    let registry =
        read_registry_or_empty(&library_root.join("registry.json")).map_err(|error| {
            crate::runtime::organize_error::shared_error(
                error,
                "readRegistry",
                &library_root.join("registry.json"),
            )
        })?;
    let resource_id = candidate.library_resource_id.clone();
    let existing = existing_resource_checksum(&library_root, &registry, &resource_id)?;
    let library_status = if existing.is_some() {
        "existing"
    } else {
        "new"
    }
    .to_owned();
    let library_action = match existing {
        None => "register",
        Some(value) if value == checksum => "upToDate",
        Some(_) => "update",
    }
    .to_owned();
    Ok(PreparedPluginCandidate {
        candidate: candidate.clone(),
        checksum,
        library_action,
        library_status,
        resource_id,
        user_enabled: candidate.native_enabled,
    })
}

pub(crate) fn prepare_api_key_candidate(
    user_home: &Path,
    candidate: &NativeApiKeyOrganizeCandidate,
) -> Result<PreparedApiKeyCandidate, AppError> {
    validate_candidate_source(
        user_home,
        &candidate.agent_id,
        &candidate.original_path,
        candidate.source.as_ref(),
    )?;
    if !is_safe_resource_name(&candidate.key_name) {
        return Err(AppError::invalid_request());
    }
    Ok(PreparedApiKeyCandidate {
        candidate: candidate.clone(),
        masked_value: mask_api_key(&candidate.value),
        library_status: if crate::runtime::api_key_registry::scanned_api_key_exists(user_home, &candidate.value)? { "existing".to_owned() } else { "new".to_owned() },
    })
}

pub(crate) fn resource_preparations_match(
    left: &NativePrepareResourceOrganizeResult,
    right: &NativePrepareResourceOrganizeResult,
) -> bool {
    // 原生快照与 Library 冲突基线都必须保持一致。 / Both native snapshots and the Library conflict baseline must remain unchanged.
    match (serde_json::to_value(left), serde_json::to_value(right)) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}

pub(crate) fn resource_decisions_by_key<'a>(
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

pub(crate) fn ensure_resource_backup_entry(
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

pub(crate) fn existing_resource_checksum(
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

pub(crate) fn should_write_resource(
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

pub(crate) fn resolved_mcp_resource_id(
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

pub(crate) fn write_mcp_resource(
    library_root: &Path,
    resource_id: &str,
    candidate: &PreparedMcpCandidate,
) -> Result<(), AppError> {
    let path = library_root.join(mcp_library_path(resource_id));
    fs::create_dir_all(&path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &path, &error))?;
    let definition = &candidate.candidate.definition;
    let metadata = serde_json::json!({ "schemaVersion": DATA_SCHEMA_VERSION, "resourceId": resource_id, "type": "mcp", "name": candidate.candidate.name, "description": definition.get("description").and_then(serde_json::Value::as_str).unwrap_or(""), "importOrigin": "native", "source": { "observedPath": candidate.candidate.original_path, "discoveredBy": candidate.candidate.agent_id }, "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true), "spec": { "definitionChecksum": candidate.checksum, "connection": definition } });
    replace_file_atomically(
        &path.join("resource-meta.json"),
        &serde_json::to_vec_pretty(&metadata).map_err(|_| AppError::operation_failed())?,
    )?;
    replace_file_atomically(
        &path.join("catalog.json"),
        b"{\n  \"tools\": [],\n  \"prompts\": [],\n  \"resources\": []\n}\n",
    )
}

pub(crate) fn write_plugin_resource(
    library_root: &Path,
    resource_id: &str,
    candidate: &PreparedPluginCandidate,
) -> Result<(), AppError> {
    let path = library_root.join(plugin_library_path(resource_id));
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
    let metadata = serde_json::json!({ "schemaVersion": DATA_SCHEMA_VERSION, "resourceId": resource_id, "type": "plugin", "name": candidate.candidate.name, "description": description, "importOrigin": "native", "source": { "observedPath": candidate.candidate.original_path, "discoveredBy": candidate.candidate.agent_id }, "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true), "spec": { "definitionChecksum": candidate.checksum, "identifier": candidate.candidate.identifier, "manifestStatus": manifest_status, "plugin": manifest } });
    replace_file_atomically(
        &path.join("resource-meta.json"),
        &serde_json::to_vec_pretty(&metadata).map_err(|_| AppError::operation_failed())?,
    )?;
    replace_file_atomically(
        &path.join("catalog.json"),
        &serde_json::to_vec_pretty(&catalog).map_err(|_| AppError::operation_failed())?,
    )
}

pub(crate) fn update_resource_registry(
    registry: &mut serde_json::Value,
    resource_id: &str,
    kind: &str,
    path: &str,
) -> Result<(), AppError> {
    let entries = registry
        .get_mut("entries")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(AppError::precondition_failed)?;
    entries.insert(
        resource_id.to_owned(),
        serde_json::json!({ "type": kind, "path": path, "status": "active" }),
    );
    Ok(())
}

pub(crate) fn json_checksum(value: &serde_json::Value) -> Result<String, AppError> {
    serde_json::to_vec(value)
        .map(|bytes| sha256(&bytes))
        .map_err(|_| AppError::operation_failed())
}

pub(crate) fn is_safe_resource_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value.bytes().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, b'-' | b'_' | b'.' | b'@')
        })
}
pub(crate) fn resource_slug(value: &str) -> String {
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
pub(crate) fn mcp_resource_id(name: &str, _transport: &str) -> String {
    // MCP 身份只由名称确定，传输或认证参数变化必须进入冲突确认。 / MCP identity is name-based so transport or auth changes require conflict review.
    format!("mcp/{}", resource_slug(name))
}

pub(crate) fn mcp_library_path(resource_id: &str) -> String {
    format!("mcp/{}", resource_id.trim_start_matches("mcp/"))
}
pub(crate) fn plugin_library_path(resource_id: &str) -> String {
    format!("plugins/{}", resource_id.trim_start_matches("plugin/"))
}

pub(crate) fn mcp_candidate_key(candidate: &NativeMcpOrganizeCandidate) -> String {
    format!(
        "mcp:{}:{}:{}",
        candidate.agent_id, candidate.original_path, candidate.name
    )
}
pub(crate) fn mask_api_key(value: &str) -> String {
    let characters = value.chars().collect::<Vec<_>>();
    if characters.len() <= 4 {
        return "•".repeat(characters.len());
    }

    // 展示字段仅返回掩码；原始配置只用于 Adapter 计划与集中存储。 / Display fields stay masked; source contents are used only for Adapter plans and central storage.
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
