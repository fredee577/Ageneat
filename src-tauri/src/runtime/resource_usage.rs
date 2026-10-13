use super::{
    path_guard::boundaries,
    project::{guard, project_root},
};
use crate::{
    errors::AppError,
    models::project::{AgentLock, ProjectInfo, ProjectLock, SkillWriteMode},
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs, io::Read, path::Path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageOutput {
    path: String,
    mode: Option<SkillWriteMode>,
    target: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageLock {
    scope: &'static str,
    agent_id: String,
    path: String,
    project_id: Option<String>,
    project_name: Option<String>,
    resource_ids: Vec<String>,
    outputs: Vec<UsageOutput>,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResourceUsageSnapshot {
    locks: Vec<UsageLock>,
    incomplete: bool,
}

// 只读取登记与 Lock，限制单文件及整轮读取量；不检查资源实体或重算哈希。 / Read registration and locks with bounded IO; never inspect resources or hash contents.
fn read<T: for<'de> Deserialize<'de>>(
    root: &Path,
    relative: &str,
    budget: &mut u64,
) -> Result<Option<T>, AppError> {
    let path = guard(root, relative)?;
    let file = match fs::File::open(&path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(AppError::operation_failed()),
    };
    let metadata = file.metadata().map_err(|_| AppError::operation_failed())?;
    let limit = (*budget).min(16 * 1024 * 1024);
    if !metadata.is_file() || metadata.len() > limit {
        return Err(AppError::precondition_failed());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| AppError::operation_failed())?;
    *budget = budget.saturating_sub(bytes.len() as u64);
    if bytes.len() as u64 > limit {
        return Err(AppError::precondition_failed());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| AppError::precondition_failed())
}
fn outputs(values: Vec<crate::models::project::ProjectOutput>) -> Vec<UsageOutput> {
    values
        .into_iter()
        .filter(|output| output.mode.is_some())
        .map(|o| UsageOutput {
            path: o.path,
            mode: o.mode,
            target: o.target,
        })
        .collect()
}
pub(crate) fn read_at_home(home: &Path) -> ResourceUsageSnapshot {
    let mut result = ResourceUsageSnapshot::default();
    let mut budget = 64 * 1024 * 1024;
    for (agent, boundary) in boundaries().iter().filter(|(_, b)| b.native_agent) {
        match read::<AgentLock>(
            home,
            &format!(".ageneat/agents/{}/agent-lock.json", boundary.directory),
            &mut budget,
        ) {
            Ok(Some(lock)) if lock.agent_id == *agent => result.locks.push(UsageLock {
                scope: "user",
                agent_id: agent.clone(),
                path: home.to_string_lossy().into_owned(),
                project_id: None,
                project_name: None,
                resource_ids: lock.resources.into_iter().map(|r| r.resource_id).collect(),
                outputs: outputs(lock.outputs),
            }),
            Ok(None) => (),
            _ => result.incomplete = true,
        }
    }
    let projects =
        match guard(home, ".ageneat/projects").and_then(|path| match fs::read_dir(path) {
            Ok(entries) => Ok(Some(entries)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(AppError::operation_failed()),
        }) {
            Ok(Some(entries)) => entries,
            Ok(None) => return result,
            Err(_) => {
                result.incomplete = true;
                return result;
            }
        };
    let mut seen = BTreeSet::new();
    for (index, entry) in projects.enumerate() {
        if index >= 5000 || budget == 0 {
            result.incomplete = true;
            break;
        }
        if entry
            .as_ref()
            .is_ok_and(|entry| entry.file_name() == ".DS_Store")
        {
            continue;
        }
        let load = || -> Result<(ProjectInfo, std::path::PathBuf), AppError> {
            let entry = entry.map_err(|_| AppError::operation_failed())?;
            let id = entry.file_name().to_string_lossy().into_owned();
            if uuid::Uuid::parse_str(&id).is_err() {
                return Err(AppError::invalid_request());
            }
            let info = read::<ProjectInfo>(
                home,
                &format!(".ageneat/projects/{id}/project.json"),
                &mut budget,
            )?
            .ok_or_else(AppError::not_found)?;
            if info.project_id != id {
                return Err(AppError::precondition_failed());
            }
            let root = project_root(home, &info.path)?;
            Ok((info, root))
        };
        let (info, root) = match load() {
            Ok(value) => value,
            Err(_) => {
                result.incomplete = true;
                continue;
            }
        };
        if !seen.insert(root.clone()) {
            result.incomplete = true;
            continue;
        }
        for (agent, boundary) in boundaries().iter().filter(|(_, b)| b.native_agent) {
            match read::<ProjectLock>(
                &root,
                &format!(".ageneat/{}/project-lock.json", boundary.directory),
                &mut budget,
            ) {
                Ok(Some(lock)) if lock.agent_id == *agent && lock.project_id == info.project_id => {
                    result.locks.push(UsageLock {
                        scope: "project",
                        agent_id: agent.clone(),
                        path: root.to_string_lossy().into_owned(),
                        project_id: Some(info.project_id.clone()),
                        project_name: Some(info.name.clone()),
                        resource_ids: lock.resources.into_iter().map(|r| r.resource_id).collect(),
                        outputs: outputs(lock.outputs),
                    })
                }
                Ok(None) => (),
                _ => result.incomplete = true,
            }
        }
    }
    result
        .locks
        .sort_by(|a, b| (&a.scope, &a.path, &a.agent_id).cmp(&(&b.scope, &b.path, &b.agent_id)));
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn write(path: &Path, value: serde_json::Value) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, value.to_string()).unwrap();
    }
    #[test]
    fn reads_both_scopes_without_resources_and_isolates_bad_locks() {
        let base = std::env::temp_dir().join(format!("ageneat-usage-{}", uuid::Uuid::new_v4()));
        let home = base.join("home");
        let project = base.join("project");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&project).unwrap();
        let empty = read_at_home(&home);
        assert!(!empty.incomplete);
        assert!(empty.locks.is_empty());
        assert!(!home.join(".ageneat").exists());
        let id = uuid::Uuid::new_v4().to_string();
        write(
            &home.join(format!(".ageneat/projects/{id}/project.json")),
            json!({"projectId":id,"name":"Demo","path":project}),
        );
        let mut lock = json!({"schemaVersion":"1.0","agentId":"claude","updatedAt":"now","resources":[{"resourceId":"skill/demo"}],"outputs":[{"path":".claude/skills/demo","mode":"symlink","target":"/library/demo","ownedKeys":[]}]});
        let user_path = home.join(".ageneat/agents/claude/agent-lock.json");
        write(&user_path, lock.clone());
        lock["projectId"] = json!(id);
        lock["outputs"][0]["mode"] = json!("copy");
        write(&project.join(".ageneat/claude/project-lock.json"), lock);
        let before = fs::read(&user_path).unwrap();
        let result = read_at_home(&home);
        assert!(!result.incomplete);
        assert_eq!(result.locks.len(), 2);
        assert_eq!(fs::read(&user_path).unwrap(), before);
        assert_eq!(result.locks[0].project_name.as_deref(), Some("Demo"));
        assert_eq!(
            result.locks[1].outputs[0].mode,
            Some(SkillWriteMode::Symlink)
        );
        write(
            &home.join(".ageneat/agents/codex/agent-lock.json"),
            json!({"broken":true}),
        );
        let partial = read_at_home(&home);
        assert!(partial.incomplete);
        assert_eq!(partial.locks.len(), 2);
        fs::remove_dir_all(&project).unwrap();
        assert!(read_at_home(&home).incomplete);
        #[cfg(unix)]
        {
            fs::remove_file(&user_path).unwrap();
            std::os::unix::fs::symlink(base.join("outside"), &user_path).unwrap();
            assert!(read_at_home(&home).locks.is_empty());
        }
        fs::remove_dir_all(base).unwrap();
    }
}
