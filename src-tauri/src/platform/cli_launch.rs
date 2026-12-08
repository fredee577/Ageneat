use crate::models::scan_result::{CliLaunch, CliLaunchRule, CliLaunchStatus};
use chrono::{SecondsFormat, Utc};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

fn shell_script(rule: &CliLaunchRule, marker: &str) -> String {
    let command = quote(&rule.command);
    let args = rule
        .args
        .iter()
        .map(|arg| quote(arg))
        .collect::<Vec<_>>()
        .join(" ");
    format!("ageneat_resolved=$(command -v {command}) || {{ printf '\\n{marker}:missing\\n'; exit 0; }}\nprintf '\\n{marker}:path:%s\\n{marker}:begin\\n' \"$ageneat_resolved\"\n{command} {args}\nageneat_result=$?\nprintf '\\n{marker}:exit:%s\\n' \"$ageneat_result\"")
}

fn terminate(child: &mut std::process::Child) {
    super::terminate_process_tree(child.id());
    let _ = child.kill();
    let _ = child.wait();
}

fn run(mut command: Command, timeout: Duration) -> (String, bool) {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // 独立会话脱离控制终端，同时建立进程组供超时清理。 / Detach from the controlling terminal and create a process group for timeout cleanup.
        // 安全：子进程执行前仅调用异步信号安全的 setsid。 / Safety: only async-signal-safe setsid is called before exec.
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let Ok(mut child) = command.spawn() else {
        return (String::new(), false);
    };
    let stdout = child.stdout.take().expect("piped stdout");
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.take(65536).read_to_end(&mut bytes);
        let _ = sender.send(bytes);
    });
    let start = Instant::now();
    let timed_out = loop {
        match child.try_wait() {
            Ok(Some(_)) => break false,
            Ok(None) if start.elapsed() < timeout => std::thread::sleep(Duration::from_millis(20)),
            Ok(None) => {
                terminate(&mut child);
                break true;
            }
            Err(_) => {
                terminate(&mut child);
                break false;
            }
        }
    };
    let bytes = receiver
        .recv_timeout(Duration::from_millis(200))
        .unwrap_or_default();
    (String::from_utf8_lossy(&bytes).into_owned(), timed_out)
}

fn interpret(rule: &CliLaunchRule, marker: &str, output: &str, timed_out: bool) -> CliLaunch {
    let path_prefix = format!("{marker}:path:");
    let command_path = output
        .lines()
        .find_map(|line| line.strip_prefix(&path_prefix))
        .filter(|path| Path::new(path).is_absolute())
        .map(str::to_owned);
    let body = output
        .split_once(&format!("{marker}:begin\n"))
        .map(|(_, tail)| {
            tail.split(&format!("{marker}:exit:"))
                .next()
                .unwrap_or_default()
        })
        .unwrap_or_default();
    let status = if timed_out {
        CliLaunchStatus::Timeout
    } else if output
        .lines()
        .any(|line| line == format!("{marker}:missing"))
    {
        CliLaunchStatus::CommandNotFound
    } else if output
        .lines()
        .any(|line| line == format!("{marker}:exit:0"))
        && regex::Regex::new(&rule.version_pattern).is_ok_and(|pattern| pattern.is_match(body))
    {
        CliLaunchStatus::Available
    } else {
        CliLaunchStatus::ExecutionFailed
    };
    CliLaunch {
        command: rule.command.clone(),
        status,
        command_path,
        checked_at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
    }
}

// 版本提取规则属于 Adapter；只接受能参与语义版本比较的结果。 / Adapter-owned extraction accepts comparable semantic versions only.
pub(crate) fn version(rule: &CliLaunchRule, output: &str) -> Option<semver::Version> {
    let pattern = regex::Regex::new(&rule.version_pattern).ok()?;
    semver::Version::parse(pattern.captures(output)?.name("version")?.as_str()).ok()
}

pub(crate) fn detect(rule: &CliLaunchRule, home: &Path) -> (CliLaunch, Option<String>) {
    let marker = format!("ageneat_{}", uuid::Uuid::new_v4().simple());
    let mut command;
    #[cfg(not(target_os = "windows"))]
    {
        let account = std::env::var("USER").unwrap_or_default();
        let shell = super::discovery::output(
            Path::new("/usr/bin/dscl"),
            &[".", "-read", &format!("/Users/{account}"), "UserShell"],
        )
        .and_then(|text| {
            text.strip_prefix("UserShell:")
                .map(|value| PathBuf::from(value.trim()))
        })
        .or_else(|| std::env::var_os("SHELL").map(PathBuf::from))
        .filter(|path| path.is_absolute() && path.is_file())
        .unwrap_or_else(|| PathBuf::from("/bin/zsh"));
        command = Command::new(&shell);
        // 不继承桌面应用注入的 PATH；登录交互式 Shell 自行加载用户配置。 / Do not inherit app-injected PATH; the login interactive shell loads user configuration.
        command
            .env_clear()
            .env("HOME", home)
            .env("USER", &account)
            .env("LOGNAME", &account)
            .env("SHELL", &shell)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("TERM", "dumb");
        for key in ["TMPDIR", "LANG", "LC_ALL"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command.args(["-lic", &shell_script(rule, &marker)]);
    }
    #[cfg(target_os = "windows")]
    {
        let q = |text: &str| format!("'{}'", text.replace('\'', "''"));
        let exe = q(&rule.command);
        let args = rule
            .args
            .iter()
            .map(|arg| q(arg))
            .collect::<Vec<_>>()
            .join(" ");
        let script = format!("$c=Get-Command {exe} -ErrorAction SilentlyContinue; if (!$c) {{ Write-Output '{marker}:missing'; exit }}; Write-Output ('{marker}:path:'+$c.Path); Write-Output '{marker}:begin'; $global:LASTEXITCODE=0; & {exe} {args}; $ok=$?; if ($ok -and $LASTEXITCODE -eq 0) {{ Write-Output '{marker}:exit:0' }} else {{ Write-Output '{marker}:exit:1' }}");
        command = Command::new("powershell.exe");
        // 使用系统和用户持久化 PATH，再由 PowerShell 加载 profile。 / Restore persistent machine/user PATH before PowerShell loads its profile.
        if let Some(path) = super::discovery::output(Path::new("powershell.exe"), &["-NoProfile", "-NonInteractive", "-Command", "[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')"]) { command.env("PATH", path); }
        command.args(["-NonInteractive", "-Command", &script]);
    }
    command.current_dir(home);
    let (output, timed_out) = run(command, Duration::from_secs(8));
    let output = output.replace("\r\n", "\n");
    let launch = interpret(rule, &marker, &output, timed_out);
    let version = output
        .split_once(&format!("{marker}:begin\n"))
        .and_then(|(_, body)| body.split_once(&format!("{marker}:exit:")))
        .and_then(|(body, _)| version(rule, body))
        .filter(|_| launch.status == CliLaunchStatus::Available)
        .map(|value| value.to_string());
    (launch, version)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rule() -> CliLaunchRule {
        CliLaunchRule {
            command: "codex".into(),
            args: vec!["--version".into()],
            version_pattern: "^codex-cli [0-9]".into(),
        }
    }
    #[test]
    fn distinguishes_outcomes_without_assuming_body_presence() {
        assert_eq!(
            interpret(&rule(), "m", "m:missing\n", false).status,
            CliLaunchStatus::CommandNotFound
        );
        assert_eq!(
            interpret(&rule(), "m", "", true).status,
            CliLaunchStatus::Timeout
        );
        let path = if cfg!(windows) { "C:\\tools\\codex.exe" } else { "/bin/codex" };
        let success = format!("m:path:{path}\nm:begin\ncodex-cli 1.2.3\nm:exit:0\n");
        assert_eq!(
            interpret(&rule(), "m", &success, false).status,
            CliLaunchStatus::Available
        );
        assert_eq!(
            interpret(&rule(), "m", &success, false)
                .command_path
                .as_deref(),
            Some(path)
        );
        assert_eq!(
            interpret(&rule(), "m", &success.replace("codex-cli", "other"), false).status,
            CliLaunchStatus::ExecutionFailed
        );
        assert_eq!(
            interpret(&rule(), "m", &success.replace("exit:0", "exit:1"), false).status,
            CliLaunchStatus::ExecutionFailed
        );
    }
    #[cfg(unix)]
    #[test]
    fn timeout_terminates_shell_and_child() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "sleep 20"]);
        let start = Instant::now();
        assert!(run(command, Duration::from_millis(100)).1);
        assert!(start.elapsed() < Duration::from_secs(2));
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn interactive_shell_has_no_controlling_terminal() {
        let home = std::env::temp_dir().join(format!("ageneat-shell-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        let mut command = Command::new("/bin/zsh");
        // 与实际探测一致，隔离 CI 环境和用户启动文件。 / Match probing and isolate CI environment and user startup files.
        command
            .env_clear()
            .env("HOME", &home)
            .env("ZDOTDIR", &home)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("TERM", "dumb")
            .args(["-flic", "printf 'ready\\n'; /bin/ps -o tty= -p $$"]);
        let (output, timed_out) = run(command, Duration::from_secs(8));
        std::fs::remove_dir_all(&home).unwrap();
        assert!(
            !timed_out,
            "交互式 Shell 不应被终端作业控制暂停 / Shell must not stop for terminal job control"
        );
        assert!(output.lines().any(|line| line == "ready"), "{output:?}");
        assert!(output.lines().any(|line| line.trim() == "??"), "{output}");
    }
    #[cfg(unix)]
    #[test]
    fn shell_probe_resolves_default_command_and_quotes_arguments() {
        let rule = CliLaunchRule {
            command: "printf".into(),
            args: vec!["%s".into(), "$(touch nope)".into()],
            version_pattern: regex::escape("$(touch nope)"),
        };
        let mut command = Command::new("/bin/sh");
        command.args(["-c", &shell_script(&rule, "m")]);
        let (output, timeout) = run(command, Duration::from_secs(2));
        assert_eq!(
            interpret(&rule, "m", &output, timeout).status,
            CliLaunchStatus::Available
        );
    }
    #[test]
    fn adapter_versions_validate_identity_and_prerelease() {
        let rules: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/adapters/agent-discovery.json"))
                .unwrap();
        let codex: CliLaunchRule =
            serde_json::from_value(rules["codex"]["launch"].clone()).unwrap();
        let claude: CliLaunchRule =
            serde_json::from_value(rules["claude"]["launch"].clone()).unwrap();
        assert_eq!(
            version(&codex, "codex-cli 0.158.0-alpha.2.1\n")
                .unwrap()
                .to_string(),
            "0.158.0-alpha.2.1"
        );
        assert_eq!(
            version(&claude, "2.1.226 (Claude Code)")
                .unwrap()
                .to_string(),
            "2.1.226"
        );
        assert!(version(&codex, "other 9.0.0").is_none());
        assert!(version(&claude, "").is_none());
    }
}
