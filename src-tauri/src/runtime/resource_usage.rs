use super::{
    path_guard::boundaries,
    filesystem::sha256,
    project::{guard, project_root},
};
use crate::{
    errors::AppError,
    models::project::{AgentLock, ProjectInfo, ProjectLock, ProjectFile, SkillWriteMode},
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs, io::Read, path::Path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageOutput {
    #[serde(skip_serializing_if = "Option::is_none")]
    resource_id: Option<String>,
    path: String,
    mode: Option<SkillWriteMode>,
    target: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageLock {
    pub(crate) scope: &'static str,
    pub(crate) agent_id: String,
    pub(crate) path: String,
    project_id: Option<String>,
    project_name: Option<String>,
    pub(crate) resource_ids: Vec<String>,
    outputs: Vec<UsageOutput>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginConfiguration {
    pub(crate) scope: &'static str,
    pub(crate) agent_id: String,
    pub(crate) path: String,
    project_id: Option<String>,
    project_name: Option<String>,
    pub(crate) file: Option<ProjectFile>,
    pub(crate) read_failed: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResourceUsageSnapshot {
    pub(crate) locks: Vec<UsageLock>,
    pub(crate) plugin_configs: Vec<PluginConfiguration>,
    pub(crate) incomplete: bool,
}

// 限制登记与 Lock 读取量；Plugin 原生配置另行受限读取。 / Bound registration and lock reads; native plugin configs are read separately.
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
            resource_id: None,
            path: o.path,
            mode: o.mode,
            target: o.target,
        })
        .collect()
}
// 原生层只受限读取配置，启用字段由 Adapter 解释。 / Read bounded config bytes; adapters interpret enablement.
fn plugin_config(root: &Path, relative: &str, budget: &mut u64) -> Result<ProjectFile, AppError> {
    let path = guard(root, relative)?;
    let bytes = match fs::File::open(path) {
        Ok(file) => {
            let limit = (*budget).min(16 * 1024 * 1024);
            let metadata = file.metadata().map_err(|_| AppError::operation_failed())?;
            if !metadata.is_file() || metadata.len() > limit { return Err(AppError::precondition_failed()); }
            let mut bytes = Vec::new();
            file.take(limit + 1).read_to_end(&mut bytes).map_err(|_| AppError::operation_failed())?;
            *budget = budget.saturating_sub(bytes.len() as u64);
            if bytes.len() as u64 > limit { return Err(AppError::precondition_failed()); }
            Some(bytes)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return Err(AppError::operation_failed()),
    };
    Ok(ProjectFile { direct_target: None, content_hash: None, path: relative.to_owned(), hash: bytes.as_ref().map(|bytes| sha256(bytes)), bytes, target: None, directory: false })
}
fn collect_plugin_config(result: &mut ResourceUsageSnapshot, root: &Path, agent: &str, relative: &str, info: Option<&ProjectInfo>, budget: &mut u64) {
    let file = plugin_config(root, relative, budget);
    result.incomplete |= file.is_err();
    result.plugin_configs.push(PluginConfiguration {
        scope: if info.is_some() { "project" } else { "user" }, agent_id: agent.to_owned(),
        path: root.to_string_lossy().into_owned(), project_id: info.map(|info| info.project_id.clone()), project_name: info.map(|info| info.name.clone()),
        read_failed: file.is_err(), file: file.ok(),
    });
}
pub(crate) fn read_at_home(home: &Path) -> ResourceUsageSnapshot { read_usage(home, true, None) }
pub(crate) fn read_skill_locks(home: &Path) -> ResourceUsageSnapshot { read_usage(home, false, None) }
pub(crate) fn read_plugin_projects(home: &Path, agent: &str) -> ResourceUsageSnapshot { read_usage(home, true, Some(agent)) }
fn read_usage(home: &Path, include_plugins: bool, plugin_agent: Option<&str>) -> ResourceUsageSnapshot {
    let mut result = ResourceUsageSnapshot::default();
    let mut budget = 64 * 1024 * 1024;
    for (agent, boundary) in boundaries().iter().filter(|(_, b)| b.native_agent) {
        if let Some(path) = boundary.plugin_config_path.as_ref().filter(|_| include_plugins && plugin_agent.is_none()) { collect_plugin_config(&mut result, home, agent, path, None, &mut budget); }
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
    // 独立读取共享 Lock，不把共享引用复制到各 Agent。 / Read shared ownership once, without duplicating agent references.
    for (source, boundary) in boundaries().iter().filter(|(_, b)| b.shared_lock_path.is_some()) {
        match read::<AgentLock>(home, boundary.shared_lock_path.as_ref().unwrap(), &mut budget) {
            Ok(Some(lock)) if lock.agent_id == *source && lock.schema_version == "1.0" => {
                let valid = lock.outputs.iter().all(|o| o.path.strip_prefix(&format!("{}/", boundary.skill_root)).is_some_and(|name| !name.is_empty() && !name.contains('/') && name != "." && name != ".."));
                if !valid { result.incomplete = true; continue; }
                let resource_ids: Vec<_> = lock.resources.into_iter().map(|r| r.resource_id).collect();
                let mut mapped = outputs(lock.outputs);
                for output in &mut mapped {
                    let id = format!("skill/{}", output.path.rsplit('/').next().unwrap_or_default());
                    if resource_ids.contains(&id) { output.resource_id = Some(id); }
                }
                result.locks.push(UsageLock { scope: "shared", agent_id: source.clone(), path: home.join(&boundary.skill_root).to_string_lossy().into(), project_id: None, project_name: None, resource_ids, outputs: mapped });
            }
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
            if let Some(path) = boundary.project_plugin_config_path.as_ref().or(boundary.plugin_config_path.as_ref()).filter(|_| include_plugins && plugin_agent.is_none_or(|target| target == agent)) { collect_plugin_config(&mut result, &root, agent, path, Some(&info), &mut budget); }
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
    #[test]
    fn reads_native_plugin_files_without_locks_and_observes_external_deletion() {
        let base = std::env::temp_dir().join(format!("ageneat-usage-native-{}", uuid::Uuid::new_v4()));
        let home = base.join("home"); let project = base.join("project");
        fs::create_dir_all(&home).unwrap(); fs::create_dir_all(&project).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        write(&home.join(format!(".ageneat/projects/{id}/project.json")), json!({"projectId":id,"name":"Demo","path":project}));
        for root in [&home, &project] {
            write(&root.join(".claude/settings.json"), json!({"enabledPlugins":{"demo@market":true}}));
            fs::create_dir_all(root.join(".codex")).unwrap();
            fs::write(root.join(".codex/config.toml"), "[plugins.demo]\nenabled = false\n").unwrap();
        }
        let first = read_at_home(&home);
        assert!(!first.incomplete); assert!(first.locks.is_empty());
        assert_eq!(first.plugin_configs.len(), 6);
        assert!(first.plugin_configs.iter().filter(|config| config.agent_id != "piAgent").all(|config| config.file.as_ref().unwrap().bytes.is_some()));
        assert!(first.plugin_configs.iter().filter(|config| config.agent_id == "piAgent").all(|config| config.file.as_ref().unwrap().bytes.is_none()));
        fs::remove_file(project.join(".claude/settings.json")).unwrap();
        let second = read_at_home(&home);
        assert!(!second.incomplete);
        assert!(second.plugin_configs.iter().find(|config| config.scope == "project" && config.agent_id == "claude").unwrap().file.as_ref().unwrap().bytes.is_none());
        fs::create_dir(project.join(".claude/settings.json")).unwrap();
        let failed = read_at_home(&home);
        assert!(failed.incomplete);
        assert!(failed.plugin_configs.iter().any(|config| config.scope == "project" && config.agent_id == "claude" && config.read_failed));
        fs::remove_dir_all(base).unwrap();
    }

}
