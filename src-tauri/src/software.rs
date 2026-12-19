use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tauri::command;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SoftwareInfo {
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub size: String,
    pub size_raw: u64,
    pub uninstall_string: String,
}

const EXCLUDE_SUBSTRINGS: &[&str] = &["Update", "Redistributable", "Microsoft Visual C++"];

fn format_bytes(bytes: u64) -> String {
    if bytes == 0 {
        return "0 B".to_string();
    }
    let units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
    let mut size = bytes as f64;
    for unit in &units {
        if size < 1024.0 {
            return format!("{:.1} {}", size, unit);
        }
        size /= 1024.0;
    }
    format!("{:.1} ZB", size)
}

#[command]
pub fn get_installed_software() -> Result<Vec<SoftwareInfo>, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let mut software_list = Vec::new();
        let mut seen_names = HashSet::new();

        let reg_paths = [
            (
                HKEY_LOCAL_MACHINE,
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            ),
            (
                HKEY_LOCAL_MACHINE,
                r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
            ),
            (
                HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
            ),
        ];

        for &(hkey, path) in &reg_paths {
            let Ok(root_key) = RegKey::predef(hkey).open_subkey(path) else {
                continue;
            };

            for subkey_name in root_key.enum_keys().filter_map(|r| r.ok()) {
                if let Some(info) =
                    read_uninstall_registry_key(&root_key, &subkey_name, &mut seen_names)
                {
                    software_list.push(info);
                }
            }
        }

        software_list.sort_by_key(|a| a.name.to_lowercase());
        Ok(software_list)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let software_list = vec![SoftwareInfo {
            name: "Mock Application".to_string(),
            version: "1.0.0".to_string(),
            publisher: "Contoso".to_string(),
            size: "45.2 MB".to_string(),
            size_raw: 45_200_000,
            uninstall_string: "mock_uninstall_cmd".to_string(),
        }];
        Ok(software_list)
    }
}

#[cfg(target_os = "windows")]
fn read_uninstall_registry_key(
    root_key: &winreg::RegKey,
    subkey_name: &str,
    seen_names: &mut HashSet<String>,
) -> Option<SoftwareInfo> {
    let subkey = root_key.open_subkey(subkey_name).ok()?;
    let name: String = subkey.get_value("DisplayName").ok()?;

    if seen_names.contains(&name) || should_exclude_software_name(&name) {
        return None;
    }

    let version = subkey
        .get_value("DisplayVersion")
        .unwrap_or_else(|_| "N/A".to_string());
    let publisher = subkey
        .get_value("Publisher")
        .unwrap_or_else(|_| "N/A".to_string());
    let uninstall_string = subkey.get_value("UninstallString").unwrap_or_default();

    let mut size_raw = 0u64;
    let mut size_str = "N/A".to_string();
    if let Ok(size_kb) = subkey.get_value::<u32, _>("EstimatedSize") {
        size_raw = (size_kb as u64) * 1024;
        size_str = format_bytes(size_raw);
    }

    seen_names.insert(name.clone());
    Some(SoftwareInfo {
        name,
        version,
        publisher,
        size: size_str,
        size_raw,
        uninstall_string,
    })
}

pub fn should_exclude_software_name(name: &str) -> bool {
    let name_trimmed = name.trim();
    if name_trimmed.is_empty() {
        return true;
    }
    EXCLUDE_SUBSTRINGS
        .iter()
        .any(|&ex| name_trimmed.contains(ex))
}

#[command]
pub fn uninstall_software(uninstall_string: String) -> Result<bool, String> {
    if uninstall_string.trim().is_empty() {
        return Err("Uninstall string is empty".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", "start", "", &uninstall_string]);
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

        match cmd.spawn() {
            Ok(_) => Ok(true),
            Err(e) => Err(format!(
                "Fehler beim Starten des Deinstallationsprogramms: {}",
                e
            )),
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        println!("Uninstall command triggered: {}", uninstall_string);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_format_bytes() {
        assert_eq!(format_bytes(0), "0 B");
        assert_eq!(format_bytes(500), "500.0 B");
        assert_eq!(format_bytes(1024), "1.0 KB");
        assert_eq!(format_bytes(1048576), "1.0 MB");
        assert_eq!(format_bytes(1073741824), "1.0 GB");
    }

    #[test]
    fn test_should_exclude_software_name() {
        assert!(should_exclude_software_name(""));
        assert!(should_exclude_software_name("  "));
        assert!(should_exclude_software_name(
            "Microsoft Visual C++ 2015-2022 Redistributable"
        ));
        assert!(should_exclude_software_name("Windows UpdateKB123456"));
        assert!(!should_exclude_software_name("Google Chrome"));
        assert!(!should_exclude_software_name("7-Zip 23.01"));
    }
}
