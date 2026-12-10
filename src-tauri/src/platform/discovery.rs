use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

// 检测命令无 shell 拼接，限制耗时与输出。 / No shell interpolation; bound probe duration and output.
pub(crate) fn output(program: &Path, args: &[&str]) -> Option<String> {
    output_with_timeout(program, args, Duration::from_secs(3))
}

pub(crate) fn output_with_timeout(program: &Path, args: &[&str], timeout: Duration) -> Option<String> {
    bounded_output(program, args, timeout, 65536).ok()
}

pub(crate) fn bounded_output(program: &Path, args: &[&str], timeout: Duration, max_bytes: u64) -> Result<String, &'static str> {
    let mut command = Command::new(program);
    super::configure_background_process(&mut command);
    let mut child = command.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "process start failed")?;
    let stdout = child.stdout.take().ok_or("stdout unavailable")?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.take(max_bytes + 1).read_to_end(&mut bytes);
        let _ = sender.send(bytes);
    });
    let start = Instant::now();
    let success = loop {
        match child.try_wait() {
            Ok(Some(status)) => break if status.success() { Ok(()) } else { Err("process exited unsuccessfully") },
            Ok(None) if start.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(20))
            }
            _ => {
                super::terminate_process_tree(child.id());
                let _ = child.kill();
                let _ = child.wait();
                break Err("process timed out or wait failed");
            }
        }
    };
    success?;
    let bytes = receiver.recv_timeout(Duration::from_secs(1)).map_err(|_| "stdout read timed out")?;
    if bytes.len() as u64 > max_bytes { return Err("output exceeds size limit"); }
    Ok(String::from_utf8_lossy(&bytes).trim().to_owned())
}

pub(crate) fn expand(value: &str, home: &Path) -> Option<PathBuf> {
    if let Some(relative) = value.strip_prefix("~/") {
        return Some(home.join(relative));
    }
    if let Some(rest) = value.strip_prefix('%') {
        let (variable, suffix) = rest.split_once('%')?;
        if !matches!(variable, "LOCALAPPDATA" | "APPDATA" | "ProgramFiles") {
            return None;
        }
        return std::env::var_os(variable)
            .map(|root| PathBuf::from(root).join(suffix.trim_start_matches('/')));
    }
    let path = PathBuf::from(value);
    path.is_absolute().then_some(path)
}

// 仅展开 Adapter 声明路径中的单层 *，不递归扫描磁盘。 / Expand one declared wildcard directory, never recursively scan the disk.
pub(crate) fn cli_candidates(paths: &[String], home: &Path) -> Vec<PathBuf> {
    let mut result = Vec::new();
    for path in paths {
        let Some(expanded) = expand(path, home) else {
            continue;
        };
        let parts: Vec<_> = expanded.components().collect();
        if let Some(index) = parts.iter().position(|part| part.as_os_str() == "*") {
            if parts[index + 1..]
                .iter()
                .any(|part| part.as_os_str() == "*")
            {
                continue;
            }
            let root: PathBuf = parts[..index].iter().collect();
            let suffix: PathBuf = parts[index + 1..].iter().collect();
            if let Ok(entries) = std::fs::read_dir(root) {
                let mut matches: Vec<_> = entries
                    .flatten()
                    .map(|entry| entry.path().join(&suffix))
                    .collect();
                matches.sort();
                result.extend(matches);
            }
        } else {
            result.push(expanded);
        }
    }
    result
}

pub(crate) fn desktop_candidates(
    names: &[String],
    ids: &[String],
    windows: &[String],
    packages: &[String],
    home: &Path,
) -> Vec<PathBuf> {
    if cfg!(target_os = "windows") {
        let mut paths: Vec<_> = windows.iter().filter_map(|p| expand(p, home)).collect();
        // 只查询声明的应用登记，不扫描磁盘或启动应用。 / Query declared app registrations without disk traversal or activation.
        for package in packages {
            let package = package.replace('\'', "''");
            let script = format!("Get-AppxPackage -Name '{package}' | ForEach-Object {{ $root=$_.InstallLocation; $m=Get-AppxPackageManifest -Package $_; $m.Package.Applications.Application | ForEach-Object {{ if ($_.Executable) {{ Join-Path $root $_.Executable }} }} }}");
            if let Some(found) = output(Path::new("powershell.exe"), &["-NoProfile", "-NonInteractive", "-Command", &script]) {
                paths.extend(found.lines().map(PathBuf::from).filter(|p| p.is_absolute()));
            }
        }
        paths.sort();
        paths.dedup();
        return paths;
    }
    desktop_candidates_with_query(names, ids, home, |query| {
        output(Path::new("/usr/bin/mdfind"), &[query])
    })
}

fn desktop_candidates_with_query(
    names: &[String],
    ids: &[String],
    home: &Path,
    mut query_index: impl FnMut(&str) -> Option<String>,
) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for name in names {
        paths.push(PathBuf::from("/Applications").join(format!("{name}.app")));
        paths.push(home.join("Applications").join(format!("{name}.app")));
    }
    for id in ids {
        // 仅查询索引，避免 AppleScript 应用解析触发启动；最终仍核对 Bundle ID。 / Query metadata only: AppleScript application resolution may launch apps; verify bundle identity afterward.
        let query = format!("kMDItemCFBundleIdentifier == '{id}'");
        if let Some(found) = query_index(&query) {
            paths.extend(
                found
                    .lines()
                    .filter(|s| s.starts_with('/'))
                    .map(PathBuf::from),
            );
        }
    }
    paths.sort();
    paths.dedup();
    paths
}

pub(crate) fn bundle_field(path: &Path, field: &str) -> Option<String> {
    output(
        Path::new("/usr/libexec/PlistBuddy"),
        &[
            "-c",
            &format!("Print :{field}"),
            path.join("Contents/Info.plist").to_str()?,
        ],
    )
}

pub(crate) fn desktop_version(path: &Path, ids: &[String]) -> Option<Option<String>> {
    if cfg!(target_os = "macos") {
        let id = bundle_field(path, "CFBundleIdentifier")?;
        return ids
            .contains(&id)
            .then(|| bundle_field(path, "CFBundleShortVersionString"));
    }
    // Windows 使用候选可执行文件的版本信息，不启动桌面应用。 / Inspect Windows file metadata without launching the desktop application.
    if !path.is_file() {
        return None;
    }
    let escaped = path.to_string_lossy().replace('\'', "''");
    let script = format!("(Get-Item -LiteralPath '{escaped}').VersionInfo.ProductVersion");
    Some(
        output(
            Path::new("powershell.exe"),
            &["-NoProfile", "-NonInteractive", "-Command", &script],
        )
        .filter(|s| !s.is_empty()),
    )
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn desktop_lookup_uses_metadata_and_keeps_directory_fallback() {
        let home = Path::new("/Users/example");
        let names = vec!["Example".into()];
        let ids = vec!["com.example.app".into()];
        let paths = desktop_candidates_with_query(&names, &ids, home, |query| {
            assert_eq!(query, "kMDItemCFBundleIdentifier == 'com.example.app'");
            Some("/Volumes/Apps/Example.app\n/Applications/Example.app\ninvalid".into())
        });
        assert_eq!(
            paths,
            vec![
                PathBuf::from("/Applications/Example.app"),
                home.join("Applications/Example.app"),
                PathBuf::from("/Volumes/Apps/Example.app"),
            ]
        );
        assert_eq!(
            desktop_candidates_with_query(&names, &ids, home, |_| None),
            vec![
                PathBuf::from("/Applications/Example.app"),
                home.join("Applications/Example.app")
            ],
        );
    }

    #[test]
    fn desktop_name_alone_does_not_establish_identity() {
        let root =
            std::env::temp_dir().join(format!("ageneat-bundle-{}.app", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("Contents")).unwrap();
        std::fs::write(root.join("Contents/Info.plist"), r#"<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>unrelated.app</string><key>CFBundleShortVersionString</key><string>1.2.3</string></dict></plist>"#).unwrap();
        assert_eq!(desktop_version(&root, &["com.openai.codex".into()]), None);
        assert_eq!(
            desktop_version(&root, &["unrelated.app".into()]),
            Some(Some("1.2.3".into()))
        );
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn probe_failure_and_timeout_return_without_blocking_discovery() {
        assert_eq!(
            output(Path::new("/nonexistent/ageneat-command"), &["--version"]),
            None
        );
        let start = Instant::now();
        assert_eq!(output(Path::new("/bin/sleep"), &["5"]), None);
        assert!(start.elapsed() < Duration::from_secs(4));
        assert_eq!(
            output(Path::new("/usr/bin/printf"), &["1.2.3"]),
            Some("1.2.3".into())
        );
    }
    #[test]
    fn bounded_probe_reports_failures_and_allows_larger_environment_output() {
        assert_eq!(bounded_output(Path::new("/nonexistent/ageneat"), &[], Duration::from_secs(1), 64), Err("process start failed"));
        assert_eq!(bounded_output(Path::new("/usr/bin/false"), &[], Duration::from_secs(1), 64), Err("process exited unsuccessfully"));
        assert_eq!(bounded_output(Path::new("/usr/bin/printf"), &["12345"], Duration::from_secs(1), 4), Err("output exceeds size limit"));
        let large = "a".repeat(70000);
        assert_eq!(bounded_output(Path::new("/usr/bin/printf"), &[&large], Duration::from_secs(3), 1024 * 1024).unwrap().len(), 70000);
    }
    #[test]
    fn custom_probe_timeout_remains_bounded() {
        assert_eq!(output_with_timeout(Path::new("/bin/sleep"), &["1"], Duration::from_millis(50)), None);
        assert_eq!(output_with_timeout(Path::new("/usr/bin/printf"), &["ready"], Duration::from_secs(15)), Some("ready".into()));
    }
    #[test]
    fn expands_only_declared_installation_directory() {
        let home = std::env::temp_dir().join(format!("ageneat-cli-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(home.join(".nvm/versions/node/v24/bin")).unwrap();
        let expected = home.join(".nvm/versions/node/v24/bin/claude");
        std::fs::write(&expected, "").unwrap();
        assert_eq!(
            cli_candidates(&["~/.nvm/versions/node/*/bin/claude".into()], &home),
            vec![expected]
        );
        assert!(cli_candidates(&["~/.missing/*/claude".into()], &home).is_empty());
        std::fs::remove_dir_all(home).unwrap();
    }
}
