use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use chrono::{SecondsFormat, Utc};

use crate::errors::{AppError, FilesystemOperation};
use crate::models::backup::{BackupEntryType, BackupManifest, BackupPlannedOperation};
use crate::models::instruction_organize::{
    InstructionOrganizeSource, InstructionSourceType, NativeInstructionOrganizeRequest,
    NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeRequest,
    NativePrepareInstructionOrganizeResult, OrganizedInstructionModule,
    PreparedInstructionCandidate,
};

use crate::platform::{current_platform, current_user_home};
use crate::runtime::backup::read_backup_manifest;
use crate::runtime::constants::{DATA_SCHEMA_VERSION, MAX_TEXT_FILE_BYTES};
use crate::runtime::filesystem::{
    node_checksum, replace_file_atomically, sha256, write_file_if_absent,
};
use crate::runtime::path_guard::{is_safe_backup_id, is_safe_relative_path};
use crate::runtime::storage::read_registry;

pub(crate) fn organize_instructions(
    request: &NativeInstructionOrganizeRequest,
) -> Result<NativeInstructionOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    organize_instructions_at_home(&user_home, request)
}

#[derive(Clone)]
pub(crate) struct PreparedInstruction {
    agent_id: String,
    agent_directory: String,
    description: String,
    remove_source: bool,
    body: String,
    module_file_name: String,
    original_path: String,
    resource_id: String,
    source_checksum: String,
    source_type: InstructionSourceType,
}

/// 整理前只读取并规范化原生 Instruction；迁移不提供版本冲突决策。 / Before backup, only read and normalize native Instructions; migration has no version-conflict decisions.
pub(crate) fn prepare_instructions(
    request: &NativePrepareInstructionOrganizeRequest,
) -> Result<NativePrepareInstructionOrganizeResult, AppError> {
    current_platform()?;
    let user_home = current_user_home()?;
    prepare_instructions_at_home(&user_home, request)
}

pub(crate) fn prepare_instructions_at_home(
    user_home: &Path,
    request: &NativePrepareInstructionOrganizeRequest,
) -> Result<NativePrepareInstructionOrganizeResult, AppError> {
    crate::runtime::path_guard::boundary(&request.agent_id)?;
    validate_instruction_sources(&request.agent_id, &request.sources)?;
    let mut candidates = Vec::new();
    for source in &request.sources {
        if is_instruction_link(user_home, &source.original_path)? {
            candidates.push(prepare_instruction_link_candidate(user_home, source)?);
            continue;
        }
        crate::runtime::path_guard::guarded_source(
            user_home,
            &request.agent_id,
            &source.original_path,
        )?;
        let module = prepare_instruction_module(
            source,
            read_current_instruction(user_home, &source.original_path)?,
            &request.agent_id,
        );
        candidates.push(instruction_candidate(&module));
    }

    Ok(NativePrepareInstructionOrganizeResult { candidates })
}

pub(crate) fn organize_instructions_at_home(
    user_home: &Path,
    request: &NativeInstructionOrganizeRequest,
) -> Result<NativeInstructionOrganizeResult, AppError> {
    let mut progress = crate::runtime::organize_error::OrganizeProgress::new();
    let result = (|| {
        if !is_safe_backup_id(&request.backup_id) {
            return Err(AppError::invalid_request());
        }
        if request.sources.is_empty() && request.candidates.is_empty() {
            return Ok(NativeInstructionOrganizeResult {
                modules: Vec::new(),
            });
        }
        validate_instruction_sources(&request.agent_id, &request.sources)?;
        let backup_root = user_home.join(".ageneat/backups").join(&request.backup_id);
        progress.step("validateBackup", &backup_root, "", false, true);
        let manifest = read_backup_manifest(&backup_root, &request.backup_id)?;
        if !manifest
            .agent_ids
            .iter()
            .any(|agent_id| agent_id == &request.agent_id)
        {
            return Err(AppError::precondition_failed());
        }

        let mut prepared = Vec::new();
        let mut prepared_candidates = Vec::new();
        let mut linked_sources = BTreeSet::new();
        for source in &request.sources {
            progress.step(
                "validateSource",
                &user_home.join(&source.original_path),
                &source.original_path,
                false,
                false,
            );
            if is_backed_up_instruction_link(&backup_root, &manifest, &request.agent_id, source)? {
                prepared_candidates.push(read_backed_up_instruction_link(
                    user_home,
                    &backup_root,
                    &manifest,
                    &request.agent_id,
                    source,
                )?);
                linked_sources.insert(source.original_path.clone());
                continue;
            }
            crate::runtime::path_guard::guarded_source(
                user_home,
                &request.agent_id,
                &source.original_path,
            )?;
            let body = if source.remove_source {
                read_backed_up_instruction(
                    user_home,
                    &backup_root,
                    &manifest,
                    &request.agent_id,
                    source,
                )?
            } else {
                read_current_instruction(user_home, &source.original_path)?
            };
            let module = prepare_instruction_module(source, body, &request.agent_id);
            prepared_candidates.push(instruction_candidate(&module));
            prepared.push(module);
        }

        if !instruction_candidates_match(&prepared_candidates, &request.candidates) {
            return Err(AppError::precondition_failed());
        }

        let library_root = user_home.join(".ageneat/library");
        let registry_path = library_root.join("registry.json");
        let migrated_directory = library_root.join("instructions/user/migrated");
        progress.step("readRegistry", &registry_path, "", false, true);
        let mut registry = read_registry(&registry_path)?;
        progress.step("writeLibrary", &migrated_directory, "", true, false);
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
            progress.step(
                "writeLibrary",
                &module_path,
                &module.original_path,
                true,
                false,
            );
            write_file_if_absent(&module_path, instruction_module_contents(module).as_bytes())?;
        }
        if !modules_to_write.is_empty() {
            progress.step("writeRegistry", &registry_path, "", true, true);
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
            progress.step(
                "removeSource",
                &user_home.join(&source.original_path),
                &source.original_path,
                true,
                false,
            );
            if linked_sources.contains(&source.original_path) {
                read_backed_up_instruction_link(
                    user_home,
                    &backup_root,
                    &manifest,
                    &request.agent_id,
                    source,
                )?;
                remove_instruction_file(&user_home.join(&source.original_path))?;
                continue;
            }
            let is_organized = organized
                .iter()
                .any(|module| module.original_path == source.original_path);
            let is_removed = removed_source_paths.contains(&source.original_path);
            if !is_organized && !is_removed {
                continue;
            }
            if is_removed || source.remove_source {
                // 写入 Library 期间用户可能改动了原文件；再次校验后才允许删除。
                read_backed_up_instruction(
                    user_home,
                    &backup_root,
                    &manifest,
                    &request.agent_id,
                    source,
                )?;
                remove_instruction_file(&user_home.join(&source.original_path))?;
            }
        }

        let mut modules = organized
            .into_iter()
            .map(|module| OrganizedInstructionModule {
                source_action: if removed_source_paths.contains(&module.original_path)
                    || module.remove_source
                {
                    "remove".to_owned()
                } else {
                    "copy".to_owned()
                },
                module_file_name: module.module_file_name,
                original_path: module.original_path,
                resource_id: module.resource_id,
                source_type: module.source_type,
            })
            .collect::<Vec<_>>();
        modules.extend(
            prepared_candidates
                .iter()
                .filter(|candidate| linked_sources.contains(&candidate.original_path))
                .map(|candidate| OrganizedInstructionModule {
                    source_action: "remove".to_owned(),
                    module_file_name: candidate.module_file_name.clone(),
                    original_path: candidate.original_path.clone(),
                    resource_id: candidate.resource_id.clone(),
                    source_type: candidate.source_type,
                }),
        );
        Ok(NativeInstructionOrganizeResult { modules })
    })();
    result.map_err(|error| progress.error(error))
}

pub(crate) fn validate_instruction_sources(
    agent_id: &str,
    sources: &[InstructionOrganizeSource],
) -> Result<(), AppError> {
    let mut source_paths = BTreeSet::new();
    let mut module_names = BTreeSet::new();
    let scope = crate::runtime::path_guard::boundary(agent_id)?;
    for source in sources {
        if (source.remove_source
            && !scope.instruction_files.contains(&source.original_path)
            && !scope
                .instruction_roots
                .iter()
                .any(|root| crate::runtime::path_guard::is_within(&source.original_path, root)))
            || !crate::runtime::path_guard::is_allowed_backup_path(agent_id, &source.original_path)
            || !is_safe_relative_path(&source.module_file_name)
            || source.module_file_name.contains('/')
            || !source.module_file_name.ends_with(".md")
            || !source_paths.insert(source.original_path.as_str())
            || !module_names.insert(source.module_file_name.as_str())
        {
            return Err(AppError::invalid_request());
        }
    }
    Ok(())
}

pub(crate) fn instruction_candidate(module: &PreparedInstruction) -> PreparedInstructionCandidate {
    PreparedInstructionCandidate {
        is_symlink: false,
        checksum: module.source_checksum.clone(),
        module_file_name: module.module_file_name.clone(),
        original_path: module.original_path.clone(),
        resource_id: module.resource_id.clone(),
        source_type: module.source_type,
    }
}

pub(crate) fn instruction_candidates_match(
    prepared: &[PreparedInstructionCandidate],
    candidates: &[PreparedInstructionCandidate],
) -> bool {
    prepared.len() == candidates.len()
        && prepared.iter().zip(candidates).all(|(module, candidate)| {
            module.original_path == candidate.original_path
                && module.source_type == candidate.source_type
                && module.checksum == candidate.checksum
                && module.module_file_name == candidate.module_file_name
                && module.resource_id == candidate.resource_id
        })
}

/// 链接 Instruction 仅作为可恢复的原生节点删除，不读取其目标，也不生成 Library module。 / Linked Instructions are removed only as recoverable native nodes; their targets are never read or ingested.
fn is_instruction_link(user_home: &Path, original_path: &str) -> Result<bool, AppError> {
    Ok(fs::symlink_metadata(user_home.join(original_path))
        .map_err(|_| AppError::precondition_failed())?
        .file_type()
        .is_symlink())
}

fn prepare_instruction_link_candidate(
    user_home: &Path,
    source: &InstructionOrganizeSource,
) -> Result<PreparedInstructionCandidate, AppError> {
    Ok(PreparedInstructionCandidate {
        is_symlink: true,
        checksum: node_checksum(&user_home.join(&source.original_path))?,
        module_file_name: source.module_file_name.clone(),
        original_path: source.original_path.clone(),
        resource_id: instruction_resource_id(&source.module_file_name),
        source_type: source.source_type,
    })
}

fn is_backed_up_instruction_link(
    backup_root: &Path,
    manifest: &BackupManifest,
    agent_id: &str,
    source: &InstructionOrganizeSource,
) -> Result<bool, AppError> {
    let entry = manifest.entries.iter().find(|entry| {
        entry.agent_id == agent_id
            && entry.original_path == source.original_path
            && entry.planned_operation == BackupPlannedOperation::Remove
    });
    match entry {
        Some(entry) if entry.entry_type == BackupEntryType::Symlink => {
            let backup_path = backup_root
                .join(crate::runtime::backup::agent_backup_directory(agent_id)?)
                .join(&source.original_path);
            if node_checksum(&backup_path)? != entry.checksum {
                return Err(AppError::precondition_failed());
            }
            Ok(true)
        }
        Some(_) | None => Ok(false),
    }
}

fn read_backed_up_instruction_link(
    user_home: &Path,
    backup_root: &Path,
    manifest: &BackupManifest,
    agent_id: &str,
    source: &InstructionOrganizeSource,
) -> Result<PreparedInstructionCandidate, AppError> {
    if !is_backed_up_instruction_link(backup_root, manifest, agent_id, source)?
        || !is_instruction_link(user_home, &source.original_path)?
    {
        return Err(AppError::precondition_failed());
    }
    let entry = manifest
        .entries
        .iter()
        .find(|entry| {
            entry.agent_id == agent_id
                && entry.original_path == source.original_path
                && entry.entry_type == BackupEntryType::Symlink
                && entry.planned_operation == BackupPlannedOperation::Remove
        })
        .ok_or_else(AppError::precondition_failed)?;
    if node_checksum(&user_home.join(&source.original_path))? != entry.checksum {
        return Err(AppError::precondition_failed());
    }
    prepare_instruction_link_candidate(user_home, source)
}

pub(crate) fn read_backed_up_instruction(
    user_home: &Path,
    backup_root: &Path,
    manifest: &BackupManifest,
    agent_id: &str,
    source: &InstructionOrganizeSource,
) -> Result<String, AppError> {
    let manifest_entry = manifest
        .entries
        .iter()
        .find(|entry| {
            entry.agent_id == agent_id
                && entry.original_path == source.original_path
                && entry.entry_type == BackupEntryType::File
                && entry.planned_operation == BackupPlannedOperation::Remove
        })
        .ok_or_else(AppError::precondition_failed)?;
    let backup_path = backup_root
        .join(crate::runtime::backup::agent_backup_directory(agent_id)?)
        .join(&source.original_path);
    let backup_checksum = node_checksum(&backup_path)?;
    let current_path = user_home.join(&source.original_path);
    let current_checksum = node_checksum(&current_path)?;
    if backup_checksum != manifest_entry.checksum || current_checksum != manifest_entry.checksum {
        return Err(AppError::precondition_failed());
    }
    read_instruction_text(&backup_path)
}

pub(crate) fn read_current_instruction(
    user_home: &Path,
    original_path: &str,
) -> Result<String, AppError> {
    read_instruction_text(&user_home.join(original_path))
}

pub(crate) fn read_instruction_text(path: &Path) -> Result<String, AppError> {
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

pub(crate) fn prepare_instruction_module(
    source: &InstructionOrganizeSource,
    body: String,
    agent_id: &str,
) -> PreparedInstruction {
    // Library 名称保留来源、类型与原文件名，便于用户直接识别模块。 / Library names retain source, type, and original filename for direct recognition.
    let module_name = source.module_file_name.clone();

    PreparedInstruction {
        agent_id: agent_id.to_owned(),
        agent_directory: crate::runtime::backup::agent_backup_directory(agent_id)
            .unwrap_or_default()
            .to_owned(),
        description: source.description.clone(),
        remove_source: source.remove_source,
        source_checksum: sha256(body.as_bytes()),
        body,
        resource_id: instruction_resource_id(&module_name),
        module_file_name: module_name,
        original_path: source.original_path.clone(),
        source_type: source.source_type,
    }
}

pub(crate) fn instruction_resource_id(module_file_name: &str) -> String {
    format!(
        "instruction/{}",
        module_file_name
            .strip_suffix(".md")
            .unwrap_or(module_file_name)
    )
}

pub(crate) fn instruction_module_contents(module: &PreparedInstruction) -> String {
    let description = serde_json::to_string(&module.description).unwrap_or_default();
    let agent_id = &module.agent_id;
    let agent_directory = &module.agent_directory;
    let original_path =
        serde_json::to_string(&module.original_path).unwrap_or_else(|_| "\"\"".to_owned());
    format!(
        "---\nschemaVersion: \"{DATA_SCHEMA_VERSION}\"\nresourceId: {}\ntype: instruction\nscope: user\ndescription: {description}\nauthorOrigin: nativeMigrated\nimportOrigin:\n  agentId: {agent_id}\n  originalPath: {original_path}\nsourceChecksum: {}\ncontentStats:\n  bodySizeBytes: {}\ntags: [{agent_directory}, migrated]\n---\n\n{}",
        module.resource_id,
        module.source_checksum,
        module.body.as_bytes().len(),
        module.body,
    )
}

pub(crate) fn instruction_module_exists(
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

pub(crate) fn update_instruction_registry(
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
                "description": module.description,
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

pub(crate) fn remove_instruction_file(path: &Path) -> Result<(), AppError> {
    fs::remove_file(path)
        .map_err(|error| AppError::filesystem(FilesystemOperation::Remove, path, &error))
}
