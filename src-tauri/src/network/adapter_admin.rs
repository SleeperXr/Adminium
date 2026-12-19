//! Network adapter management for the Network tab: list adapters, enable,
//! disable, rename, and toggle the "allow the computer to turn off this
//! device" power setting.

use serde::{Deserialize, Serialize};
use tauri::command;

use crate::error::AppError;

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "PascalCase")]
struct NetworkAdapterRaw {
    name: Option<String>,
    interface_description: Option<String>,
    mac_address: Option<String>,
    status: Option<String>,
    link_speed: Option<String>,
    #[serde(rename = "IPAddress")]
    ip_address: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct NetworkAdapter {
    pub name: String,
    pub description: String,
    pub mac: String,
    pub ip: String,
    pub status: String,
    pub speed: String,
}

#[command]
pub async fn get_network_adapters() -> Result<Vec<NetworkAdapter>, String> {
    let script = r#"
    $adapters = Get-NetAdapter -ErrorAction SilentlyContinue;
    if ($adapters) {
        $result = foreach ($a in $adapters) {
            $ip = (Get-NetIPAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress -join ', ';
            [PSCustomObject]@{
                Name = $a.Name;
                InterfaceDescription = $a.InterfaceDescription;
                MacAddress = $a.MacAddress;
                Status = $a.Status;
                LinkSpeed = $a.LinkSpeed;
                IPAddress = $ip
            }
        };
        $result | ConvertTo-Json -Compress
    } else {
        "[]"
    }
    "#;

    let output = crate::system_info::run_powershell(script).await?;
    Ok(parse_network_adapters_json(&output))
}

pub fn parse_network_adapters_json(output: &str) -> Vec<NetworkAdapter> {
    let trimmed = output.trim();
    if trimmed.is_empty() || trimmed == "[]" {
        return Vec::new();
    }

    let raw_entries: Vec<NetworkAdapterRaw> = if trimmed.starts_with('[') {
        serde_json::from_str(trimmed).unwrap_or_default()
    } else {
        match serde_json::from_str::<NetworkAdapterRaw>(trimmed) {
            Ok(single) => vec![single],
            Err(_) => Vec::new(),
        }
    };

    let mut list = Vec::new();
    for a in raw_entries {
        let name = a.name.unwrap_or_default();
        let description = a.interface_description.unwrap_or_default();
        let mac = a.mac_address.unwrap_or_default();
        let ip = a.ip_address.unwrap_or_default();
        let status = a.status.unwrap_or_default();
        let speed = a.link_speed.unwrap_or_default();

        list.push(NetworkAdapter {
            name,
            description,
            mac,
            ip,
            status,
            speed,
        });
    }

    list
}

fn require_adapter_name<'a>(name: &'a str, label: &str) -> Result<&'a str, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        Err(AppError::InvalidInput(format!(
            "{label} darf nicht leer sein."
        )))
    } else {
        Ok(trimmed)
    }
}

#[command]
pub async fn toggle_network_adapter(name: String, enable: bool) -> Result<(), AppError> {
    let adapter = require_adapter_name(&name, "Adaptername")?;
    let action = if enable {
        "Enable-NetAdapter"
    } else {
        "Disable-NetAdapter"
    };
    let safe_name = crate::system_info::ps_escape(adapter);
    let script = format!("{} -Name '{}' -Confirm:$false", action, safe_name);
    let _ = crate::system_info::run_powershell(&script)
        .await
        .map_err(AppError::command_failed)?;
    Ok(())
}

#[command]
pub async fn rename_network_adapter(old_name: String, new_name: String) -> Result<(), AppError> {
    let old_trimmed = require_adapter_name(&old_name, "Alter Adaptername")?;
    let new_trimmed = require_adapter_name(&new_name, "Neuer Adaptername")?;
    let safe_old = crate::system_info::ps_escape(old_trimmed);
    let safe_new = crate::system_info::ps_escape(new_trimmed);
    let script = format!(
        "Rename-NetAdapter -Name '{}' -NewName '{}'",
        safe_old, safe_new
    );
    let _ = crate::system_info::run_powershell(&script)
        .await
        .map_err(AppError::command_failed)?;
    Ok(())
}

#[command]
pub async fn get_adapter_power_management(name: String) -> Result<bool, AppError> {
    let adapter = require_adapter_name(&name, "Adaptername")?;
    let safe_name = crate::system_info::ps_escape(adapter);
    let script = format!(
        "(Get-NetAdapterPowerManagement -Name '{}').AllowComputerToTurnOffDevice",
        safe_name
    );
    let output = crate::system_info::run_powershell(&script)
        .await
        .map_err(AppError::Command)?;
    let lower = output.to_lowercase();
    Ok(lower.contains("enabled") || lower.contains("true"))
}

#[command]
pub async fn set_adapter_power_management(name: String, allow: bool) -> Result<(), AppError> {
    let adapter = require_adapter_name(&name, "Adaptername")?;
    let val = if allow { "$true" } else { "$false" };
    let safe_name = crate::system_info::ps_escape(adapter);
    let script = format!(
        r#"$adapter = Get-NetAdapter -Name '{}'; $inst = Get-WmiObject MSPower_DeviceEnable -Namespace root\wmi | Where-Object {{ $_.InstanceName -like "$($adapter.PnPDeviceID)*" }}; if ($inst) {{ $inst.Enable = {}; $inst.Put() | Out-Null }} else {{ Write-Error 'Energieverwaltung fuer dieses Geraet nicht unterstuetzt.' }}"#,
        safe_name, val
    );
    let _ = crate::system_info::run_powershell(&script)
        .await
        .map_err(AppError::command_failed)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_network_adapters_json_array() {
        let json = r#"[{"Name":"Ethernet","InterfaceDescription":"Intel GbE","MacAddress":"AA-BB-CC-DD-EE-FF","Status":"Up","LinkSpeed":"1 Gbps","IPAddress":"192.168.1.50"}]"#;
        let adapters = parse_network_adapters_json(json);
        assert_eq!(adapters.len(), 1);
        assert_eq!(adapters[0].name, "Ethernet");
        assert_eq!(adapters[0].ip, "192.168.1.50");
        assert_eq!(adapters[0].status, "Up");
    }

    #[test]
    fn test_parse_network_adapters_json_empty() {
        assert!(parse_network_adapters_json("").is_empty());
        assert!(parse_network_adapters_json("[]").is_empty());
    }

    #[test]
    fn test_require_adapter_name() {
        assert_eq!(
            require_adapter_name("  Ethernet 1  ", "Adapter").unwrap(),
            "Ethernet 1"
        );
        let err = require_adapter_name("   ", "Adaptername").unwrap_err();
        match err {
            AppError::InvalidInput(msg) => assert_eq!(msg, "Adaptername darf nicht leer sein."),
            _ => panic!("Expected InvalidInput error"),
        }
    }
}
