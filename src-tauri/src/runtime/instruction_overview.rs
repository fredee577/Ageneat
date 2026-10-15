use super::{
    constants::MAX_TEXT_FILE_BYTES,
    library::read_text,
    path_guard::boundary,
    project::{guard, project_root},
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
            assert!(read(&home, &request).is_err());
        }
        fs::remove_dir_all(base).unwrap();
    }
}
