use serde::{Deserialize, Serialize};
use tauri::command;

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct WmiAvRaw {
    display_name: Option<String>,
    instance_guid: Option<String>,
    product_state: Option<u32>,
}

#[derive(Serialize)]
pub struct WmiAvProduct {
    pub name: String,
    pub guid: String,
    pub status: String,
}

#[command]
pub async fn list_wmi_avs() -> Result<Vec<WmiAvProduct>, String> {
    let script = r#"
    Get-CimInstance -Namespace "root/SecurityCenter2" -ClassName AntiVirusProduct -ErrorAction SilentlyContinue 2>$null | 
    Select-Object displayName, instanceGuid, productState | 
    ConvertTo-Json -Compress
    "#;

    let output = crate::system_info::run_powershell(script).await?;
    Ok(parse_wmi_av_json(&output))
}

pub fn parse_wmi_av_json(output: &str) -> Vec<WmiAvProduct> {
    if output.trim().is_empty() {
        return Vec::new();
    }

    let raw_entries: Vec<WmiAvRaw> = if output.starts_with('[') {
        serde_json::from_str(output).unwrap_or_default()
    } else {
        match serde_json::from_str::<WmiAvRaw>(output) {
            Ok(single) => vec![single],
            Err(_) => Vec::new(),
        }
    };

    let mut list = Vec::new();
    for entry in raw_entries {
        let name = entry
            .display_name
            .unwrap_or_else(|| "Unbekannter Scanner".to_string());
        let guid = entry.instance_guid.unwrap_or_default();
        let state = entry.product_state.unwrap_or(0);
        let active = if (state & 0x1000) != 0 {
            "Aktiv".to_string()
        } else {
            "Inaktiv".to_string()
        };

        list.push(WmiAvProduct {
            name,
            guid,
            status: active,
        });
    }

    list
}

#[command]
pub async fn remove_wmi_av(guid: String) -> Result<bool, String> {
    // Any program can register an "antivirus" in SecurityCenter2, so the GUID
    // is untrusted and ends up in an elevated script: only {hex-and-dashes}.
    let well_formed = guid.len() == 38
        && guid.starts_with('{')
        && guid.ends_with('}')
        && guid[1..37]
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == '-');
    if !well_formed {
        return Err(format!("Ungültige GUID: {}", guid));
    }

    let script = format!(
        r#"$av = Get-CimInstance -Namespace "root/SecurityCenter2" -ClassName AntiVirusProduct -Filter "instanceGuid='{}'"; if ($av) {{ $av | Remove-CimInstance; "SUCCESS" }} else {{ "NOT_FOUND" }}"#,
        guid
    );

    let res = crate::system_info::run_powershell(&script).await?;
    Ok(res.to_uppercase().contains("SUCCESS"))
}
