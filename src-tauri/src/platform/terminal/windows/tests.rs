use super::*;
use std::{fs, path::PathBuf};

struct Fixture(PathBuf);
impl Drop for Fixture {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}
fn hex(value: &str) -> String { value.as_bytes().iter().map(|byte| format!("{byte:02x}")).collect() }

#[test]
fn native_and_batch_launch_preserve_arguments_cwd_and_environment() {
    let root = std::env::temp_dir().join(format!("ageneat CLI 中文 O'Brien {}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let fixture = Fixture(root);
    let source = fixture.0.join("probe.rs");
    fs::write(&source, include_str!("../fixtures/argument_probe.rs")).unwrap();
    let output = Command::new("rustc").arg("--edition=2021").arg(&source).arg("-o").arg(fixture.0.join("probe.exe"))
        .creation_flags(0x08000000).output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    for extension in ["cmd", "bat"] {
        fs::write(fixture.0.join(format!("probe.{extension}")), b"@echo off\r\n@\"%~dp0probe.exe\" %*\r\n").unwrap();
    }
    let mut environment: HashMap<String, String> = std::env::vars().collect();
    environment.retain(|key, _| !key.eq_ignore_ascii_case("PATH") && !key.eq_ignore_ascii_case("PATHEXT"));
    environment.insert("PATH".into(), fixture.0.to_string_lossy().into_owned());
    environment.insert("PATHEXT".into(), ".CMD;.EXE;.BAT".into());
    environment.insert("AGENEAT_PROBE_ENV".into(), "profile 中文 value".into());
    let args = ["--resume", "abc-123", "中文 空格", "O'Brien", "", "a\"b", "a&b", "x|y", "x>y", "x<y", "%PATH%", "!PATH!", "a^b", "$(literal)", "tail\\", "space tail\\", "\"&echo injected>unexpected.txt&\""];
    for executable in ["probe.exe", "probe.cmd", "probe.bat", "probe"] {
        let report = fixture.0.join(format!("report-{executable}.txt"));
        let request = TerminalCommand { cwd: fixture.0.to_string_lossy().into_owned(), executable: executable.into(), args: std::iter::once(report.to_string_lossy().into_owned()).chain(args.iter().map(|arg| arg.to_string())).collect() };
        let mut process = command(&request, &environment).unwrap();
        // 自动测试不弹终端；生产构造器保留新终端标志。 / Suppress test windows; production keeps its new-console flag.
        let output = process.creation_flags(0x08000000).output().unwrap();
        assert!(output.status.success(), "{executable}: {}", String::from_utf8_lossy(&output.stderr));
        let expected = std::iter::once(hex(&request.cwd)).chain(std::iter::once(hex("profile 中文 value"))).chain(args.iter().map(|arg| hex(arg))).collect::<Vec<_>>().join("\n");
        assert_eq!(fs::read_to_string(report).unwrap(), expected, "{executable}");
        assert!(!fixture.0.join("unexpected.txt").exists());
    }
}

#[test]
fn profile_environment_is_read_without_cli_interpolation() {
    let environment = profile_environment().unwrap();
    assert!(environment.keys().any(|name| name.eq_ignore_ascii_case("PATH")));
    assert!(environment.keys().any(|name| name.eq_ignore_ascii_case("SystemRoot")));
}

#[test]
fn missing_executable_is_reported_before_opening_a_terminal() {
    let request = TerminalCommand { cwd: std::env::temp_dir().to_string_lossy().into_owned(), executable: "ageneat-missing-executable".into(), args: vec![] };
    assert!(command(&request, &HashMap::from([("PATH".into(), String::new())])).is_err());
}
