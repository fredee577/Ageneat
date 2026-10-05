use crate::runtime::storage::library_resource_path;
use super::skill_checksum::{add_file_record, executable, finish as finish_skill_checksum};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use chrono::{SecondsFormat, Utc};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::backup::{BackupEntryType, BackupManifest, BackupModule};
use crate::models::library::SkillMetrics;
use crate::models::skill_organize::{
    NativeOrganizeSkillsRequest, NativeOrganizeSkillsResult, NativePrepareSkillOrganizeRequest,
    NativePrepareSkillOrganizeResult, NativeSkillConflict, OrganizedSkill, PreparedSkillCandidate,
    SkillConflictResolution, SkillSourceMode,
};

use crate::platform::{create_directory_symlink, current_platform, current_user_home};
use crate::runtime::backup::read_backup_manifest;
use crate::runtime::constants::{ATOMIC_FILE_SEQUENCE, DATA_SCHEMA_VERSION};
use crate::runtime::filesystem::{
    copy_node, file_checksum, node_checksum, node_type, path_to_manifest_string,
    replace_file_atomically,
};
use crate::runtime::path_guard::{is_safe_backup_id, is_safe_relative_path};
use crate::runtime::storage::{read_registry, read_registry_or_empty};

pub(crate) fn prepare_skills(
    request: &NativePrepareSkillOrganizeRequest,
) -> Result<NativePrepareSkillOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_skills_at_home(&user_home, request)
}

pub(crate) fn prepare_skills_at_home(
    user_home: &Path,
    request: &NativePrepareSkillOrganizeRequest,
) -> Result<NativePrepareSkillOrganizeResult, AppError> {
    let mut seen = BTreeSet::new();
    let mut candidates = Vec::new();
    let mut failures = Vec::new();
    for candidate in &request.candidates {
        if !seen.insert(format!(
            "{}:{}",
            candidate.agent_id, candidate.original_path
        )) {
            return Err(AppError::invalid_request());
        }
        // 局部预检失败保留来源；批次冲突只计算有效候选。 / Keep source failures while calculating conflicts only for valid candidates.
        match prepare_skill_candidate(user_home, candidate) {
            Ok(Some(prepared)) => candidates.push(prepared),
            Ok(None) => failures.push(crate::models::skill_organize::SkillPreparationFailure {
                candidate: candidate.clone(),
                error: AppError::precondition_failed()
                    .with_reason("invalidSkill")
                    .organize_source(&candidate.original_path, "prepareSkill"),
            }),
            Err(error) => failures.push(crate::models::skill_organize::SkillPreparationFailure {
                candidate: candidate.clone(),
                error: error.organize_source(&candidate.original_path, "prepareSkill"),
            }),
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

    let registry = read_registry_or_empty(&user_home.join(".ageneat/library/registry.json"))
        .map_err(|error| {
            crate::runtime::organize_error::shared_error(
                error,
                "readRegistry",
                &user_home.join(".ageneat/library/registry.json"),
            )
        })?;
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
        failures,
    })
}

pub(crate) fn prepare_skill_candidate(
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
        Err(error) => return Err(error),
    };
    if entry_type != candidate.expected_entry_type
        || !matches!(
            entry_type,
            BackupEntryType::Directory | BackupEntryType::Symlink
        )
    {
        return Err(AppError::precondition_failed().with_reason("sourceTypeChanged"));
    }
    if entry_type == BackupEntryType::Symlink && candidate.source_mode != SkillSourceMode::Copy {
        return Err(AppError::invalid_request());
    }
    let entity_path = match entry_type {
        BackupEntryType::Directory => source_node.clone(),
        BackupEntryType::Symlink => match fs::canonicalize(&source_node) {
            Ok(path) => path,
            Err(error) => {
                return Err(AppError::filesystem(
                    crate::errors::FilesystemOperation::Read,
                    &source_node,
                    &error,
                )
                .with_reason("unavailableLinkTarget"))
            }
        },
        BackupEntryType::File => return Ok(None),
    };
    let canonical_home = fs::canonicalize(user_home).map_err(|_| AppError::operation_failed())?;
    let entity_path = match fs::canonicalize(&entity_path) {
        Ok(path) if path.starts_with(&canonical_home) => path,
        Ok(_) => return Err(AppError::path_out_of_bounds().with_reason("linkTargetOutsideHome")),
        Err(error) => {
            return Err(AppError::filesystem(
                crate::errors::FilesystemOperation::Read,
                &entity_path,
                &error,
            ))
        }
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
        None => {
            return Err(AppError::precondition_failed()
                .with_reason("invalidSkillMetadata")
                .organize_source(
                    &path_to_manifest_string(&relative_entity.join("SKILL.md")),
                    "prepareSkill",
                ))
        }
    };
    if !is_safe_skill_name(&skill_name) {
        return Err(AppError::precondition_failed().with_reason("invalidSkillName"));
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

pub(crate) fn is_skill_path_for_agent(agent_id: &str, original_path: &str) -> bool {
    let Ok(scope) = crate::runtime::path_guard::boundary(agent_id) else {
        return false;
    };
    original_path
        .strip_prefix(&format!("{}/", scope.skill_root))
        .is_some_and(|name| !name.is_empty() && !name.contains('/'))
}

pub(crate) fn read_skill_frontmatter(path: &Path) -> Option<(String, String)> {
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

pub(crate) fn trim_frontmatter_value(value: &str) -> String {
    value
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_owned()
}

pub(crate) fn is_safe_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.bytes().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == b'-'
        })
        && !name.starts_with('-')
        && !name.ends_with('-')
}

pub(crate) fn library_skill_checksum(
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

pub(crate) fn conflict_source_name(agent_id: &str) -> String {
    crate::runtime::path_guard::boundary(agent_id)
        .map(|scope| scope.label.clone())
        .unwrap_or_else(|_| agent_id.to_owned())
}

pub(crate) fn skill_package_checksum(path: &Path) -> Result<String, AppError> {
    let mut records = BTreeMap::new();
    collect_skill_checksum_records(path, path, &mut records)?;
    Ok(finish_skill_checksum(records))
}

pub(crate) fn collect_skill_checksum_records(
    root: &Path,
    path: &Path,
    records: &mut BTreeMap<String, String>,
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
        let relative_text = path_to_manifest_string(relative);
        match node_type(&child_path)? {
            BackupEntryType::File => {
                let metadata = fs::symlink_metadata(&child_path)
                    .map_err(|error| AppError::filesystem(FilesystemOperation::Read, &child_path, &error))?;
                add_file_record(records, &relative_text, &file_checksum(&child_path)?, executable(&metadata))?;
            }
            BackupEntryType::Symlink => {
                records.insert(relative_text.clone(), format!("symlink:{relative_text}:{}", node_checksum(&child_path)?));
            }
            BackupEntryType::Directory => {
                records.insert(relative_text.clone(), format!("directory:{relative_text}"));
                collect_skill_checksum_records(root, &child_path, records)?;
            }
        }
    }
    Ok(())
}

/// 将已完成冲突确认的 Skill 复制或迁移至单版本 Library，并记录恢复时的 Library 连接。
pub(crate) fn organize_skills(
    request: &NativeOrganizeSkillsRequest,
) -> Result<NativeOrganizeSkillsResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    organize_skills_at_home(&user_home, request)
}

pub(crate) fn organize_skills_at_home(
    user_home: &Path,
    request: &NativeOrganizeSkillsRequest,
) -> Result<NativeOrganizeSkillsResult, AppError> {
    let mut progress = crate::runtime::organize_error::OrganizeProgress::new();
    let result = (|| {
        if !is_safe_backup_id(&request.backup_id) {
            return Err(AppError::invalid_request());
        }
        let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
        progress.step("validateBackup", &backup_root, "", false, true);
        let manifest = read_backup_manifest(&backup_root, &request.backup_id)?;
        progress.step("validateSource", user_home, "", false, false);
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
        if let Some(failure) = prepared.failures.into_iter().next() {
            return Err(failure.error);
        }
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
        // 配置改写与 Skill 来源共享同一份备份，且在实际迁移前重新校验。 / Configuration rewrites share the same backup and are revalidated before migration.
        for write in &request.native_writes {
            progress.step(
                "validateSettings",
                &user_home.join(&write.original_path),
                &write.original_path,
                false,
                false,
            );
            ensure_skill_native_write_backup(&manifest, write)?;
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
        let staging_root = library_root.join(format!(".skill-import-{}", std::process::id()));
        progress.step("stageSkill", &staging_root, "", false, false);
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
                progress.step(
                    "validateSource",
                    &user_home.join(&candidate.original_path),
                    &candidate.original_path,
                    false,
                    false,
                );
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
                progress.step(
                    "validateSource",
                    &user_home.join(&candidate.original_path),
                    &candidate.original_path,
                    false,
                    false,
                );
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
                progress.step(
                    "stageSkill",
                    &user_home.join(&candidate.original_path),
                    &candidate.original_path,
                    false,
                    false,
                );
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
                        Some(SkillConflictResolution::Replace) => {
                            (candidate.skill_name.clone(), true)
                        }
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
                progress.step(
                    "writeLibrary",
                    &final_path,
                    &candidate.original_path,
                    true,
                    false,
                );
                fs::create_dir_all(final_path.parent().ok_or_else(AppError::operation_failed)?)
                    .map_err(|_| AppError::operation_failed())?;
                if final_path.exists() {
                    fs::remove_dir_all(&final_path).map_err(|_| AppError::operation_failed())?;
                }
                fs::rename(staged_path, &final_path).map_err(|_| AppError::operation_failed())?;
                update_skill_registry(
                    &mut registry,
                    resource_id,
                    resource_id.trim_start_matches("skill/"),
                )?;
            }
            progress.step("writeRegistry", &registry_path, "", true, true);
            registry["updatedAt"] =
                serde_json::Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true));
            replace_file_atomically(
                &registry_path,
                &serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?,
            )?;

            // 同批被迁移本体的未选链接改指向已提交的 Library，避免本体移除后留下悬空链接。 / Repoint unselected links to same-batch moved entities after Library commit.
            progress.step("relinkSource", user_home, "", true, false);
            relink_unselected_scanned_targets(
                user_home,
                &backup_root,
                &manifest,
                &prepared.candidates,
                &organized,
            )?;

            let organized_keys = organized
                .iter()
                .map(|skill| format!("{}:{}", skill.agent_id, skill.original_path))
                .collect::<BTreeSet<_>>();
            // 先删除链接节点，再清理 move 的实体来源，避免任意链接在入库前悬空。 / Remove link nodes before moved entities so no link becomes dangling before import.
            for expected_entry_type in [BackupEntryType::Symlink, BackupEntryType::Directory] {
                for candidate in &prepared.candidates {
                    progress.step(
                        "validateSource",
                        &user_home.join(&candidate.original_path),
                        &candidate.original_path,
                        false,
                        false,
                    );
                    let key = format!("{}:{}", candidate.agent_id, candidate.original_path);
                    if candidate.expected_entry_type == expected_entry_type
                        && candidate.remove_source
                        && organized_keys.contains(&key)
                    {
                        progress.step(
                            "removeSource",
                            &user_home.join(&candidate.original_path),
                            &candidate.original_path,
                            true,
                            false,
                        );
                        remove_skill_source(user_home, candidate)?;
                    }
                }
            }
            for expected_entry_type in [BackupEntryType::Symlink, BackupEntryType::Directory] {
                for candidate in &removed_candidates {
                    if candidate.expected_entry_type == expected_entry_type {
                        progress.step(
                            "removeSource",
                            &user_home.join(&candidate.original_path),
                            &candidate.original_path,
                            true,
                            false,
                        );
                        remove_skill_source(user_home, candidate)?;
                    }
                }
                for candidate in &prepared.candidates {
                    progress.step(
                        "validateSource",
                        &user_home.join(&candidate.original_path),
                        &candidate.original_path,
                        false,
                        false,
                    );
                    let key = format!("{}:{}", candidate.agent_id, candidate.original_path);
                    if candidate.expected_entry_type == expected_entry_type
                        && replaced_source_keys.contains(&key)
                    {
                        progress.step(
                            "removeSource",
                            &user_home.join(&candidate.original_path),
                            &candidate.original_path,
                            true,
                            false,
                        );
                        remove_skill_source(user_home, candidate)?;
                    }
                }
            }
            progress.step("writeOperationRecord", &backup_root, "", true, true);
            write_skill_operation_record(&backup_root, &organized, &library_root)?;
            progress.step("writeSettings", user_home, "", true, false);
            crate::runtime::source_snapshot::execute_native_writes(
                user_home,
                &request.native_writes,
            )?;
            Ok(NativeOrganizeSkillsResult { skills: organized })
        })();
        let _ = fs::remove_dir_all(&staging_root);
        result
    })();
    result.map_err(|error| progress.error(error))
}

fn ensure_skill_native_write_backup(
    manifest: &BackupManifest,
    write: &crate::models::source_snapshot::NativeFileWrite,
) -> Result<(), AppError> {
    let entry = manifest
        .entries
        .iter()
        .find(|entry| {
            entry.agent_id == write.agent_id
                && entry.original_path == write.original_path
                && entry.modules.contains(&BackupModule::AgentSettings)
        })
        .ok_or_else(AppError::precondition_failed)?;
    if entry.checksum != write.expected_checksum {
        return Err(AppError::precondition_failed());
    }
    Ok(())
}

pub(crate) fn skill_execution_rank(candidate: &PreparedSkillCandidate) -> u8 {
    match candidate.entity_scope.as_str() {
        "source" => 0,
        "scannedTarget" => 1,
        "externalTarget" => 2,
        _ => 3,
    }
}

pub(crate) fn ensure_skill_backup_entry(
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

pub(crate) fn resolved_skill_entity_path(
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

pub(crate) fn replace_skill_name(path: &Path, new_name: &str) -> Result<(), AppError> {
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

pub(crate) fn write_skill_metadata(
    path: &Path,
    resource_id: &str,
    candidate: &PreparedSkillCandidate,
    checksum: &str,
) -> Result<(), AppError> {
    let name = resource_id.trim_start_matches("skill/");
    let metrics = skill_package_metrics(path, name, &candidate.description)?;
    let metadata = serde_json::json!({
        "schemaVersion": DATA_SCHEMA_VERSION,
        "resourceId": resource_id,
        "type": "skill",
        "name": name,
        "description": candidate.description,
        "importOrigin": candidate.import_origin,
        "source": { "observedPath": candidate.original_path, "discoveredBy": candidate.agent_id },
        "createdAt": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        "spec": { "resourceTotalChecksum": checksum },
        "metrics": metrics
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

pub(crate) fn update_skill_registry(
    registry: &mut serde_json::Value,
    resource_id: &str,
    skill_name: &str,
) -> Result<(), AppError> {
    let entries = registry
        .get_mut("entries")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(AppError::precondition_failed)?;
    entries.insert(
        resource_id.to_owned(),
        serde_json::json!({
            "type": "skill",
            "path": format!("skills/{skill_name}"),
            "status": "active"
        }),
    );
    Ok(())
}

pub(crate) fn skill_package_metrics(
    path: &Path,
    name: &str,
    description: &str,
) -> Result<SkillMetrics, AppError> {
    let skill_path = path.join("SKILL.md");
    let full_load_bytes = fs::metadata(&skill_path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Read, &skill_path, &error))?
        .len();
    let (skill_total_bytes, extra_file_count) = skill_package_file_stats(path, path)?;
    let preload = if description.is_empty() {
        name.to_owned()
    } else {
        format!("{name}\n{description}")
    };
    Ok(SkillMetrics {
        skill_total_bytes,
        preload_bytes: preload.len() as u64,
        full_load_bytes,
        extra_file_count,
    })
}

fn skill_package_file_stats(path: &Path, root: &Path) -> Result<(u64, u64), AppError> {
    let mut total = 0;
    let mut extra_file_count = 0;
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
                    .len();
                if child.path() != root.join("SKILL.md") {
                    extra_file_count += 1;
                }
            }
            BackupEntryType::Directory => {
                let (child_total, child_count) = skill_package_file_stats(&child.path(), root)?;
                total += child_total;
                extra_file_count += child_count;
            }
            BackupEntryType::Symlink => {}
        }
    }
    Ok((total, extra_file_count))
}

pub(crate) fn remove_skill_source(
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

fn relink_unselected_scanned_targets(
    user_home: &Path,
    backup_root: &Path,
    manifest: &BackupManifest,
    candidates: &[PreparedSkillCandidate],
    organized: &[OrganizedSkill],
) -> Result<(), AppError> {
    let library_path_by_source = organized
        .iter()
        .map(|skill| {
            (
                format!("{}:{}", skill.agent_id, skill.original_path),
                skill.library_path.as_str(),
            )
        })
        .collect::<BTreeMap<_, _>>();

    for link in candidates.iter().filter(|candidate| {
        candidate.expected_entry_type == BackupEntryType::Symlink
            && !candidate.remove_source
            && candidate.entity_scope == "scannedTarget"
    }) {
        let Some(source) = candidates.iter().find(|candidate| {
            candidate.expected_entry_type == BackupEntryType::Directory
                && candidate.source_mode == SkillSourceMode::Move
                && candidate.remove_source
                && candidate.resolved_entity_path == link.resolved_entity_path
        }) else {
            continue;
        };
        let source_key = format!("{}:{}", source.agent_id, source.original_path);
        let Some(library_path) = library_path_by_source.get(&source_key) else {
            continue;
        };

        ensure_skill_backup_entry(user_home, backup_root, manifest, link)?;
        replace_skill_link_with_library_target(user_home, link, library_path)?;
    }
    Ok(())
}

fn replace_skill_link_with_library_target(
    user_home: &Path,
    link: &PreparedSkillCandidate,
    library_path: &str,
) -> Result<(), AppError> {
    let consumer_path = user_home.join(&link.original_path);
    if node_type(&consumer_path)? != BackupEntryType::Symlink {
        return Err(AppError::precondition_failed());
    }
    let parent = consumer_path
        .parent()
        .ok_or_else(AppError::operation_failed)?;
    let target = relative_library_link_target(user_home, parent, library_path)?;
    let sequence = ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let staged_path = parent.join(format!(
        ".ageneat-relink-new-{}-{sequence}",
        std::process::id()
    ));
    create_directory_symlink(&target, &staged_path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Write, &staged_path, &error))?;

    if let Err(error) = fs::rename(&staged_path, &consumer_path) {
        let displaced_path = parent.join(format!(
            ".ageneat-relink-old-{}-{sequence}",
            std::process::id()
        ));
        fs::rename(&consumer_path, &displaced_path).map_err(|_| {
            let _ = fs::remove_file(&staged_path);
            AppError::filesystem(FilesystemOperation::Move, &consumer_path, &error)
        })?;
        if let Err(replace_error) = fs::rename(&staged_path, &consumer_path) {
            let _ = fs::rename(&displaced_path, &consumer_path);
            let _ = fs::remove_file(&staged_path);
            return Err(AppError::filesystem(
                FilesystemOperation::Move,
                &consumer_path,
                &replace_error,
            ));
        }
        fs::remove_file(&displaced_path).map_err(|cleanup_error| {
            AppError::filesystem(FilesystemOperation::Remove, &displaced_path, &cleanup_error)
        })?;
    }

    let resolved_target =
        fs::canonicalize(&consumer_path).map_err(|_| AppError::precondition_failed())?;
    let expected_target = fs::canonicalize(user_home.join(".ageneat/library").join(library_path))
        .map_err(|_| AppError::precondition_failed())?;
    if resolved_target != expected_target {
        return Err(AppError::precondition_failed());
    }
    Ok(())
}

fn relative_library_link_target(
    user_home: &Path,
    link_parent: &Path,
    library_path: &str,
) -> Result<PathBuf, AppError> {
    if !is_safe_relative_path(library_path) {
        return Err(AppError::invalid_request());
    }
    let parent_relative = link_parent
        .strip_prefix(user_home)
        .map_err(|_| AppError::path_out_of_bounds())?;
    let library_relative = Path::new(".ageneat/library").join(library_path);
    let mut target = PathBuf::new();
    for _ in parent_relative.components() {
        target.push("..");
    }
    target.push(library_relative);
    Ok(target)
}

pub(crate) fn write_skill_operation_record(
    backup_root: &Path,
    skills: &[OrganizedSkill],
    library_root: &Path,
) -> Result<(), AppError> {
    let mut entries = skills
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
    // 分组执行累积恢复记录，后续成功不能覆盖先前组。 / Preserve recovery records across independently executed groups.
    let record_path = backup_root.join("skill-organize.json");
    if record_path.exists() {
        crate::runtime::backup::read_skill_operation_record(backup_root)?;
        let previous: serde_json::Value =
            serde_json::from_slice(&fs::read(&record_path).map_err(|error| {
                AppError::filesystem(
                    crate::errors::FilesystemOperation::Read,
                    &record_path,
                    &error,
                )
            })?)
            .map_err(|_| AppError::precondition_failed())?;
        for entry in previous["entries"]
            .as_array()
            .ok_or_else(AppError::precondition_failed)?
        {
            if !entries.iter().any(|next| {
                next["agentId"] == entry["agentId"] && next["originalPath"] == entry["originalPath"]
            }) {
                entries.push(entry.clone());
            }
        }
    }
    replace_file_atomically(
        &record_path,
        &serde_json::to_vec_pretty(&serde_json::json!({ "schemaVersion": 1, "entries": entries }))
            .map_err(|_| AppError::operation_failed())?,
    )
}
