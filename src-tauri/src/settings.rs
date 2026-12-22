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

/// Command-line switch of the autostart entry: the window starts minimized.
pub const MINIMIZED_ARG: &str = "--minimized";

pub fn build_autostart_command(exe_path: &std::path::Path) -> String {
    format!("\"{}\" {}", exe_path.to_string_lossy(), MINIMIZED_ARG)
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

fn settings_file() -> std::path::PathBuf {
    crate::portable::get_app_base_dir().join("settings.json")
}

/// Settings stored in `text`, or an empty object if it is damaged: the
/// frontend fills every missing key with its default.
fn parse_settings(text: &str) -> serde_json::Value {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}))
}

/// The saved settings as a JSON object. The frontend reads single keys from
/// it, so it must not arrive as JSON text.
#[command]
pub fn load_app_settings() -> Result<serde_json::Value, String> {
    let file = settings_file();
    if !file.exists() {
        return Ok(serde_json::json!({}));
    }
    std::fs::read_to_string(&file)
        .map(|text| parse_settings(&text))
        .map_err(|e| format!("Fehler beim Lesen der Einstellungen: {}", e))
}

#[command]
pub fn save_app_settings(settings: serde_json::Value) -> Result<(), String> {
    let file = settings_file();
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("Konnte Konfigurationsverzeichnis nicht erstellen: {}", e))?;
    }
    let text = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Fehler beim Speichern der Einstellungen: {}", e))?;
    std::fs::write(&file, text)
        .map_err(|e| format!("Fehler beim Speichern der Einstellungen: {}", e))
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
    fn settings_are_read_as_an_object() {
        assert_eq!(parse_settings(r#"{"UI_SCALE":"125"}"#)["UI_SCALE"], "125");
        for damaged in ["", "{", "[]", "\"text\""] {
            assert_eq!(parse_settings(damaged), serde_json::json!({}), "{damaged}");
        }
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
