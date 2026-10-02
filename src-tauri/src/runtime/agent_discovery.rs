use crate::{
    errors::{AppError, FilesystemOperation},
    models::scan_result::{
        AgentDiscoveryRequest, AgentDiscoveryResult, AgentDiscoveryTarget, AgentInstallation,
        EditionInstallation, SavedAgentInstallation,
    },
    platform::{current_user_home, discovery, is_executable_file, PlatformCommandResolver},
};
use std::{
    collections::BTreeMap,
    fs,
    path::{Component, Path},
};

// Native 独立核对随应用打包的 Adapter 规则，拒绝任意路径执行请求。 / Native independently checks bundled Adapter rules to reject arbitrary executable requests.
fn rules() -> &'static BTreeMap<String, AgentDiscoveryTarget> {
    static RULES: std::sync::OnceLock<BTreeMap<String, AgentDiscoveryTarget>> =
        std::sync::OnceLock::new();
    RULES.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/adapters/agent-discovery.json"))
            .expect("Adapter 发现规则必须有效 / Adapter discovery rules must be valid")
    })
}

fn safe_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() < 160
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_' | b' '))
        && value != "."
        && value != ".."
}

pub(crate) fn discover(request: AgentDiscoveryRequest) -> Result<AgentDiscoveryResult, AppError> {
    let home = current_user_home()?;
    let resolver = PlatformCommandResolver::from_current_environment()?;
    if request.agents.len() > 16 {
        return Err(AppError::invalid_request());
    }
    let mut agents = Vec::new();
    let mut roots = Vec::new();
    for target in request.agents {
        if rules().get(&target.agent_id) != Some(&target)
            || !safe_name(&target.agent_id)
            || !safe_name(&target.config_directory)
            || target
                .desktop_names
                .iter()
                .chain(target.desktop_bundle_ids.iter())
                .any(|s| !safe_name(s))
            || target
                .cli_paths
                .iter()
                .chain(target.windows_desktop_paths.iter())
                .any(|s| {
                    s.len() > 1024 || Path::new(s).components().any(|c| c == Component::ParentDir)
                })
            || target.cli_paths.len()
                + target.desktop_names.len()
                + target.desktop_bundle_ids.len()
                + target.windows_desktop_paths.len()
                > 40
        {
            return Err(AppError::invalid_request());
        }
        let root = home.join(&target.config_directory);
        let (config_root, directory_error) = match fs::read_dir(&root) {
            Ok(_) => (Some(root.to_string_lossy().into_owned()), None),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (None, None),
            Err(e) => (
                None,
                Some(AppError::filesystem(FilesystemOperation::Read, &root, &e)),
            ),
        };
        roots.push((target, root, config_root, directory_error));
    }
    // 先完成所有默认目录检查，再探测安装形态。 / Check all default roots before probing editions.
    for (target, root, config_root, directory_error) in roots {
        let mut candidates = Vec::new();
        for command in &target.command_names {
            if let Ok(Some(path)) = resolver.find_executable(&[command.clone()]) {
                candidates.push(path);
            }
        }
        candidates.extend(
            target
                .cli_paths
                .iter()
                .filter_map(|p| discovery::expand(p, &home)),
        );
        let desktops = discovery::desktop_candidates(
            &target.desktop_names,
            &target.desktop_bundle_ids,
            &target.windows_desktop_paths,
            &home,
        );
        let mut desktop = EditionInstallation {
            installed: false,
            version: None,
            source: "auto".into(),
        };
        for path in &desktops {
            if let Some(version) = discovery::desktop_version(path, &target.desktop_bundle_ids) {
                desktop.installed = true;
                if desktop.version.is_none() {
                    desktop.version = version;
                }
                // 已确认身份的桌面包可能携带 CLI。 / A verified desktop bundle may also contain the CLI.
                for relative in &target.bundled_cli_paths {
                    if super::path_guard::is_safe_relative_path(relative) {
                        candidates.push(path.join(relative));
                    }
                }
            }
        }
        candidates.dedup();
        let mut cli = EditionInstallation {
            installed: false,
            version: None,
            source: "auto".into(),
        };
        for path in candidates {
            if !is_executable_file(&resolver.platform(), &path) {
                continue;
            }
            cli.installed = true;
            if let Some(version) =
                discovery::output(&path, &["--version"]).filter(|s| !s.is_empty())
            {
                cli.version = Some(version);
                break;
            }
        }
        agents.push(AgentInstallation {
            agent_id: target.agent_id,
            target_root: root.to_string_lossy().into_owned(),
            config_root,
            editions: BTreeMap::from([("cli".into(), cli), ("desktop".into(), desktop)]),
            directory_error,
        });
    }
    Ok(AgentDiscoveryResult {
        agents,
        platform: resolver.platform(),
    })
}

pub(crate) fn save(
    home: &Path,
    settings: BTreeMap<String, SavedAgentInstallation>,
) -> Result<(), AppError> {
    if settings.len() > 16
        || settings.iter().any(|(id, value)| {
            !safe_name(id)
                || (!rules().contains_key(id)
                    || value.config_root.as_ref().is_some_and(|p| {
                        rules()
                            .get(id)
                            .is_none_or(|rule| Path::new(p) != home.join(&rule.config_directory))
                    }))
                || value.editions.iter().any(|(edition, state)| {
                    !matches!(edition.as_str(), "cli" | "desktop")
                        || !matches!(state.source.as_str(), "auto" | "manual")
                        || (!state.installed && state.version.is_some())
                        || state.version.as_ref().is_some_and(|v| v.len() > 256)
                })
        })
    {
        return Err(AppError::invalid_request());
    }
    let root = home.join(".ageneat");
    let path = root.join("setting.json");
    // 设置写入不跟随软链接，损坏 JSON 不覆盖。 / Do not follow settings symlinks or overwrite malformed JSON.
    for candidate in [&root, &path] {
        if fs::symlink_metadata(candidate).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(AppError::invalid_request());
        }
    }
    fs::create_dir_all(&root)
        .map_err(|e| AppError::filesystem(FilesystemOperation::Write, &root, &e))?;
    let mut value: serde_json::Value = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| AppError::operation_failed())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            serde_json::from_str(&super::initialization::setting_json())
                .map_err(|_| AppError::operation_failed())?
        }
        Err(e) => return Err(AppError::filesystem(FilesystemOperation::Read, &path, &e)),
    };
    let object = value
        .as_object_mut()
        .ok_or_else(AppError::operation_failed)?;
    let installations = object
        .entry("agentInstallations")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or_else(AppError::operation_failed)?;
    for (id, state) in settings {
        installations.insert(
            id,
            serde_json::to_value(state).map_err(|_| AppError::operation_failed())?,
        );
    }
    super::filesystem::replace_file_atomically(
        &path,
        &serde_json::to_vec_pretty(&value).map_err(|_| AppError::operation_failed())?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> std::path::PathBuf {
        let home = std::env::temp_dir().join(format!("ageneat-finding-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(home.join(".ageneat")).unwrap();
        home
    }

    fn settings(home: &Path) -> BTreeMap<String, SavedAgentInstallation> {
        BTreeMap::from([(
            "codex".into(),
            SavedAgentInstallation {
                config_root: Some(home.join(".codex").to_string_lossy().into_owned()),
                editions: BTreeMap::from([(
                    "cli".into(),
                    EditionInstallation {
                        installed: true,
                        version: None,
                        source: "manual".into(),
                    },
                )]),
            },
        )])
    }

    #[test]
    fn save_merges_settings_and_preserves_other_agents() {
        let home = fixture();
        let path = home.join(".ageneat/setting.json");
        fs::write(&path, r#"{"locale":"en-US","window":{"width":1150},"agentInstallations":{"claude":{"configRoot":null,"editions":{}}}}"#).unwrap();
        save(&home, settings(&home)).unwrap();
        let result: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(result["window"]["width"], 1150);
        assert!(result["agentInstallations"]["claude"].is_object());
        assert_eq!(
            result["agentInstallations"]["codex"]["editions"]["cli"]["source"],
            "manual"
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn malformed_settings_and_non_default_roots_are_not_overwritten() {
        let home = fixture();
        let path = home.join(".ageneat/setting.json");
        fs::write(&path, "broken json").unwrap();
        assert!(save(&home, settings(&home)).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "broken json");
        let mut input = settings(&home);
        input.get_mut("codex").unwrap().config_root =
            Some(home.join("custom").to_string_lossy().into_owned());
        assert!(save(&home, input).is_err());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn rejects_untrusted_discovery_candidates() {
        let mut value: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/adapters/agent-discovery.json"))
                .unwrap();
        value["codex"]["cliPaths"] = serde_json::json!(["/tmp/arbitrary-executable"]);
        let target = serde_json::from_value(value["codex"].clone()).unwrap();
        assert!(discover(AgentDiscoveryRequest {
            agents: vec![target]
        })
        .is_err());
    }

    #[cfg(unix)]
    #[test]
    fn settings_symlink_is_not_followed() {
        let home = fixture();
        let outside = home.join("outside.json");
        fs::write(&outside, "{}").unwrap();
        std::os::unix::fs::symlink(&outside, home.join(".ageneat/setting.json")).unwrap();
        assert!(save(&home, settings(&home)).is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), "{}");
        fs::remove_dir_all(home).unwrap();
    }
}
