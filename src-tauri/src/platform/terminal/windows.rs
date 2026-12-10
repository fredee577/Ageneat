use std::{collections::HashMap, os::windows::process::CommandExt, path::Path, process::Command};
use crate::{errors::AppError, runtime::session::TerminalCommand};

pub(super) fn profile_environment() -> Result<HashMap<String, String>, AppError> {
    // 保留 profile 环境，但不让 PowerShell 重新序列化 CLI 参数。 / Keep profile variables without letting PowerShell reserialize CLI arguments.
    let script = "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding; $e = @{}; Get-ChildItem Env: | ForEach-Object { $e[$_.Name] = $_.Value }; Write-Output ('AGENEAT_ENV:' + (ConvertTo-Json -InputObject $e -Compress))";
    // Profile 冷启动比普通探测慢，独立限时且不扩大扫描等待。 / Allow cold profile startup without extending discovery timeouts.
    let output = crate::platform::discovery::bounded_output(Path::new("powershell.exe"), &["-NonInteractive", "-Command", script], std::time::Duration::from_secs(45), 1024 * 1024)
        .map_err(|reason| AppError::operation_failed().with_diagnostic(|| format!("PowerShell environment probe: {reason}")))?;
    let json = output.lines().rev().find_map(|line| line.strip_prefix("AGENEAT_ENV:"))
        .ok_or_else(|| AppError::operation_failed().with_diagnostic(|| "PowerShell environment marker missing".into()))?;
    serde_json::from_str(json).map_err(|_| AppError::operation_failed().with_diagnostic(|| "PowerShell environment JSON invalid".into()))
}

pub(super) fn command(request: &TerminalCommand, environment: &HashMap<String, String>) -> Result<Command, AppError> {
    let executable = crate::platform::resolve_process_command(&request.executable, environment)
        .map_err(|_| AppError::operation_failed())?;
    // Rust 分别处理原生程序和批处理参数；禁止手工拼接 cmd /c。 / Rust handles native and batch argument encoding; never concatenate cmd /c text.
    let mut command = Command::new(executable);
    command.args(&request.args)
        .current_dir(&request.cwd)
        .env_clear().envs(environment)
        .creation_flags(0x00000010);
    Ok(command)
}

#[cfg(test)]
mod tests;
