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
    let mut resolved_paths = BTreeSet::new();
    for relative in paths {
        let path = guard(&root, &relative)?;
        match fs::metadata(&path) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err(AppError::operation_failed()),
            Ok(_) => (),
        }
        // 合并大小写别名；保留大小写敏感磁盘上的独立文件。 / Merge case aliases, preserving distinct files on case-sensitive disks.
        let resolved = fs::canonicalize(&path).map_err(|_| AppError::operation_failed())?;
        if !resolved_paths.insert(resolved.clone()) {
            continue;
        }
        // 保留符号链接入口，普通文件显示磁盘上的实际名称。 / Preserve symlink entries; show actual disk names for regular files.
        let path = if fs::symlink_metadata(&path).map_err(|_| AppError::operation_failed())?.file_type().is_symlink() {
            path
        } else {
            path.with_file_name(resolved.file_name().ok_or_else(AppError::operation_failed)?)
        };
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
    fn pi_case_aliases_are_unique_in_both_scopes() {
        let base = std::env::temp_dir().join(format!("pi-instruction-case-{}", uuid::Uuid::new_v4()));
        let home = base.join("home");
        let project = base.join("project");
        fs::create_dir_all(home.join(".pi/agent")).unwrap();
        fs::create_dir_all(&project).unwrap();
        let home = fs::canonicalize(home).unwrap();
        let project = fs::canonicalize(project).unwrap();
        for scope in ["user", "project"] {
            let directory = if scope == "user" { home.join(".pi/agent") } else { project.clone() };
            let request = InstructionOverviewRequest { agent_id: "pi".into(), scope: scope.into(), path: project.to_string_lossy().into_owned() };
            for name in ["AGENTS.md", "AGENTS.MD"] {
                let source = directory.join(name);
                fs::write(&source, "instruction").unwrap();
                let files = read(&home, &request).unwrap();
                assert_eq!(files.len(), 1);
                assert_eq!(files[0].name, name);
                assert_eq!(files[0].path, source.to_string_lossy());
                assert!(!files[0].empty);
                fs::remove_file(source).unwrap();
            }
            fs::write(directory.join("AGENTS.md"), "lower").unwrap();
            if !directory.join("AGENTS.MD").exists() {
                fs::write(directory.join("AGENTS.MD"), "upper").unwrap();
                assert_eq!(read(&home, &request).unwrap().len(), 2);
            }
        }
        fs::remove_dir_all(base).unwrap();
    }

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
    let root = if target.scope == "user" { home.to_path_buf() } else { project_root(home, &target.path)? };
    // 仅规范化根目录别名，文件仍按声明路径校验，不能通过解析文件链接扩大编辑范围。 / Normalize root aliases only; keep file membership and link checks intact.
    let canonical_root = fs::canonicalize(&root).map_err(|_| AppError::operation_failed())?;
    let relative_to_root = |path: &Path| crate::platform::relative_path(&root, path).or_else(|| crate::platform::relative_path(&canonical_root, path));
    let relative = relative_to_root(Path::new(&target.file_path)).ok_or_else(AppError::invalid_request)?;
    if !read(home, &request)?.iter().any(|file| relative_to_root(Path::new(&file.path)).as_deref() == Some(relative.as_str())) { return Err(AppError::invalid_request()); }
    guard(&root, &relative)?;
    Ok((root, relative))
}
pub(crate) fn read_document(home: &Path, target: &InstructionTarget) -> Result<super::library_instruction::InstructionDocument, AppError> {
    let (root, relative) = editor_target(home, target)?;
    let mut budget = MAX_TEXT_FILE_BYTES;
    let body = read_text(&guard(&root, &relative)?, &mut budget)?;
    Ok(super::library_instruction::InstructionDocument { tools_catalog: None, name: None, note: None, checksum: super::filesystem::sha256(body.as_bytes()), body, tags: vec![] })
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
    super::project_plugin::save_verified(home, &root, &target.agent_id, &before, &after, ".ageneat/tmp/instruction-edit")?;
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
        assert_eq!(fs::read_dir(home.join(".ageneat/tmp/instruction-edit")).unwrap().count(), 0);
        fs::remove_dir_all(base).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn accepts_windows_path_spellings_without_resolving_link_aliases() {
        let home = std::env::temp_dir().join(format!("instruction-path-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".claude")).unwrap();
        let file = home.join(".claude/CLAUDE.md");
        fs::write(&file, "original").unwrap();
        for path in [file.clone(), fs::canonicalize(&file).unwrap(), std::path::PathBuf::from(file.to_string_lossy().replace('\\', "/"))] {
            let target = InstructionTarget { agent_id: "claude".into(), scope: "user".into(), path: String::new(), file_path: path.to_string_lossy().into_owned() };
            assert_eq!(read_document(&home, &target).unwrap().body, "original");
        }
        fs::remove_dir_all(home).unwrap();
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

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct InstructionRename {
    #[serde(flatten)]
    pub target: InstructionTarget,
    pub name: String,
    pub expected_checksum: String,
}

pub(crate) fn rename_document(home: &Path, request: &InstructionRename) -> Result<String, AppError> {
    let target = &request.target;
    let (root, relative) = editor_target(home, target)?;
    let config = boundary(&target.agent_id)?;
    let (fixed, directories) = if target.scope == "user" {
        (&config.instruction_files, &config.instruction_roots)
    } else { (&config.project_instruction_files, &config.project_instruction_roots) };
    if fixed.contains(&relative) || !directories.iter().any(|directory| relative.starts_with(&format!("{directory}/"))) {
        return Err(AppError::invalid_request());
    }
    let name = &request.name;
    let stem = name.strip_suffix(".md").ok_or_else(AppError::invalid_request)?;
    super::resource_text::validate("name", stem)?;
    let reserved = stem.split('.').next().unwrap_or_default().to_ascii_lowercase();
    if stem.is_empty() || stem.starts_with('.') || stem.ends_with(['.', ' ']) || name.trim() != name
        || name.chars().any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch))
        || ["con", "prn", "aux", "nul"].contains(&reserved.as_str())
        || (reserved.len() == 4 && (reserved.starts_with("com") || reserved.starts_with("lpt")) && matches!(reserved.as_bytes()[3], b'1'..=b'9')) {
        return Err(AppError::invalid_request().with_reason("invalidFileName"));
    }
    let pending = if target.scope == "user" { super::project::pending_agent(home, &target.agent_id)? } else { super::project::pending(home, &target.path)? };
    if pending.is_some() { return Err(AppError::precondition_failed()); }
    let source = super::project::guard(&root, &relative)?;
    let before = super::project::read_file(&root, &relative)?;
    if before.hash.as_deref() != Some(request.expected_checksum.as_str()) { return Err(AppError::precondition_failed()); }
    if source.file_name().and_then(|value| value.to_str()) == Some(name) { return Ok(target.file_path.clone()); }
    let parent = source.parent().ok_or_else(AppError::invalid_request)?;
    for entry in fs::read_dir(parent).map_err(|_| AppError::operation_failed())? {
        if entry.map_err(|_| AppError::operation_failed())?.file_name().to_string_lossy().to_lowercase() == name.to_lowercase() {
            return Err(AppError::invalid_request().with_reason("duplicateName"));
        }
    }
    let destination = parent.join(name);
    let next = crate::platform::relative_path(&root, &destination).ok_or_else(AppError::invalid_request)?;
    super::project::guard(&root, &next)?;
    // 先创建不覆盖目标的同文件链接，再移除旧名；正文与权限保持不变。 / Link without overwriting, then remove the old name; preserve content and permissions.
    fs::hard_link(&source, &destination).map_err(|_| AppError::operation_failed())?;
    let finish = (|| {
        if super::project::read_file(&root, &relative)?.hash != before.hash || super::project::read_file(&root, &next)?.hash != before.hash { return Err(AppError::precondition_failed()); }
        fs::remove_file(super::project::guard(&root, &relative)?).map_err(|_| AppError::operation_failed())
    })();
    if let Err(error) = finish { let _ = fs::remove_file(&destination); return Err(error); }
    Ok(destination.to_string_lossy().into_owned())
}

#[cfg(test)]
mod rename_tests {
    use super::*;
    #[test]
    fn renames_only_custom_files_without_overwriting_or_changing_content() {
        let home = std::env::temp_dir().join(format!("instruction-rename-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".claude/rules")).unwrap();
        let home = fs::canonicalize(home).unwrap();
        for scope in ["user", "project"] {
            let root = if scope == "user" { home.clone() } else { home.join("project") };
            fs::create_dir_all(root.join(".claude/rules")).unwrap();
            let source = root.join(".claude/rules/rules.md");
            fs::write(&source, "original").unwrap();
            let mut request = InstructionRename { target: InstructionTarget { agent_id: "claude".into(), scope: scope.into(), path: root.to_string_lossy().into_owned(), file_path: source.to_string_lossy().into_owned() }, name: "team.md".into(), expected_checksum: super::super::filesystem::sha256(b"original") };
            fs::write(root.join(".claude/rules/team.md"), "occupied").unwrap();
            assert!(rename_document(&home, &request).is_err());
            fs::remove_file(root.join(".claude/rules/team.md")).unwrap();
            for name in ["../escape.md", "CON.md", ".hidden.md", "invalid?.md"] { request.name = name.into(); assert!(rename_document(&home, &request).is_err()); }
            request.name = "team.md".into();
            request.expected_checksum = "stale".into(); assert!(rename_document(&home, &request).is_err());
            request.expected_checksum = super::super::filesystem::sha256(b"original");
            let next = rename_document(&home, &request).unwrap();
            assert!(!source.exists()); assert_eq!(fs::read_to_string(&next).unwrap(), "original");
            let fixed = root.join(if scope == "user" { ".claude/CLAUDE.md" } else { "CLAUDE.md" });
            fs::write(&fixed, "original").unwrap(); request.target.file_path = fixed.to_string_lossy().into_owned();
            assert!(rename_document(&home, &request).is_err());
            #[cfg(unix)] {
                std::os::unix::fs::symlink(&next, &source).unwrap();
                request.target.file_path = source.to_string_lossy().into_owned(); request.name = "linked.md".into();
                assert!(rename_document(&home, &request).is_err());
            }
        }
        fs::remove_dir_all(home).unwrap();
    }
}
