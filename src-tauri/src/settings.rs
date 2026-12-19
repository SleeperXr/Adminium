use tauri::command;

#[command]
pub fn get_autostart_status() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run_key =
            hkcu.open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Run", KEY_READ);

        match run_key {
            Ok(key) => {
                let val: Result<String, _> = key.get_value("Adminium");
                Ok(val.is_ok())
            }
            Err(_) => Ok(false),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

#[command]
pub fn set_autostart_status(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let key = hkcu
            .open_subkey_with_flags(
                r"Software\Microsoft\Windows\CurrentVersion\Run",
                KEY_SET_VALUE,
            )
            .map_err(|e| format!("Schlüssel konnte nicht geöffnet werden: {}", e))?;

        if !enabled {
            let _ = key.delete_value("Adminium");
            return Ok(());
        }

        let exe_path = std::env::current_exe().map_err(|_| {
            "Pfad der ausführbaren Datei konnte nicht ermittelt werden.".to_string()
        })?;
        let cmd = build_autostart_command(&exe_path);
        key.set_value("Adminium", &cmd)
            .map_err(|e| format!("Fehler beim Schreiben der Registrierung: {}", e))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Wird nur auf Windows unterstützt.".to_string())
    }
}

pub fn build_autostart_command(exe_path: &std::path::Path) -> String {
    format!("\"{}\" --minimized", exe_path.to_string_lossy())
}

/// Points the autostart entry at `new` if it currently starts `old`. Used
/// when the EXE renames itself after an update, so autostart keeps working.
pub fn retarget_autostart(old: &std::path::Path, new: &std::path::Path) {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
        use winreg::RegKey;

        let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_READ | KEY_SET_VALUE,
        ) else {
            return;
        };
        let Ok(current) = key.get_value::<String, _>("Adminium") else {
            return;
        };
        if let Some(command) = retargeted_autostart_command(&current, old, new) {
            let _ = key.set_value("Adminium", &command);
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (old, new);
    }
}

/// The autostart command for `new`, if `current` is the one written for `old`.
fn retargeted_autostart_command(
    current: &str,
    old: &std::path::Path,
    new: &std::path::Path,
) -> Option<String> {
    current
        .eq_ignore_ascii_case(&build_autostart_command(old))
        .then(|| build_autostart_command(new))
}

pub fn get_default_settings_json() -> &'static str {
    r#"{
        "UI_REFRESH_RATE": 3000,
        "HEAVY_INFO_REFRESH_RATE": 60,
        "SCROLL_SPEED": 4,
        "UI_SCALE": 100,
        "widget_hub_enabled": true
    }"#
}

#[command]
pub fn load_app_settings() -> Result<String, String> {
    let base_dir = crate::portable::get_app_base_dir();
    let settings_file = base_dir.join("settings.json");

    if settings_file.exists() {
        std::fs::read_to_string(&settings_file)
            .map_err(|e| format!("Fehler beim Lesen der Einstellungen: {}", e))
    } else {
        Ok(get_default_settings_json().to_string())
    }
}

#[command]
pub fn save_app_settings(settings: String) -> Result<(), String> {
    let base_dir = crate::portable::get_app_base_dir();

    // Ensure base directory exists
    if let Err(e) = std::fs::create_dir_all(&base_dir) {
        return Err(format!(
            "Konnte Konfigurationsverzeichnis nicht erstellen: {}",
            e
        ));
    }

    let settings_file = base_dir.join("settings.json");
    std::fs::write(&settings_file, settings)
        .map_err(|e| format!("Fehler beim Speichern der Einstellungen: {}", e))?;

    Ok(())
}

#[command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[command]
pub fn get_app_changelog() -> String {
    include_str!("../../CHANGELOG.md").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn test_build_autostart_command() {
        let exe = Path::new("C:\\Program Files\\Adminium\\app.exe");
        assert_eq!(
            build_autostart_command(exe),
            "\"C:\\Program Files\\Adminium\\app.exe\" --minimized"
        );
    }

    #[test]
    fn test_autostart_follows_the_renamed_exe() {
        let old = Path::new(r"C:\Tools\Adminium_v0.8.7.exe");
        let new = Path::new(r"C:\Tools\Adminium.exe");
        assert_eq!(
            retargeted_autostart_command(r#""c:\tools\adminium_v0.8.7.exe" --minimized"#, old, new),
            Some(r#""C:\Tools\Adminium.exe" --minimized"#.to_string())
        );
        // An entry for another copy of the tool is left alone.
        assert_eq!(
            retargeted_autostart_command(r#""D:\Other\Adminium_v0.8.7.exe" --minimized"#, old, new),
            None
        );
    }

    #[test]
    fn test_get_default_settings_json_valid_json() {
        let default_json = get_default_settings_json();
        let parsed: serde_json::Value = serde_json::from_str(default_json).unwrap();
        assert_eq!(parsed["UI_REFRESH_RATE"], 3000);
        assert_eq!(parsed["widget_hub_enabled"], true);
    }

    #[test]
    fn test_get_app_version_not_empty() {
        assert!(!get_app_version().is_empty());
    }

    #[test]
    fn test_get_app_changelog_not_empty() {
        assert!(!get_app_changelog().is_empty());
    }
}
