//! # Power Schemes & Power Management Control

use super::cache::TimedCache;
use super::powershell::run_powershell;
use super::types::PowerSettingsResponse;
use std::process::Command;
use std::time::Duration;

static POWER_SETTINGS_CACHE: TimedCache<PowerSettingsResponse> =
    TimedCache::new(Duration::from_secs(60));

pub async fn get_power_settings(force: Option<bool>) -> Result<PowerSettingsResponse, String> {
    POWER_SETTINGS_CACHE
        .get_or_refresh(force.unwrap_or(false), || async {
            let script = include_str!("../scripts/get_power_settings.ps1");
            let json_str = run_powershell(script).await?;
            serde_json::from_str::<PowerSettingsResponse>(&json_str).map_err(|e| {
                format!(
                    "Failed to parse PowerSettings JSON: {}, Raw: {}",
                    e, json_str
                )
            })
        })
        .await
}

pub async fn set_power_plan(guid: String) -> Result<(), String> {
    run_powershell(&format!("powercfg /setactive {}", guid)).await?;
    Ok(())
}

pub async fn set_fast_start(enabled: bool) -> Result<(), String> {
    let val = if enabled { 1 } else { 0 };
    let script = format!(
        "Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value {}",
        val
    );
    run_powershell(&script).await?;
    Ok(())
}

pub async fn set_button_action(type_key: String, value_index: i32) -> Result<(), String> {
    let guid_sub = "4f971e89-eebd-4455-a8de-9e59040e7347";
    let guids = if type_key == "button" {
        vec![
            "7648efa3-dd9c-4e3e-b566-50f929386280",
            "96996bc0-ad50-47ec-923b-6f41874dd9eb",
            "a7066653-8d6c-40a8-910e-a1f54b84c7e5",
        ]
    } else if type_key == "lid" {
        vec![
            "5ca83427-8d6c-40a8-910e-a1f54b84c7e5",
            "5ca799ad-ca96-4819-b9a9-f55156075e6e",
        ]
    } else {
        return Err("Invalid setting key".to_string());
    };

    let query_out = run_powershell("powercfg /query SCHEME_CURRENT SUB_BUTTONS")
        .await?
        .to_lowercase();
    let mut success = false;

    for g in guids {
        if query_out.contains(g) {
            let ac_script = format!(
                "powercfg /SETACVALUEINDEX SCHEME_CURRENT {} {} {}",
                guid_sub, g, value_index
            );
            let dc_script = format!(
                "powercfg /SETDCVALUEINDEX SCHEME_CURRENT {} {} {}",
                guid_sub, g, value_index
            );
            let _ = run_powershell(&ac_script).await;
            let _ = run_powershell(&dc_script).await;
            success = true;
        }
    }

    if success {
        let _ = run_powershell("powercfg /setactive SCHEME_CURRENT").await;
        Ok(())
    } else {
        Err("No matching hardware configuration found".to_string())
    }
}

pub fn open_power_control_panel() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        Command::new("control.exe")
            .arg("powercfg.cpl")
            .creation_flags(0x00000010) // CREATE_NEW_CONSOLE – sichtbares Fenster gewünscht
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
