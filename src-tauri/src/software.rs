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

/// Splits a registry uninstall command into program and arguments. Many
/// installers store the path unquoted although it contains spaces.
fn split_uninstall_command(command: &str) -> Option<(String, String)> {
    let command = command.trim();
    let (program, arguments) = if let Some(rest) = command.strip_prefix('"') {
        rest.split_once('"')?
    } else {
        // ASCII lower-casing keeps every byte offset valid for `command`.
        let lower = command.to_ascii_lowercase();
        let end = lower
            .match_indices(".exe")
            .map(|(start, ext)| start + ext.len())
            .find(|&end| {
                command[end..]
                    .chars()
                    .next()
                    .map_or(true, char::is_whitespace)
            })
            .or_else(|| command.find(char::is_whitespace))
            .unwrap_or(command.len());
        command.split_at(end)
    };

    let program = program.trim();
    if program.is_empty() {
        return None;
    }
    let mut arguments = arguments.trim().to_string();

    // Some MSI packages register "/I{GUID}", which opens the maintenance dialog
    // instead of removing the product.
    let file_name = program.rsplit(['\\', '/']).next().unwrap_or(program);
    let is_msiexec =
        file_name.eq_ignore_ascii_case("msiexec.exe") || file_name.eq_ignore_ascii_case("msiexec");
    if is_msiexec
        && arguments
            .get(..2)
            .is_some_and(|s| s.eq_ignore_ascii_case("/i"))
    {
        arguments.replace_range(..2, "/X");
    }
    Some((program.to_string(), arguments))
}

fn build_uninstall_script(program: &str, arguments: &str) -> String {
    use crate::system_info::powershell::ps_quote;

    let expand = |value: &str| {
        format!(
            "[Environment]::ExpandEnvironmentVariables({})",
            ps_quote(value)
        )
    };
    let mut script = format!(
        "$ErrorActionPreference = 'Stop'; try {{ Start-Process -FilePath ({})",
        expand(program)
    );
    if !arguments.is_empty() {
        script.push_str(&format!(" -ArgumentList ({})", expand(arguments)));
    }
    script.push_str(" } catch { Write-Output $_.Exception.Message; exit 1 }");
    script
}

/// Starts the uninstaller of an installed program. The command line comes from
/// the registry and not from the caller, so the window can only name a program.
#[command]
pub async fn uninstall_software(name: String) -> Result<(), String> {
    let software = get_installed_software()?
        .into_iter()
        .find(|software| software.name == name)
        .ok_or_else(|| format!("'{}' ist nicht mehr installiert.", name))?;
    let (program, arguments) =
        split_uninstall_command(&software.uninstall_string).ok_or_else(|| {
            format!(
                "'{}' hat kein Deinstallationsprogramm hinterlegt. Bitte über die Windows-Einstellungen entfernen.",
                name
            )
        })?;

    crate::system_info::run_powershell(&build_uninstall_script(&program, &arguments))
        .await
        .map(|_| ())
        .map_err(|e| format!("Fehler beim Starten des Deinstallationsprogramms: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(command: &str) -> (String, String) {
        split_uninstall_command(command).unwrap()
    }

    #[test]
    fn uninstall_command_is_split_into_program_and_arguments() {
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(
            split(r#""C:\Program Files\7-Zip\Uninstall.exe" /S"#),
            pair(r"C:\Program Files\7-Zip\Uninstall.exe", "/S")
        );
        assert_eq!(
            split(r"C:\Program Files\Tool\unins000.exe"),
            pair(r"C:\Program Files\Tool\unins000.exe", "")
        );
        assert_eq!(
            split(r"C:\Program Files (x86)\Tool\setup.EXE -remove -all"),
            pair(r"C:\Program Files (x86)\Tool\setup.EXE", "-remove -all")
        );
        assert_eq!(split_uninstall_command("  "), None);
    }

    #[test]
    fn msi_install_switch_becomes_uninstall() {
        assert_eq!(split("MsiExec.exe /I{ABC}").1, "/X{ABC}");
        assert_eq!(split("MsiExec.exe /X{ABC}").1, "/X{ABC}");
        assert_eq!(split(r"C:\Tool\setup.exe /I{ABC}").1, "/I{ABC}");
    }

    #[test]
    fn uninstall_script_quotes_program_and_arguments() {
        let script = build_uninstall_script(r"C:\O'Neil\u.exe", "/S");
        assert!(script.contains(r"'C:\O''Neil\u.exe'"));
        assert!(script.contains("-ArgumentList"));
        assert!(!build_uninstall_script("u.exe", "").contains("-ArgumentList"));
    }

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
