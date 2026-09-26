use super::path_guard::{boundary, guarded_source, is_safe_relative_path};
use crate::errors::AppError;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionReference {
    pub agent_id: String,
    pub path: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSnapshot {
    pub content: String,
    pub checksum: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSession {
    pub reference: SessionReference,
    pub checksum: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCommand {
    pub cwd: String,
    pub executable: String,
    pub args: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchSession {
    pub reference: SessionReference,
    pub command: TerminalCommand,
    pub terminal_id: String,
}

fn session_path(home: &Path, reference: &SessionReference) -> Result<PathBuf, AppError> {
    let scope = boundary(&reference.agent_id)?;
    let root = scope
        .project_history_root
        .as_deref()
        .ok_or_else(AppError::unsupported)?;
    let relative = reference
        .path
        .strip_prefix(&format!("{root}/"))
        .ok_or_else(AppError::path_out_of_bounds)?;
    let parts: Vec<_> = relative.split('/').collect();
    // 仅授权历史目录下的主会话文件，不接受目录删除或任意路径。 / Authorize only main session files, never directories or arbitrary paths.
    if !is_safe_relative_path(relative)
        || parts.len() != scope.project_history_depth.unwrap_or(1) + 1
        || session_file_id(scope, parts.last().copied().unwrap_or_default()).is_none()
    {
        return Err(AppError::path_out_of_bounds());
    }
    let path = guarded_source(home, &reference.agent_id, &reference.path)?;
    if !fs::symlink_metadata(&path)
        .map_err(|_| AppError::not_found())?
        .is_file()
    {
        return Err(AppError::path_out_of_bounds());
    }
    Ok(path)
}

fn session_file_id(scope: &super::path_guard::AgentBoundary, name: &str) -> Option<String> {
    let id = if let Some(pattern) = &scope.session_file_pattern {
        let pattern = regex::Regex::new(pattern).ok()?;
        pattern.captures(name)?.name("id")?.as_str().to_owned()
    } else {
        name.strip_suffix(".jsonl")?.to_owned()
    };
    uuid::Uuid::parse_str(&id).ok()?;
    Some(id)
}

pub fn read_at_home(
    home: &Path,
    reference: &SessionReference,
) -> Result<SessionSnapshot, AppError> {
    let path = session_path(home, reference)?;
    const MAX_BYTES: u64 = 64 * 1024 * 1024;
    let file = fs::File::open(&path).map_err(|_| AppError::scan_failed())?;
    if file.metadata().map_err(|_| AppError::scan_failed())?.len() > MAX_BYTES {
        return Err(AppError::precondition_failed());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| AppError::scan_failed())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(AppError::precondition_failed());
    }
    let checksum = format!("{:x}", Sha256::digest(&bytes));
    let content = String::from_utf8(bytes).map_err(|_| AppError::scan_failed())?;
    Ok(SessionSnapshot { content, checksum })
}

pub fn delete_at_home(home: &Path, request: &DeleteSession) -> Result<(), AppError> {
    let path = session_path(home, &request.reference)?;
    if read_at_home(home, &request.reference)?.checksum != request.checksum {
        return Err(AppError::precondition_failed());
    }
    session_path(home, &request.reference)?;
    fs::remove_file(path).map_err(|_| AppError::operation_failed())
}

pub fn validate_launch(home: &Path, request: &LaunchSession) -> Result<(), AppError> {
    let path = session_path(home, &request.reference)?;
    let scope = boundary(&request.reference.agent_id)?;
    let id = session_file_id(
        scope,
        path.file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(AppError::invalid_request)?,
    )
    .ok_or_else(AppError::invalid_request)?;
    if scope.resume_executable.as_deref() != Some(request.command.executable.as_str())
        || request.command.args
            != scope
                .resume_args
                .iter()
                .map(|arg| arg.replace("{sessionId}", &id))
                .collect::<Vec<_>>()
    {
        return Err(AppError::invalid_request());
    }
    let cwd = Path::new(&request.command.cwd);
    if !cwd.is_absolute() || !cwd.is_dir() || request.command.cwd.contains(['\0', '\n', '\r']) {
        return Err(AppError::invalid_request());
    }
    for ancestor in cwd.ancestors() {
        if fs::symlink_metadata(ancestor)
            .map_err(|_| AppError::not_found())?
            .file_type()
            .is_symlink()
        {
            return Err(AppError::path_out_of_bounds());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_sessions_validate_resume_identity_and_delete_only_unchanged_transcripts() {
        let home = std::env::temp_dir().join(format!("ageneat-session-{}", uuid::Uuid::new_v4()));
        let reference = SessionReference { agent_id: "codexCli".into(), path: ".codex/sessions/2026/09/25/rollout-2026-09-25T10-00-00-12345678-1234-1234-1234-123456789012_22345678-1234-1234-1234-123456789012.jsonl".into() };
        fs::create_dir_all(home.join(".codex/sessions/2026/09/25")).unwrap();
        fs::write(home.join(&reference.path), "{}\n").unwrap();
        fs::write(home.join(".codex/session_index.jsonl"), "index").unwrap();
        let snapshot = read_at_home(&home, &reference).unwrap();
        let mut launch = LaunchSession {
            reference: reference.clone(),
            terminal_id: "system".into(),
            command: TerminalCommand {
                cwd: fs::canonicalize(&home).unwrap().to_string_lossy().into(),
                executable: "codex".into(),
                args: vec![
                    "resume".into(),
                    "12345678-1234-1234-1234-123456789012".into(),
                ],
            },
        };
        assert!(validate_launch(&home, &launch).is_ok());
        launch.command.args[1] = "22345678-1234-1234-1234-123456789012".into();
        assert!(validate_launch(&home, &launch).is_err());
        for path in [
            reference
                .path
                .replace("sessions/2026/09/25", "archived_sessions"),
            reference.path.replace("2026/09/25", "2026/09/../25"),
            reference.path.replace("rollout-", "other-"),
        ] {
            assert!(read_at_home(
                &home,
                &SessionReference {
                    agent_id: "codexCli".into(),
                    path
                }
            )
            .is_err());
        }
        let deletion = DeleteSession {
            reference: reference.clone(),
            checksum: snapshot.checksum,
        };
        fs::write(home.join(&reference.path), "changed").unwrap();
        assert!(delete_at_home(&home, &deletion).is_err());
        fs::write(home.join(&reference.path), "{}\n").unwrap();
        delete_at_home(&home, &deletion).unwrap();
        assert!(!home.join(&reference.path).exists());
        assert!(home.join(".codex/session_index.jsonl").exists());
        fs::remove_dir_all(home).unwrap();
    }
    fn fixture() -> (PathBuf, SessionReference) {
        let home = std::env::temp_dir().join(format!("ageneat-session-{}", uuid::Uuid::new_v4()));
        let reference = SessionReference {
            agent_id: "claudeCli".into(),
            path: ".claude/projects/project/12345678-1234-1234-1234-123456789012.jsonl".into(),
        };
        fs::create_dir_all(home.join(".claude/projects/project")).unwrap();
        fs::write(home.join(&reference.path), "{}\n").unwrap();
        (home, reference)
    }
    #[test]
    fn delete_requires_matching_hash_and_removes_only_transcript() {
        let (home, reference) = fixture();
        let snapshot = read_at_home(&home, &reference).unwrap();
        let request = DeleteSession {
            reference: reference.clone(),
            checksum: snapshot.checksum,
        };
        fs::write(home.join(&reference.path), "changed").unwrap();
        assert!(delete_at_home(&home, &request).is_err());
        fs::write(home.join(&reference.path), "{}\n").unwrap();
        delete_at_home(&home, &request).unwrap();
        assert!(!home.join(&reference.path).exists());
        assert!(home.join(".claude/projects/project").exists());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn rejects_traversal_and_arbitrary_commands() {
        let (home, mut reference) = fixture();
        let mut request = LaunchSession {
            reference: reference.clone(),
            terminal_id: "system".into(),
            command: TerminalCommand {
                cwd: home.to_string_lossy().into(),
                executable: "sh".into(),
                args: vec!["-c".into(), "echo bad".into()],
            },
        };
        assert!(validate_launch(&home, &request).is_err());
        request.command.executable = "claude".into();
        request.command.args = vec![
            "--resume".into(),
            "12345678-1234-1234-1234-123456789012".into(),
        ];
        request.command.cwd = fs::canonicalize(&home).unwrap().to_string_lossy().into();
        assert!(validate_launch(&home, &request).is_ok());
        reference.path = ".claude/projects/../settings.json".into();
        assert!(read_at_home(&home, &reference).is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symlink_transcripts() {
        let (home, reference) = fixture();
        fs::remove_file(home.join(&reference.path)).unwrap();
        fs::write(home.join("private"), "private").unwrap();
        std::os::unix::fs::symlink(home.join("private"), home.join(&reference.path)).unwrap();
        assert!(read_at_home(&home, &reference).is_err());
        assert!(delete_at_home(
            &home,
            &DeleteSession {
                reference,
                checksum: String::new()
            }
        )
        .is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
