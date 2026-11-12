use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use chrono::{SecondsFormat, Utc};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::backup::{
    AgentBackupResult, BackupEntryType, BackupManifest, BackupManifestEntry,
    BackupPlannedOperation, NativeBackupRequest, NativeBackupResult, NativeRestoreBackupRequest,
    NativeRestoreBackupResult,
};

use crate::platform::{current_platform, current_user_home};
use crate::runtime::constants::ATOMIC_FILE_SEQUENCE;
use crate::runtime::filesystem::{
    copy_node, copy_symlink, link_target_scope, node_checksum, node_type, path_to_manifest_string,
    protect_backup_node, set_private_directory_permissions, set_private_file_permissions, sha256,
};
use crate::runtime::path_guard::{
    is_allowed_backup_path, is_safe_backup_id, is_safe_relative_path,
};

pub(crate) fn read_backup_manifest(
    backup_root: &Path,
    backup_id: &str,
) -> Result<BackupManifest, AppError> {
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

pub(crate) fn create_user_backup(
    request: &NativeBackupRequest,
) -> Result<NativeBackupResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    create_user_backup_at_home(&user_home, request)
}

pub(crate) fn create_user_backup_at_home(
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

    let mut failed_source: Option<(String, String)> = None;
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
                failed_source = Some((plan.agent_id.clone(), planned_entry.original_path.clone()));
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

        failed_source = None;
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
    build_result.map_err(|mut error| {
        if let Some((agent_id, path)) = failed_source {
            error = error.organize_source(&path, "createBackup");
            error.params.insert("agentId".into(), agent_id.into());
        }
        error
    })
}

/// 按 manifest 中的快照恢复原生节点。恢复前会完整校验所有 payload，
/// 单个节点替换采用同目录暂存，避免在替换失败时丢失当前节点。
pub(crate) fn restore_backup(
    request: &NativeRestoreBackupRequest,
) -> Result<NativeRestoreBackupResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    restore_backup_at_home(&user_home, request)
}

pub(crate) struct RestoreEntry {
    source: RestoreSource,
    checksum: String,
    entry_type: BackupEntryType,
    original_path: PathBuf,
}

pub(crate) enum RestoreSource {
    Backup(PathBuf),
    LibraryLink(PathBuf),
}

pub(crate) fn restore_backup_at_home(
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

pub(crate) fn restore_initialization_backup_at_home(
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

pub(crate) fn prepare_restore_entry(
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

pub(crate) fn read_skill_operation_record(
    backup_root: &Path,
) -> Result<BTreeMap<String, String>, AppError> {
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

pub(crate) fn skill_operation_key(agent_id: &str, original_path: &str) -> String {
    format!("{agent_id}:{original_path}")
}

pub(crate) fn prepare_library_skill_link_restore_entry(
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

pub(crate) fn restore_node(entry: &RestoreEntry) -> Result<(), AppError> {
    let parent = entry
        .original_path
        .parent()
        .ok_or_else(AppError::restore_failed)?;
    fs::create_dir_all(parent).map_err(|_| AppError::restore_failed())?;

    let sequence = ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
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

pub(crate) fn copy_restore_source(
    source: &RestoreSource,
    destination: &Path,
) -> Result<(), AppError> {
    match source {
        RestoreSource::Backup(path) => copy_node_for_restore(path, destination),
        RestoreSource::LibraryLink(target) => create_restore_symlink(target, destination),
    }
}

pub(crate) fn copy_node_for_restore(source: &Path, destination: &Path) -> Result<(), AppError> {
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

pub(crate) fn create_restore_symlink(target: &Path, destination: &Path) -> Result<(), AppError> {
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

pub(crate) fn remove_node(path: &Path) -> Result<(), AppError> {
    match fs::symlink_metadata(path)
        .map_err(|_| AppError::restore_failed())?
        .file_type()
    {
        file_type if file_type.is_symlink() => {
            crate::platform::remove_symlink(path).map_err(|_| AppError::restore_failed())
        }
        file_type if file_type.is_dir() => {
            fs::remove_dir_all(path).map_err(|_| AppError::restore_failed())
        }
        _ => fs::remove_file(path).map_err(|_| AppError::restore_failed()),
    }
}

pub(crate) fn next_backup_id(backups_root: &Path) -> Result<String, AppError> {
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

pub(crate) fn agent_backup_directory(agent_id: &str) -> Result<&'static str, AppError> {
    Ok(crate::runtime::path_guard::boundary(agent_id)?
        .directory
        .as_str())
}

pub(crate) fn operation_accepts_node_type(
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
