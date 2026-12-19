//! # PowerShell Execution Helper for UEFI & BitLocker

use std::process::{Command, Stdio};

pub fn run_powershell_sync(script: &str) -> Result<String, String> {
    let full_script = format!("{}{}", crate::system_info::PS_PRELUDE, script);
    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &full_script,
    ]);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let output = cmd.output().map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(format!("PowerShell error: {stderr}"))
    }
}

/// Runs a static PowerShell script off the Tokio thread pool.
pub async fn run_powershell(script: &'static str) -> Result<String, String> {
    tokio::task::spawn_blocking(move || run_powershell_sync(script))
        .await
        .map_err(|e| e.to_string())?
}

/// Runs an owned PowerShell script string off the Tokio thread pool.
pub async fn run_powershell_owned(script: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || run_powershell_sync(&script))
        .await
        .map_err(|e| e.to_string())?
}
