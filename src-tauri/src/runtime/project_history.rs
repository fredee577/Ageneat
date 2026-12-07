use super::path_guard::{boundary, read_only_source_path};
use crate::errors::AppError;
use serde::{Deserialize, Serialize};
use std::{fs, io::{Read, Seek, SeekFrom}, path::Path};

const MAX_HISTORY_FILE_BYTES: usize = 1024 * 1024;
const MAX_HISTORY_PREFIX_BYTES: usize = 64 * 1024;
const MAX_HISTORY_TAIL_BYTES: usize = 32 * 1024;
const MAX_HISTORY_BYTES: usize = 64 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRequest {
    pub agent_id: String,
    pub root: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryFile {
    directory: String,
    pub(crate) name: String,
    pub(crate) content: String,
    tail_content: String,
    truncated: bool,
    modified_at: u64,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HistorySnapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    index_content: Option<String>,
    directories: Vec<String>,
    pub(crate) files: Vec<HistoryFile>,
    pub(crate) incomplete: bool,
}

pub fn read_at_home(home: &Path, request: &HistoryRequest) -> Result<HistorySnapshot, AppError> {
    if boundary(&request.agent_id)?.project_history_root.as_deref() != Some(request.root.as_str()) {
        return Err(AppError::path_out_of_bounds());
    }
    let root = read_only_source_path(home, &request.agent_id, &request.root)?;
    let mut snapshot = HistorySnapshot::default();
    let scope = boundary(&request.agent_id)?;
    let depth = scope.project_history_depth.unwrap_or(1);
    if !(1..=4).contains(&depth) {
        return Err(AppError::invalid_request());
    }
    let pattern = scope
        .session_file_pattern
        .as_ref()
        .map(|pattern| regex::Regex::new(pattern))
        .transpose()
        .map_err(|_| AppError::invalid_request())?;
    let mut entries = vec![root.clone()];
    // 只遍历声明层数，限制总目录数，不进入会话附件。 / Traverse only declared levels with a directory budget, never session attachments.
    let mut directory_budget = 2000usize;
    for _ in 0..depth {
        let mut next = Vec::new();
        for parent in entries {
            let relative = parent
                .strip_prefix(home)
                .map_err(|_| AppError::path_out_of_bounds())?
                .to_string_lossy()
                .replace('\\', "/");
            let parent = match read_only_source_path(home, &request.agent_id, &relative) {
                Ok(parent) => parent,
                Err(_) => {
                    snapshot.incomplete = true;
                    continue;
                }
            };
            let children = match fs::read_dir(parent) {
                Ok(children) => children,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => {
                    snapshot.incomplete = true;
                    continue;
                }
            };
            for entry in children.take(10001) {
                if directory_budget == 0 {
                    snapshot.incomplete = true;
                    break;
                }
                directory_budget -= 1;
                match entry.and_then(|entry| Ok((entry.file_type()?, entry.path()))) {
                    Ok((kind, path)) if kind.is_dir() => next.push(path),
                    Ok((kind, _)) if kind.is_symlink() => snapshot.incomplete = true,
                    Err(_) => snapshot.incomplete = true,
                    _ => (),
                }
            }
        }
        entries = next;
    }
    if let Some(index) = &scope.project_history_index {
        let read_index = (|| -> Result<Option<String>, AppError> {
            let path = read_only_source_path(home, &request.agent_id, index)?;
            match fs::symlink_metadata(&path) {
                Ok(metadata) if metadata.is_file() => (),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                _ => return Err(AppError::scan_failed()),
            }
            let file = match fs::File::open(path) {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(_) => return Err(AppError::scan_failed()),
            };
            let mut bytes = Vec::new();
            file.take(4 * 1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| AppError::scan_failed())?;
            if bytes.len() > 4 * 1024 * 1024 {
                return Err(AppError::scan_failed());
            }
            String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| AppError::scan_failed())
        })();
        match read_index {
            Ok(content) => snapshot.index_content = content,
            Err(_) => snapshot.incomplete = true,
        }
    }
    let mut remaining = MAX_HISTORY_BYTES;
    for entry in entries {
        let directory = entry
            .strip_prefix(&root)
            .map_err(|_| AppError::path_out_of_bounds())?
            .to_string_lossy()
            .replace('\\', "/");
        let relative = format!("{}/{}", request.root, directory);
        let path = read_only_source_path(home, &request.agent_id, &relative)?;
        snapshot.directories.push(directory.clone());
        let files = match fs::read_dir(path) {
            Ok(files) => files,
            Err(_) => {
                snapshot.incomplete = true;
                continue;
            }
        };
        for (index, entry) in files.enumerate() {
            if index >= 10000 || snapshot.files.len() >= 10000 || remaining == 0 {
                snapshot.incomplete = true;
                break;
            }
            let result = (|| -> Result<Option<HistoryFile>, AppError> {
                let entry = entry.map_err(|_| AppError::scan_failed())?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.ends_with(".jsonl") && !(pattern.is_some() && name.ends_with(".jsonl.zst")) {
                    return Ok(None);
                }
                if pattern
                    .as_ref()
                    .is_some_and(|pattern| !pattern.is_match(&name))
                {
                    return Ok(None);
                }
                let path = read_only_source_path(home, &request.agent_id, &format!("{relative}/{name}"))?;
                if fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) { snapshot.incomplete = true; return Ok(None); }
                if !fs::symlink_metadata(&path)
                    .map_err(|_| AppError::scan_failed())?
                    .is_file()
                {
                    return Ok(None);
                }
                let limit = remaining
                    .min(MAX_HISTORY_FILE_BYTES)
                    .min(MAX_HISTORY_PREFIX_BYTES);
                let mut bytes = Vec::new();
                let mut file = fs::File::open(&path).map_err(|_| AppError::scan_failed())?;
                let metadata = file.metadata().map_err(|_| AppError::scan_failed())?;
                let size = metadata.len();
                let modified_at = metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as u64)
                    .unwrap_or(0);
                // 仅传开头完整记录窗口，供 Adapter 提取项目元数据。 / Return only the initial complete-record window for Adapter project metadata.
                let compressed = name.ends_with(".zst");
                let truncated = if compressed {
                    // 压缩历史只解码开头窗口，不为读取末尾而展开整个文件。 / Decode only the prefix instead of expanding the entire archive for its tail.
                    super::session_reader::reader(file.try_clone().map_err(|_| AppError::scan_failed())?, true)?
                        .take(limit as u64 + 1).read_to_end(&mut bytes).map_err(|_| AppError::scan_failed())?;
                    let truncated = bytes.len() > limit;
                    bytes.truncate(limit);
                    truncated
                } else {
                    (&mut file).take(limit as u64).read_to_end(&mut bytes).map_err(|_| AppError::scan_failed())?;
                    size > bytes.len() as u64
                };
                remaining -= bytes.len();
                if truncated {
                    if let Some(end) = bytes.iter().rposition(|byte| *byte == b'\n') {
                        bytes.truncate(end + 1)
                    } else {
                        bytes.clear()
                    }
                }
                // 末尾窗口只供 Adapter 提取最新活动时间，不解析或传输完整会话。 / The tail window only lets adapters read the latest activity time, never full sessions.
                let tail_content = if !truncated {
                    String::from_utf8_lossy(&bytes).into_owned()
                } else if compressed {
                    String::new()
                } else {
                    let tail_limit = remaining.min(MAX_HISTORY_TAIL_BYTES);
                    if tail_limit == 0 {
                        String::new()
                    } else {
                        let mut tail = Vec::new();
                        file.seek(SeekFrom::End(-(tail_limit as i64)))
                            .map_err(|_| AppError::scan_failed())?;
                        (&mut file).take(tail_limit as u64)
                            .read_to_end(&mut tail)
                            .map_err(|_| AppError::scan_failed())?;
                        remaining -= tail.len();
                        // 从窗口中的首个换行开始，避免将半条 JSONL 记录交给 Adapter。 / Drop the partial first JSONL record in the tail window.
                        if let Some(start) = tail.iter().position(|byte| *byte == b'\n') {
                            String::from_utf8_lossy(&tail[start + 1..]).into_owned()
                        } else {
                            String::new()
                        }
                    }
                };
                Ok(Some(HistoryFile {
                    directory: directory.clone(),
                    name,
                    content: String::from_utf8_lossy(&bytes).into_owned(),
                    tail_content,
                    truncated,
                    modified_at,
                }))
            })();
            match result {
                Ok(Some(file)) => {
                    if file.truncated && file.content.is_empty() {
                        snapshot.incomplete = true;
                    }
                    snapshot.files.push(file)
                }
                Ok(None) => (),
                Err(_) => snapshot.incomplete = true,
            }
        }
    }
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pi_timestamped_history_is_discovered_and_session_is_readable() {
        let home = std::env::temp_dir().join(format!("ageneat-pi-history-{}", uuid::Uuid::new_v4()));
        let directory = "--Users-fredee-myProject-skilltest4--";
        let name = "2026-12-05T16-58-16-729Z_01a24724-6318-73ed-bb9b-6dc9eaebe499.jsonl";
        let relative = format!(".pi/agent/sessions/{directory}/{name}");
        fs::create_dir_all(home.join(&relative).parent().unwrap()).unwrap();
        let content = concat!(
            "{\"type\":\"session\",\"version\":3,\"id\":\"01a24724-6318-73ed-bb9b-6dc9eaebe499\",\"timestamp\":\"2026-12-05T16:58:16.729Z\",\"cwd\":\"/Users/fredee/myProject/skilltest4\"}\n",
            "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"hello\"}]}}\n"
        );
        fs::write(home.join(&relative), content).unwrap();
        fs::write(home.join(&relative).with_file_name("not-a-session.jsonl"), content).unwrap();
        let request = HistoryRequest { agent_id: "piAgent".into(), root: ".pi/agent/sessions".into() };
        let result = read_at_home(&home, &request).unwrap();
        assert!(!result.incomplete);
        assert_eq!(result.files.len(), 1);
        assert_eq!(result.files[0].directory, directory);
        assert_eq!(result.files[0].name, name);
        let reference = super::super::session::SessionReference { agent_id: "piAgent".into(), path: relative };
        let session = super::super::session::read_at_home(&home, &reference).unwrap();
        assert_eq!(session.content, content);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn reads_claude_registry_without_session_history() {
        let home = std::env::temp_dir().join(format!("ageneat-registry-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&home).unwrap();
        let registry = r#"{"projects":{"/project":{}}}"#;
        fs::write(home.join(".claude.json"), registry).unwrap();
        let request = HistoryRequest { agent_id: "claude".into(), root: ".claude/projects".into() };
        let result = read_at_home(&home, &request).unwrap();
        assert_eq!(result.index_content.as_deref(), Some(registry));
        assert!(result.files.is_empty());
        assert!(!result.incomplete);
        fs::remove_file(home.join(".claude.json")).unwrap();
        let result = read_at_home(&home, &request).unwrap();
        assert!(result.index_content.is_none());
        assert!(!result.incomplete);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn compressed_history_is_bounded_and_corruption_is_reported() {
        let home = std::env::temp_dir().join(format!("ageneat-zst-history-{}", uuid::Uuid::new_v4()));
        let root = home.join(".codex/sessions/2026/09/25");
        fs::create_dir_all(&root).unwrap();
        let name = "rollout-2026-09-25T10-00-00-12345678-1234-1234-1234-123456789012.jsonl.zst";
        let content = "{\"type\":\"session_meta\"}\n".to_owned() + &"{}\n".repeat(100_000);
        let compressed = zstd::stream::encode_all(content.as_bytes(), 1).unwrap();
        fs::write(root.join(name), &compressed).unwrap();
        let request = HistoryRequest { agent_id: "codex".into(), root: ".codex/sessions".into() };
        let result = read_at_home(&home, &request).unwrap();
        assert!(!result.incomplete);
        assert_eq!(result.files.len(), 1);
        assert!(result.files[0].truncated);
        assert!(result.files[0].content.starts_with("{\"type\":\"session_meta\"}"));
        assert!(result.files[0].content.len() <= MAX_HISTORY_PREFIX_BYTES);
        assert!(result.files[0].tail_content.is_empty());
        assert_eq!(fs::read(root.join(name)).unwrap(), compressed);
        fs::write(root.join(name), b"invalid zstd").unwrap();
        let result = read_at_home(&home, &request).unwrap();
        assert!(result.incomplete);
        assert!(result.files.is_empty());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn reads_declared_nested_history_and_optional_index_only() {
        let home = std::env::temp_dir().join(format!("ageneat-history-{}", uuid::Uuid::new_v4()));
        let root = home.join(".codex/sessions/2026/09/25");
        let name = "rollout-2026-09-25T10-00-00-12345678-1234-1234-1234-123456789012_22345678-1234-1234-1234-123456789012.jsonl";
        fs::create_dir_all(root.join("attachments")).unwrap();
        fs::create_dir_all(home.join(".codex/archived_sessions")).unwrap();
        fs::write(root.join(name), "{}\n").unwrap();
        fs::write(root.join("unrelated.jsonl"), "private").unwrap();
        fs::write(root.join("attachments").join(name), "private").unwrap();
        fs::write(home.join(".codex/archived_sessions").join(name), "private").unwrap();
        fs::write(home.join(".codex/session_index.jsonl"), "index").unwrap();
        let request = HistoryRequest {
            agent_id: "codex".into(),
            root: ".codex/sessions".into(),
        };
        let result = read_at_home(&home, &request).unwrap();
        assert_eq!(result.files.len(), 1);
        assert_eq!(result.files[0].directory, "2026/09/25");
        assert_eq!(result.index_content.as_deref(), Some("index"));
        assert!(!result.incomplete);
        fs::remove_file(home.join(".codex/session_index.jsonl")).unwrap();
        assert!(!read_at_home(&home, &request).unwrap().incomplete);
        fs::remove_dir_all(home).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn rejects_linked_nested_directories_and_title_index() {
        let home = std::env::temp_dir().join(format!("ageneat-history-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".codex/sessions/2026")).unwrap();
        fs::create_dir_all(home.join("private")).unwrap();
        fs::write(home.join("private/index"), "private").unwrap();
        std::os::unix::fs::symlink(home.join("private"), home.join(".codex/sessions/2026/09"))
            .unwrap();
        std::os::unix::fs::symlink(
            home.join("private/index"),
            home.join(".codex/session_index.jsonl"),
        )
        .unwrap();
        let result = read_at_home(
            &home,
            &HistoryRequest {
                agent_id: "codex".into(),
                root: ".codex/sessions".into(),
            },
        )
        .unwrap();
        assert!(result.incomplete);
        assert!(result.files.is_empty());
        assert!(result.index_content.is_none());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn missing_history_is_empty_and_large_files_are_bounded() {
        let home = std::env::temp_dir().join(format!("ageneat-history-{}", uuid::Uuid::new_v4()));
        let request = HistoryRequest {
            agent_id: "claude".into(),
            root: ".claude/projects".into(),
        };
        assert!(read_at_home(&home, &request)
            .unwrap()
            .directories
            .is_empty());
        let root = home.join(".claude/projects/project");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("large.jsonl"), "{}\n".repeat(400_000)).unwrap();
        let result = read_at_home(&home, &request).unwrap();
        assert!(result.files[0].truncated);
        assert!(result.files[0].content.len() <= 64 * 1024);
        assert!(result.files[0].content.ends_with('\n'));
        assert!(result.files[0].tail_content.len() <= 32 * 1024);
        assert!(result.files[0].tail_content.ends_with('\n'));
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn preserves_initial_records_when_agent_metadata_is_not_first() {
        let home = std::env::temp_dir().join(format!("ageneat-history-{}", uuid::Uuid::new_v4()));
        let root = home.join(".claude/projects/project");
        let name = "12345678-1234-1234-1234-123456789012.jsonl";
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join(name),
            format!(
                "{{\"type\":\"last-prompt\"}}\n{{\"type\":\"user\",\"cwd\":\"/project\"}}\n{}",
                "x".repeat(MAX_HISTORY_PREFIX_BYTES)
            ),
        )
        .unwrap();
        let result = read_at_home(
            &home,
            &HistoryRequest {
                agent_id: "claude".into(),
                root: ".claude/projects".into(),
            },
        )
        .unwrap();
        assert!(result.files[0].truncated);
        assert!(result.files[0].content.contains("\"cwd\":\"/project\""));
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn reads_only_top_level_files_and_rejects_other_roots() {
        let home = std::env::temp_dir().join(format!("ageneat-history-{}", uuid::Uuid::new_v4()));
        let root = home.join(".claude/projects/project");
        fs::create_dir_all(root.join("session/subagents")).unwrap();
        fs::write(root.join("session.jsonl"), "{}\n").unwrap();
        fs::write(root.join("session/subagents/agent.jsonl"), "secret").unwrap();
        let mut request = HistoryRequest {
            agent_id: "claude".into(),
            root: ".claude/projects".into(),
        };
        let result = read_at_home(&home, &request).unwrap();
        assert_eq!(result.files.len(), 1);
        assert_eq!(result.directories, vec!["project"]);
        request.root = ".claude".into();
        assert!(read_at_home(&home, &request).is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn skips_symlink_files() {
        let home = std::env::temp_dir().join(format!("ageneat-history-{}", uuid::Uuid::new_v4()));
        let root = home.join(".claude/projects/project");
        fs::create_dir_all(&root).unwrap();
        fs::write(home.join("private"), "secret").unwrap();
        std::os::unix::fs::symlink(home.join("private"), root.join("session.jsonl")).unwrap();
        let result = read_at_home(
            &home,
            &HistoryRequest {
                agent_id: "claude".into(),
                root: ".claude/projects".into(),
            },
        )
        .unwrap();
        assert!(result.files.is_empty());
        assert!(result.incomplete);
        fs::remove_dir_all(home).unwrap();
    }
}
