//! # System Hardware Telemetry & Environment Probes

use super::cache::TimedCache;
use super::powershell::{run_powershell, sanitize_drive_letter};
use super::types::SystemInfoResponse;
use std::time::Duration;

static SYSTEM_INFO_CACHE: TimedCache<SystemInfoResponse> = TimedCache::new(Duration::from_secs(60));

pub async fn get_system_info(force: Option<bool>) -> Result<SystemInfoResponse, String> {
    SYSTEM_INFO_CACHE
        .get_or_refresh(force.unwrap_or(false), || async {
            let script = include_str!("../scripts/get_system_info.ps1");
            let json_str = run_powershell(script).await?;
            serde_json::from_str::<SystemInfoResponse>(&json_str)
                .map_err(|e| format!("Failed to parse SystemInfo JSON: {}, Raw: {}", e, json_str))
        })
        .await
}

pub async fn get_smart_details(
    drive: String,
) -> Result<std::collections::HashMap<String, String>, String> {
    let raw_letter = sanitize_drive_letter(&drive);
    if raw_letter.is_empty() {
        return Err("Ungültiges Laufwerk".to_string());
    }
    let script = format!(
        r#"
        $ErrorActionPreference = 'SilentlyContinue'
        $disk = Get-Partition -DriveLetter '{}' | Get-Disk
        if (-not $disk) {{ return "" }}

        $smart = $disk | Get-StorageReliabilityCounter
        $phys = Get-PhysicalDisk | Where-Object DeviceId -eq $disk.Number
        
        $temp = if ($smart.Temperature) {{ $smart.Temperature }} else {{ $phys.Temperature }}
        $readErr = if ($smart.ReadErrorsTotal) {{ $smart.ReadErrorsTotal }} else {{ 0 }}
        $writeErr = if ($smart.WriteErrorsTotal) {{ $smart.WriteErrorsTotal }} else {{ 0 }}
        $wear = if ($smart.Wear -ne $null) {{ $smart.Wear }} else {{ $null }}
        
        $res = @{{
            Modell = $disk.Model
            Temperatur = if ($null -ne $temp) {{ "$temp°C" }} else {{ "---" }}
            "Lesefehler (Total)" = [string]$readErr
            "Schreibfehler (Total)" = [string]$writeErr
            "Wear Level (Verschleiß)" = if ($null -ne $wear) {{ "$wear%" }} else {{ "---" }}
        }}
        $res | ConvertTo-Json
    "#,
        raw_letter
    );

    let json_str = run_powershell(&script).await?;
    if json_str.is_empty() || json_str == "null" {
        return Err("No SMART details found".to_string());
    }
    let res: std::collections::HashMap<String, String> = serde_json::from_str(&json_str)
        .map_err(|e| format!("Failed to parse SMART JSON: {}, Raw: {}", e, json_str))?;
    Ok(res)
}

pub async fn get_public_ip() -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .map_err(|e| e.to_string())?;

    for url in [
        "https://api.ipify.org",
        "https://ifconfig.me/ip",
        "https://checkip.amazonaws.com",
    ] {
        if let Ok(resp) = client.get(url).send().await {
            if let Ok(text) = resp.text().await {
                let trimmed = text.trim();
                if !trimmed.is_empty() && trimmed.len() <= 45 {
                    return Ok(trimmed.to_string());
                }
            }
        }
    }
    Ok("N/A".to_string())
}

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
extern "system" {
    fn IsUserAnAdmin() -> i32;
}

/// Returns true if the current process is running with elevated administrator privileges.
///
/// # Safety
/// Calls Win32 Shell32 `IsUserAnAdmin` which takes no arguments and safely returns an integer status.
pub fn is_admin() -> bool {
    #[cfg(target_os = "windows")]
    {
        // SAFETY: IsUserAnAdmin is a zero-arg Win32 query function with no side-effects.
        unsafe { IsUserAnAdmin() != 0 }
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Restarts the application requesting UAC elevation ("runas").
///
/// # Safety
/// Calls Win32 `ShellExecuteW` passing valid null-terminated UTF-16 pointer strings for `operation` and `file`.
pub fn restart_as_admin() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: isize,
                lpoperation: *const u16,
                lpfile: *const u16,
                lpparameters: *const u16,
                lpdirectory: *const u16,
                nshowcmd: i32,
            ) -> isize;
        }

        let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;

        // In debug mode (tauri dev), exiting the current process causes tauri dev to kill the Vite server.
        // Re-launch tauri dev as Administrator in a new cmd console.
        if cfg!(debug_assertions) {
            if let Some(target_dir) = current_exe
                .parent()
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
            {
                let project_root = target_dir.parent().unwrap_or(target_dir);
                let params = format!(
                    "/c cd /d \"{}\" && npm run tauri dev",
                    project_root.display()
                );

                let file_wide: Vec<u16> = OsStr::new("cmd.exe")
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();
                let params_wide: Vec<u16> = OsStr::new(&params)
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();
                let operation_wide: Vec<u16> = OsStr::new("runas")
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();

                let result = unsafe {
                    ShellExecuteW(
                        0,
                        operation_wide.as_ptr(),
                        file_wide.as_ptr(),
                        params_wide.as_ptr(),
                        std::ptr::null(),
                        1,
                    )
                };

                if result > 32 {
                    std::process::exit(0);
                }
            }
        }

        // Release mode (production binary): Relaunch current exe directly with "runas"
        let file: Vec<u16> = current_exe
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let operation: Vec<u16> = OsStr::new("runas")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        // SAFETY: Both operation and file vectors are non-null UTF-16 wide strings terminated with 0.
        let result = unsafe {
            ShellExecuteW(
                0,
                operation.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1, // SW_SHOWNORMAL
            )
        };

        if result > 32 {
            std::process::exit(0);
        } else {
            Err(format!(
                "Failed to restart as admin. Error code: {}",
                result
            ))
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Elevation only supported on Windows".to_string())
    }
}

pub fn open_terminal() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if std::process::Command::new("wt.exe").spawn().is_ok() {
            return Ok(());
        }
        if std::process::Command::new("powershell.exe").spawn().is_ok() {
            return Ok(());
        }
        if std::process::Command::new("cmd.exe").spawn().is_ok() {
            return Ok(());
        }
        Err("Failed to start terminal".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Unsupported OS".to_string())
    }
}
