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
    // 关闭时跳过启动探测，保留安装发现与版本读取。 / Skip launch probing when disabled; keep discovery and version reads.
    let check_command = super::preferences::read(&home)?.cli_command_check;
    let resolver = PlatformCommandResolver::from_current_environment()?;
    if request.agents.len() > 16 {
        return Err(AppError::invalid_request());
    }
    let mut agents = Vec::new();
    let mut roots = Vec::new();
    for target in request.agents {
        if rules().get(&target.agent_id) != Some(&target)
            || !safe_name(&target.agent_id)
            || !super::path_guard::is_safe_relative_path(&target.config_directory) || !target.config_directory.split('/').all(safe_name)
            || target
                .desktop_names
                .iter()
                .chain(target.desktop_bundle_ids.iter())
                .chain(target.windows_package_names.iter())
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
    for (target, root, config_root, directory_error) in roots {
        let (launch, command_version) = target
            .launch
            .as_ref()
            .filter(|_| check_command)
            .map(|rule| crate::platform::cli_launch::detect(rule, &home))
            .map(|(launch, version)| (Some(launch), version))
            .unwrap_or((None, None));
        let command_available = launch.as_ref().is_some_and(|launch| {
            launch.status == crate::models::scan_result::CliLaunchStatus::Available
        });
        let mut candidates = Vec::new();
        if !command_available {
            if let Some(path) = launch
                .as_ref()
                .and_then(|result| result.command_path.as_ref())
            {
                candidates.push(std::path::PathBuf::from(path));
            }
            for command in &target.command_names {
                if let Ok(Some(path)) = resolver.find_executable(&[command.clone()]) {
                    candidates.push(path);
                }
            }
            candidates.extend(discovery::cli_candidates(&target.cli_paths, &home));
        }
        // CLI 查询不执行桌面查找，避免应用解析产生启动副作用。 / CLI queries skip desktop lookup and its activation side effects.
        let supports_desktop = !target.desktop_names.is_empty() || !target.windows_package_names.is_empty();
        let desktops = if request.cli_only || !supports_desktop { Vec::new() } else { discovery::desktop_candidates(
            &target.desktop_names,
            &target.desktop_bundle_ids,
            &target.windows_desktop_paths,
            &target.windows_package_names,
            &home,
        ) };
        let mut desktop = EditionInstallation {
            installed: false,
            version: None,
            manual_adjust: false,
            executable_path: None,
            launch: None,
        };
        for path in &desktops {
            if let Some(version) = discovery::desktop_version(path, &target.desktop_bundle_ids) {
                desktop.installed = true;
                if desktop.version.is_none() {
                    desktop.version = version;
                }
                // 已确认身份的桌面包可能携带 CLI。 / A verified desktop bundle may also contain the CLI.
                for relative in &target.bundled_cli_paths {
                    if !command_available && super::path_guard::is_safe_relative_path(relative) {
                        candidates.push(path.join(relative));
                    }
                }
            }
        }
        // 默认命令成功即采用其结果；备用本体不会覆盖用户实际使用的版本。 / A successful default command wins over all fallback installations.
        let executable_path = launch
            .as_ref()
            .and_then(|launch| launch.command_path.as_ref())
            .and_then(|path| fs::canonicalize(path).ok())
            .map(|path| path.to_string_lossy().into_owned());
        let mut cli = EditionInstallation {
            installed: command_available,
            version: command_version,
            manual_adjust: false,
            executable_path: if command_available {
                executable_path
            } else {
                None
            },
            launch,
        };
        if !command_available {
            if let Some(rule) = target.launch.as_ref() {
                if let Some((path, version)) = newest_cli(candidates, |path| {
                    if !is_executable_file(&resolver.platform(), path) {
                        return None;
                    }
                    let args: Vec<_> = rule.args.iter().map(String::as_str).collect();
                    discovery::output(path, &args)
                        .and_then(|output| crate::platform::cli_launch::version(rule, &output))
                }) {
                    cli.installed = true;
                    cli.version = Some(version.to_string());
                    cli.executable_path = Some(path.to_string_lossy().into_owned());
                }
            }
        }
        agents.push(AgentInstallation {
            agent_id: target.agent_id,
            target_root: root.to_string_lossy().into_owned(),
            config_root,
            editions: if request.cli_only || !supports_desktop { BTreeMap::from([("cli".into(), cli)]) } else { BTreeMap::from([("cli".into(), cli), ("desktop".into(), desktop)]) },
            directory_error,
        });
    }
    Ok(AgentDiscoveryResult {
        agents,
        platform: resolver.platform(),
    })
}

fn newest_cli(
    candidates: Vec<std::path::PathBuf>,
    mut probe: impl FnMut(&Path) -> Option<semver::Version>,
) -> Option<(std::path::PathBuf, semver::Version)> {
    let mut seen = std::collections::HashSet::new();
    let mut best: Option<(std::path::PathBuf, semver::Version)> = None;
    for candidate in candidates {
        let Ok(path) = fs::canonicalize(candidate) else {
            continue;
        };
        if !seen.insert(path.clone()) {
            continue;
        }
        let Some(version) = probe(&path) else {
            continue;
        };
        if best
            .as_ref()
            .is_none_or(|(_, current)| version.cmp_precedence(current).is_gt())
        {
            best = Some((path, version));
        }
    }
    best
}

pub(crate) fn read_installations(home: &Path) -> Result<BTreeMap<String, SavedAgentInstallation>, AppError> {
    let path = home.join(".ageneat/setting.json");
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(error) => return Err(AppError::filesystem(FilesystemOperation::Read, &path, &error)),
    };
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| AppError::operation_failed())?;
    match value.get("agentInstallations") {
        Some(installations) => serde_json::from_value(installations.clone()).map_err(|_| AppError::operation_failed()),
        None => Ok(BTreeMap::new()),
    }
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
                        || (edition == "desktop" && rules().get(id).is_none_or(|rule| rule.desktop_names.is_empty() && rule.windows_package_names.is_empty()))
                        || (!state.installed && state.version.is_some())
                        || state.version.as_ref().is_some_and(|v| v.len() > 256)
                        || state.executable_path.as_ref().is_some_and(|p| {
                            edition != "cli" || !Path::new(p).is_absolute() || p.len() > 4096
                        })
                        || state.launch.as_ref().is_some_and(|launch| {
                            edition != "cli"
                                || rules()
                                    .get(id)
                                    .and_then(|rule| rule.launch.as_ref())
                                    .is_none_or(|rule| launch.command != rule.command)
                                || launch
                                    .command_path
                                    .as_ref()
                                    .is_some_and(|p| !Path::new(p).is_absolute() || p.len() > 4096)
                                || chrono::DateTime::parse_from_rfc3339(&launch.checked_at).is_err()
                        })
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
        let mut value = serde_json::to_value(state).map_err(|_| AppError::operation_failed())?;
        if let Some(cli) = value
            .get_mut("editions")
            .and_then(|e| e.get_mut("cli"))
            .and_then(|c| c.as_object_mut())
        {
            cli.entry("executablePath")
                .or_insert(serde_json::Value::Null);
        }
        installations.insert(id, value);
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

    #[test]
    fn claude_version_cache_is_not_an_installation_entry() {
        let home = fixture();
        let cached = home.join(".local/share/claude/versions/2.1.89");
        fs::create_dir_all(cached.parent().unwrap()).unwrap();
        fs::write(&cached, b"cached executable").unwrap();
        let paths = &rules().get("claude").unwrap().cli_paths;
        let candidates = crate::platform::discovery::cli_candidates(paths, &home);
        assert!(!candidates.contains(&cached));
        assert!(candidates.contains(&home.join(".local/bin/claude")));
        fs::remove_dir_all(home).unwrap();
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
                        manual_adjust: true,
                        executable_path: None,
                        launch: None,
                    },
                )]),
            },
        )])
    }

    #[test]
    fn rejects_unsupported_desktop_state() {
        let home = fixture();
        let mut values = settings(&home);
        let mut value = values.remove("codex").unwrap();
        value.config_root = Some(home.join(".claude").to_string_lossy().into_owned());
        let cli = value.editions.remove("cli").unwrap();
        value.editions.insert("desktop".into(), cli);
        assert!(save(&home, BTreeMap::from([("claude".into(), value)])).is_err());
        fs::remove_dir_all(home).unwrap();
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
            result["agentInstallations"]["codex"]["editions"]["cli"]["manualAdjust"],
            true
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
            cli_only: false,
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
    #[test]
    fn saves_launch_evidence_and_rejects_foreign_command() {
        let home = fixture();
        let mut input = settings(&home);
        let cli = input
            .get_mut("codex")
            .unwrap()
            .editions
            .get_mut("cli")
            .unwrap();
        cli.executable_path = Some(home.join("codex").to_string_lossy().into_owned());
        cli.launch = Some(crate::models::scan_result::CliLaunch {
            command: "codex".into(),
            status: crate::models::scan_result::CliLaunchStatus::CommandNotFound,
            command_path: None,
            checked_at: "2026-10-02T08:00:00Z".into(),
        });
        save(&home, input).unwrap();
        let saved: serde_json::Value =
            serde_json::from_slice(&fs::read(home.join(".ageneat/setting.json")).unwrap()).unwrap();
        assert_eq!(
            saved["agentInstallations"]["codex"]["editions"]["cli"]["launch"]["status"],
            "commandNotFound"
        );
        let mut input: BTreeMap<String, SavedAgentInstallation> =
            serde_json::from_value(saved["agentInstallations"].clone()).unwrap();
        input
            .get_mut("codex")
            .unwrap()
            .editions
            .get_mut("cli")
            .unwrap()
            .launch
            .as_mut()
            .unwrap()
            .command = "arbitrary".into();
        assert!(save(&home, input).is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn fallback_chooses_newest_valid_version_and_deduplicates() {
        let home = fixture();
        let paths: Vec<_> = ["old", "preview", "stable", "invalid"]
            .iter()
            .map(|name| home.join(name))
            .collect();
        for path in &paths {
            fs::write(path, "fixture").unwrap();
        }
        let mut candidates = paths.clone();
        candidates.push(paths[0].clone());
        let mut calls = 0;
        let result = newest_cli(candidates, |path| {
            calls += 1;
            match path.file_name().unwrap().to_str().unwrap() {
                "old" => Some(semver::Version::parse("2.1.9").unwrap()),
                "preview" => Some(semver::Version::parse("2.1.226-alpha.10").unwrap()),
                "stable" => Some(semver::Version::parse("2.1.226").unwrap()),
                _ => None,
            }
        })
        .unwrap();
        assert_eq!(result.0, fs::canonicalize(&paths[2]).unwrap());
        assert_eq!(calls, 4);
        assert!(newest_cli(paths, |_| None).is_none());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn reads_saved_installations_without_discovery_or_writes() {
        let home = fixture();
        assert!(read_installations(&home).unwrap().is_empty());
        save(&home, settings(&home)).unwrap();
        let path = home.join(".ageneat/setting.json");
        let before = fs::read(&path).unwrap();
        assert!(read_installations(&home).unwrap()["codex"].editions["cli"].installed);
        assert_eq!(fs::read(&path).unwrap(), before);
        fs::write(&path, "invalid").unwrap();
        assert!(read_installations(&home).is_err());
        fs::remove_dir_all(home).unwrap();
    }

}
