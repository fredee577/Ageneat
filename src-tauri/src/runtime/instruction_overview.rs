use super::{
    constants::MAX_TEXT_FILE_BYTES,
    library::read_text,
    path_guard::boundary,
    project::project_root,
    path_guard::read_only_path as guard,
};
use crate::errors::AppError;
use std::{collections::BTreeSet, fs, path::Path};
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstructionOverviewRequest {
    pub agent_id: String,
    pub scope: String,
    pub path: String,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstructionOverviewFile {
    path: String,
    name: String,
    empty: bool,
    estimated_tokens: u64,
}

pub(crate) fn read(
    home: &Path,
    request: &InstructionOverviewRequest,
) -> Result<Vec<InstructionOverviewFile>, AppError> {
    let config = boundary(&request.agent_id)?;
    let (root, files, directories) = match request.scope.as_str() {
        "user" => (
            home.to_path_buf(),
            &config.instruction_files,
            &config.instruction_roots,
        ),
        "project" => (
            project_root(home, &request.path)?,
            &config.project_instruction_files,
            &config.project_instruction_roots,
        ),
        _ => return Err(AppError::invalid_request()),
    };
    let mut paths: BTreeSet<String> = files.iter().cloned().collect();
    let mut count = 0;
    for directory in directories {
        collect(&root, directory, 0, &mut count, &mut paths)?;
    }
    let mut budget = 16 * MAX_TEXT_FILE_BYTES;
    let mut result = Vec::new();
    for relative in paths {
        let path = guard(&root, &relative)?;
        match fs::metadata(&path) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err(AppError::operation_failed()),
            Ok(_) => (),
        }
        let body = read_text(&path, &mut budget)?;
        let empty = body.trim().is_empty();
        result.push(InstructionOverviewFile {
            path: path.to_string_lossy().into_owned(),
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            empty,
            estimated_tokens: if empty {
                0
            } else {
                super::new_instruction::estimate_text_tokens(body.as_bytes())
            },
        });
    }
    Ok(result)
}
fn collect(
    root: &Path,
    relative: &str,
    depth: usize,
    count: &mut usize,
    paths: &mut BTreeSet<String>,
) -> Result<(), AppError> {
    if depth > 32 {
        return Err(AppError::precondition_failed());
    }
    let directory = guard(root, relative)?;
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(AppError::operation_failed()),
    };
    for entry in entries {
        *count += 1;
        if *count > 5000 {
            return Err(AppError::precondition_failed());
        }
        let entry = entry.map_err(|_| AppError::operation_failed())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = entry
            .file_type()
            .map_err(|_| AppError::operation_failed())?;
        if name.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let child = format!("{relative}/{name}");
        if kind.is_dir() {
            collect(root, &child, depth + 1, count, paths)?;
        } else if name.ends_with(".md") {
            paths.insert(child);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scans_actual_files_without_locks_and_distinguishes_empty() {
        let base =
            std::env::temp_dir().join(format!("instruction-overview-{}", uuid::Uuid::new_v4()));
        let home = base.join("home");
        let project = base.join("project");
        fs::create_dir_all(home.join(".claude/rules")).unwrap();
        fs::create_dir_all(&project).unwrap();
        let user = InstructionOverviewRequest {
            agent_id: "claude".into(),
            scope: "user".into(),
            path: String::new(),
        };
        assert!(read(&home, &user).unwrap().is_empty());
        fs::write(home.join(".claude/CLAUDE.md"), " \n\t").unwrap();
        fs::write(home.join(".claude/rules/test.md"), "12345678").unwrap();
        let files = read(&home, &user).unwrap();
        assert_eq!(files.len(), 2);
        assert!(files
            .iter()
            .any(|file| file.empty && file.estimated_tokens == 0));
        assert!(files
            .iter()
            .any(|file| !file.empty && file.estimated_tokens == 2));
        fs::write(project.join("AGENTS.md"), "project").unwrap();
        let request = InstructionOverviewRequest {
            agent_id: "codex".into(),
            scope: "project".into(),
            path: project.to_string_lossy().into_owned(),
        };
        assert_eq!(read(&home, &request).unwrap().len(), 1);
        assert!(!home.join(".ageneat").exists());
        #[cfg(unix)]
        {
            fs::remove_file(project.join("AGENTS.md")).unwrap();
            std::os::unix::fs::symlink(home.join(".claude/CLAUDE.md"), project.join("AGENTS.md"))
                .unwrap();
            assert_eq!(read(&home, &request).unwrap().len(), 1);
        }
        fs::remove_dir_all(base).unwrap();
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct InstructionTarget {
    pub agent_id: String,
    pub scope: String,
    pub path: String,
    pub file_path: String,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct InstructionSave {
    #[serde(flatten)]
    pub target: InstructionTarget,
    pub body: String,
    pub expected_checksum: String,
}
fn editor_target(home: &Path, target: &InstructionTarget) -> Result<(std::path::PathBuf, String), AppError> {
    let request = InstructionOverviewRequest { agent_id: target.agent_id.clone(), scope: target.scope.clone(), path: target.path.clone() };
    // 仅允许已发现的原生 Instruction，路径边界由 Rust 再次校验。 / Revalidate native Instruction membership and paths in Rust.
    if !read(home, &request)?.iter().any(|file| file.path == target.file_path) { return Err(AppError::invalid_request()); }
    let root = if target.scope == "user" { home.to_path_buf() } else { project_root(home, &target.path)? };
    let relative = Path::new(&target.file_path).strip_prefix(&root).map_err(|_| AppError::invalid_request())?.to_str().ok_or_else(AppError::invalid_request)?.to_string();
    guard(&root, &relative)?;
    Ok((root, relative))
}
pub(crate) fn read_document(home: &Path, target: &InstructionTarget) -> Result<super::library_instruction::InstructionDocument, AppError> {
    let (root, relative) = editor_target(home, target)?;
    let mut budget = MAX_TEXT_FILE_BYTES;
    let body = read_text(&guard(&root, &relative)?, &mut budget)?;
    Ok(super::library_instruction::InstructionDocument { tools_catalog: None, name: None, description: None, checksum: super::filesystem::sha256(body.as_bytes()), body, tags: vec![] })
}
pub(crate) fn save_document(home: &Path, request: &InstructionSave) -> Result<super::library_instruction::InstructionDocument, AppError> {
    let target = &request.target;
    let (root, relative) = editor_target(home, target)?;
    super::project::guard(&root, &relative)?;
    if request.body.len() as u64 > MAX_TEXT_FILE_BYTES { return Err(AppError::invalid_request()); }
    let pending = if target.scope == "user" { super::project::pending_agent(home, &target.agent_id)? } else { super::project::pending(home, &target.path)? };
    if pending.is_some() { return Err(AppError::precondition_failed()); }
    let before = super::project::read_file(&root, &relative)?;
    if before.hash.as_deref() != Some(request.expected_checksum.as_str()) { return Err(AppError::precondition_failed()); }
    let mut after = before.clone();
    after.bytes = Some(request.body.as_bytes().to_vec());
    super::project_plugin::save_verified(home, &root, &target.agent_id, &before, &after, ".ageneat/backups/instruction-edit")?;
    read_document(home, target)
}

#[cfg(test)]
mod editor_tests {
    use super::*;
    #[test]
    fn edits_user_and_project_files_with_backup_and_checksum() {
        let base = std::env::temp_dir().join(format!("instruction-editor-{}", uuid::Uuid::new_v4()));
        let home = base.join("home"); let project = base.join("project");
        fs::create_dir_all(home.join(".claude")).unwrap(); fs::create_dir_all(&project).unwrap();
        let project = fs::canonicalize(project).unwrap();
        for (scope, path) in [("user", home.join(".claude/CLAUDE.md")), ("project", project.join("CLAUDE.md"))] {
            fs::write(&path, "original\n").unwrap();
            let target = InstructionTarget { agent_id: "claude".into(), scope: scope.into(), path: project.to_string_lossy().into_owned(), file_path: path.to_string_lossy().into_owned() };
            let before = read_document(&home, &target).unwrap();
            let mut request: InstructionSave = serde_json::from_value(serde_json::json!({ "agentId":"claude", "scope":scope, "path":project, "filePath":path, "body":"updated\n", "expectedChecksum":before.checksum })).unwrap();
            let saved = save_document(&home, &request).unwrap();
            assert_eq!(saved.body, "updated\n"); assert_eq!(fs::read_to_string(&path).unwrap(), "updated\n");
            assert!(save_document(&home, &request).is_err());
            request.expected_checksum = saved.checksum;
            fs::write(&path, "external change").unwrap();
            assert!(save_document(&home, &request).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), "external change");
        }
        let backups: Vec<_> = fs::read_dir(home.join(".ageneat/backups/instruction-edit")).unwrap().collect();
        assert_eq!(backups.len(), 2);
        for backup in backups { let value: serde_json::Value = serde_json::from_slice(&fs::read(backup.unwrap().path()).unwrap()).unwrap(); assert_eq!(value["bytes"], serde_json::json!(b"original\n".to_vec())); }
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn reads_linked_instruction_but_rejects_linked_writes() {
        let home = std::env::temp_dir().join(format!("instruction-editor-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".claude")).unwrap();
        let path = home.join(".claude/settings.json"); fs::write(&path, "{}").unwrap();
        let mut target = InstructionTarget { agent_id: "claude".into(), scope: "user".into(), path: String::new(), file_path: path.to_string_lossy().into_owned() };
        assert!(read_document(&home, &target).is_err());
        #[cfg(unix)] { let link = home.join(".claude/CLAUDE.md"); std::os::unix::fs::symlink(&path, &link).unwrap(); target.file_path = link.to_string_lossy().into_owned();
            let document = read_document(&home, &target).unwrap();
            let request: InstructionSave = serde_json::from_value(serde_json::json!({"agentId":"claude","scope":"user","path":"","filePath":link,"body":"changed","expectedChecksum":document.checksum})).unwrap();
            assert!(save_document(&home, &request).is_err()); }
        assert_eq!(fs::read_to_string(path).unwrap(), "{}");
        fs::remove_dir_all(home).unwrap();
    }
}
