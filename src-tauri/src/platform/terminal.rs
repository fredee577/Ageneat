use crate::{errors::AppError, runtime::session::TerminalCommand};

// 终端实现只解释启动方式，不包含 Agent 规则。 / Terminal launchers contain no Agent-specific rules.
pub trait TerminalLauncher {
    fn launch(&self, command: &TerminalCommand) -> Result<(), AppError>;
}
struct SystemTerminal;

pub fn launch(terminal_id: &str, command: &TerminalCommand) -> Result<(), AppError> {
    let launcher: &dyn TerminalLauncher = match terminal_id {
        "system" => &SystemTerminal,
        _ => return Err(AppError::unsupported()),
    };
    launcher.launch(command)
}

#[cfg(any(target_os = "macos", test))]
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

impl TerminalLauncher for SystemTerminal {
    fn launch(&self, command: &TerminalCommand) -> Result<(), AppError> {
        #[cfg(target_os = "macos")]
        {
            let line = format!(
                "cd -- {} && {} {}",
                shell_quote(&command.cwd),
                shell_quote(&command.executable),
                command
                    .args
                    .iter()
                    .map(|arg| shell_quote(arg))
                    .collect::<Vec<_>>()
                    .join(" ")
            );
            // 参数经 argv 传给 AppleScript，不将路径拼入脚本文本。 / Pass command text via argv, never interpolate paths into AppleScript source.
            let output = std::process::Command::new("/usr/bin/osascript").args(["-e", "on run argv\ntell application \"Terminal\"\nactivate\ndo script (item 1 of argv)\nend tell\nend run", "--", &line]).output().map_err(|_| AppError::operation_failed())?;
            if !output.status.success() {
                return Err(AppError::operation_failed());
            }
            Ok(())
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let quote = |text: &str| format!("'{}'", text.replace('\'', "''"));
            let script = format!(
                "Set-Location -LiteralPath {}; & {} {}",
                quote(&command.cwd),
                quote(&command.executable),
                command
                    .args
                    .iter()
                    .map(|arg| quote(arg))
                    .collect::<Vec<_>>()
                    .join(" ")
            );
            std::process::Command::new("powershell.exe")
                .args(["-NoExit", "-Command", &script])
                .creation_flags(0x00000010)
                .spawn()
                .map_err(|_| AppError::operation_failed())?;
            Ok(())
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = command;
            Err(AppError::unsupported())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quotes_shell_metacharacters_as_literal_arguments() {
        assert_eq!(
            shell_quote("/project/a'b $(touch bad)"),
            "'/project/a'\\''b $(touch bad)'"
        );
        assert!(launch(
            "unregistered",
            &TerminalCommand {
                cwd: "/".into(),
                executable: "claude".into(),
                args: vec![]
            }
        )
        .is_err());
    }
}
