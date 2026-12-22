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

/// Runs a script that ends in a `powercfg` call and reports its failure.
/// `powercfg` signals errors only through its exit code, which PowerShell
/// does not turn into an error on its own.
async fn run_powercfg(script: &str) -> Result<(), String> {
    run_powershell(&format!(
        "$ErrorActionPreference = 'Stop'\n\
         function Invoke-PowerCfg {{\n\
             $out = & powercfg.exe @args 2>&1 | Out-String\n\
             if ($LASTEXITCODE -ne 0) {{ throw \"powercfg: $($out.Trim())\" }}\n\
         }}\n{script}"
    ))
    .await?;
    Ok(())
}

pub async fn set_power_plan(guid: String) -> Result<(), String> {
    if !is_guid(&guid) {
        return Err(format!("Ungültiger Energiesparplan: {}", guid));
    }
    run_powercfg(&format!("Invoke-PowerCfg /setactive {}", guid)).await
}

fn is_guid(value: &str) -> bool {
    let parts: Vec<&str> = value.split('-').collect();
    parts.iter().map(|p| p.len()).eq([8, 4, 4, 4, 12])
        && parts
            .iter()
            .all(|p| p.chars().all(|c| c.is_ascii_hexdigit()))
}

pub async fn set_fast_start(enabled: bool) -> Result<(), String> {
    let val = if enabled { 1 } else { 0 };
    let script = format!(
        "Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value {} -ErrorAction Stop",
        val
    );
    run_powershell(&script).await?;
    Ok(())
}

/// Power setting subgroup "Power buttons and lid" and the settings in it
/// (Microsoft Learn, "Power button and lid settings"). The sleep button and
/// the start menu button have GUIDs of their own and are not touched.
const SUBGROUP_BUTTONS: &str = "4f971e89-eebd-4455-a8de-9e59040e7347";
const POWER_BUTTON_ACTION: &str = "7648efa3-dd9c-4e3e-b566-50f929386280";
const LID_CLOSE_ACTION: &str = "5ca83367-6e45-459f-a27b-476b1d01c936";

/// Sets what the power button or closing the lid does on mains power.
/// 0 = nothing, 1 = sleep, 2 = hibernate, 3 = shut down.
pub async fn set_button_action(type_key: String, value_index: i32) -> Result<(), String> {
    let setting = match type_key.as_str() {
        "button" => POWER_BUTTON_ACTION,
        "lid" => LID_CLOSE_ACTION,
        _ => return Err("Invalid setting key".to_string()),
    };
    if !(0..=3).contains(&value_index) {
        return Err(format!("Ungültige Aktion: {}", value_index));
    }
    run_powercfg(&format!(
        "Invoke-PowerCfg /setacvalueindex SCHEME_CURRENT {SUBGROUP_BUTTONS} {setting} {value_index}\n\
         Invoke-PowerCfg /setactive SCHEME_CURRENT"
    ))
    .await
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_guids_reach_powercfg() {
        assert!(is_guid("381b4222-f694-41f0-9685-ff5bb260df2e"));
        assert!(!is_guid("SCHEME_MIN; calc"));
        assert!(!is_guid("381b4222-f694-41f0-9685-ff5bb260df2e; calc"));
    }

    #[test]
    fn reading_and_writing_use_the_same_settings() {
        let script = include_str!("../scripts/get_power_settings.ps1");
        for guid in [SUBGROUP_BUTTONS, POWER_BUTTON_ACTION, LID_CLOSE_ACTION] {
            assert!(script.contains(guid), "{guid}");
        }
    }
}
