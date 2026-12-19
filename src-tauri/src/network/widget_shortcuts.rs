//! # Widget Shortcuts & Command Execution Management

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

pub async fn get_widget_shortcuts_path() -> Result<std::path::PathBuf, String> {
    let base_dir = crate::portable::get_app_base_dir();
    let path = base_dir.join("config");
    tokio::fs::create_dir_all(&path)
        .await
        .map_err(|e| e.to_string())?;
    Ok(path.join("widget_shortcuts.json"))
}

pub fn get_default_shortcuts() -> serde_json::Value {
    serde_json::json!([
        {"name": "Task Manager", "cmd": "taskmgr.exe", "enabled": true},
        {"name": "Dienste", "cmd": "services.msc", "enabled": true},
        {"name": "Computerverwaltung", "cmd": "compmgmt.msc", "enabled": true},
        {"name": "Ereignisanzeige", "cmd": "eventvwr.msc", "enabled": true},
        {"name": "Geräte & Drucker", "cmd": "explorer.exe shell:::{A8A91A66-3A7D-4424-8D24-04E180695C7A}", "enabled": true},
        {"name": "Netzwerkadapter", "cmd": "ncpa.cpl", "enabled": true},
        {"name": "Datenträgerbereinigung", "cmd": "cleanmgr.exe", "enabled": true},
        {"name": "Links", "cmd": "navigate:links", "enabled": true},
        {"name": "Terminal", "cmd": "wt", "fallback_cmd": "powershell", "enabled": true}
    ])
}

pub async fn load_widget_shortcuts() -> Result<serde_json::Value, String> {
    let path = get_widget_shortcuts_path().await?;
    let mut val = if path.exists() {
        let content = tokio::fs::read_to_string(&path)
            .await
            .map_err(|e| format!("Konnte Shortcuts nicht lesen: {}", e))?;
        serde_json::from_str(&content).unwrap_or_else(|_| get_default_shortcuts())
    } else {
        get_default_shortcuts()
    };

    if let Some(arr) = val.as_array_mut() {
        let mut modified = false;
        for item in arr {
            if let Some(cmd) = item.get_mut("cmd") {
                if cmd.as_str() == Some("control printers") {
                    *cmd = serde_json::json!(
                        "explorer.exe shell:::{A8A91A66-3A7D-4424-8D24-04E180695C7A}"
                    );
                    modified = true;
                }
            }
        }
        if modified {
            let _ = save_widget_shortcuts(val.clone()).await;
        }
    }

    Ok(val)
}

pub async fn save_widget_shortcuts(data: serde_json::Value) -> Result<(), String> {
    let path = get_widget_shortcuts_path().await?;
    let content = serde_json::to_string_pretty(&data)
        .map_err(|e| format!("Fehler beim Serialisieren der Shortcuts: {}", e))?;
    tokio::fs::write(&path, content)
        .await
        .map_err(|e| format!("Fehler beim Schreiben der Shortcuts: {}", e))?;
    Ok(())
}

pub async fn run_shortcut(cmd: String, fallback_cmd: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;

        let spawn_res = Command::new("cmd.exe")
            .raw_arg(format!("/c start \"\" {}", cmd))
            .creation_flags(0x08000000)
            .spawn();

        match spawn_res {
            Ok(_) => Ok(()),
            Err(e) => {
                if let Some(fallback) = fallback_cmd {
                    Command::new("cmd.exe")
                        .raw_arg(format!("/c start \"\" {}", fallback))
                        .creation_flags(0x08000000)
                        .spawn()
                        .map(|_| ())
                        .map_err(|err| format!("Verbindung fehlgeschlagen: {} | {}", e, err))
                } else {
                    Err(e.to_string())
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (cmd, fallback_cmd);
        Err("Only supported on Windows".to_string())
    }
}
