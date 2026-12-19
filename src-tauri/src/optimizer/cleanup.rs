use serde::Serialize;
use std::path::Path;
use tauri::command;

#[derive(Serialize, Clone)]
pub struct CleanupTarget {
    pub id: String,
    pub name: String,
    pub path: String,
    pub r#type: String,
    pub description: String,
}

#[derive(Serialize)]
pub struct TargetStats {
    pub file_count: u64,
    pub size_mb: f64,
}

#[command]
pub fn get_cleanup_targets() -> Vec<CleanupTarget> {
    let mut targets = Vec::new();

    // 1. Windows system temp
    if let Ok(system_root) = std::env::var("SystemRoot").or_else(|_| std::env::var("WINDIR")) {
        let win_temp = Path::new(&system_root).join("Temp");
        if win_temp.exists() {
            targets.push(CleanupTarget {
                id: "win_temp".to_string(),
                name: "Windows System-Temp".to_string(),
                path: win_temp.to_string_lossy().into_owned(),
                r#type: "system".to_string(),
                description: "Temporäre Systemdateien von Windows".to_string(),
            });
        }
    }

    // 2. Current user temp
    if let Ok(user_temp) = std::env::var("TEMP").or_else(|_| std::env::var("TMP")) {
        let temp_path = Path::new(&user_temp);
        if temp_path.exists() {
            let username =
                std::env::var("USERNAME").unwrap_or_else(|_| "Aktueller Benutzer".to_string());
            targets.push(CleanupTarget {
                id: "current_user".to_string(),
                name: format!("Aktueller Benutzer ({})", username),
                path: temp_path.to_string_lossy().into_owned(),
                r#type: "user".to_string(),
                description: "Deine temporären Anwendungsdaten".to_string(),
            });
        }
    }

    // 3. Other user profiles (admin only)
    if crate::system_info::is_admin() {
        let current_user_lower = std::env::var("USERNAME")
            .map(|u| u.to_lowercase())
            .unwrap_or_default();

        targets.extend(scan_user_profile_temp_dirs(
            Path::new("C:\\Users"),
            &current_user_lower,
        ));
    }

    targets
}

pub fn scan_user_profile_temp_dirs(
    base_users: &Path,
    current_user_lower: &str,
) -> Vec<CleanupTarget> {
    let mut targets = Vec::new();
    let skip_profiles = ["public", "all users", "default", "default user"];

    let Ok(entries) = std::fs::read_dir(base_users) else {
        return targets;
    };

    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }

        let name = entry.file_name().to_string_lossy().into_owned();
        let name_lower = name.to_lowercase();

        if skip_profiles.contains(&name_lower.as_str()) || name_lower == current_user_lower {
            continue;
        }

        let temp_path = entry.path().join("AppData").join("Local").join("Temp");
        if temp_path.exists() {
            targets.push(CleanupTarget {
                id: format!("user_{}", name),
                name: format!("Benutzer: {}", name),
                path: temp_path.to_string_lossy().into_owned(),
                r#type: "profile".to_string(),
                description: format!("Temporäre Daten von {}", name),
            });
        }
    }
    targets
}

#[command]
pub async fn get_target_stats(path: String) -> Result<TargetStats, String> {
    let target_path = Path::new(&path);
    if !target_path.exists() {
        return Ok(TargetStats {
            file_count: 0,
            size_mb: 0.0,
        });
    }

    let mut file_count = 0u64;
    let mut total_size = 0u64;

    fn scan_dir(dir: &Path, files: &mut u64, size: &mut u64) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if metadata.is_file() {
                *files += 1;
                *size += metadata.len();
            } else if metadata.is_dir() {
                scan_dir(&entry.path(), files, size);
            }
        }
    }

    scan_dir(target_path, &mut file_count, &mut total_size);
    let size_mb = (total_size as f64) / (1024.0 * 1024.0);

    Ok(TargetStats {
        file_count,
        size_mb,
    })
}

#[command]
pub async fn clear_icon_cache() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let _ = tokio::process::Command::new("taskkill.exe")
            .args(["/F", "/IM", "explorer.exe"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .await;

        tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;

        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            delete_explorer_cache_files(Path::new(&local_appdata));
        }

        let _ = tokio::process::Command::new("explorer.exe")
            .spawn()
            .map_err(|e| format!("Fehler beim Neustart des Explorers: {}", e))?;

        Ok("Icon Cache geleert. Explorer wird neu gestartet...".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Wird nur auf Windows unterstützt.".to_string())
    }
}

fn delete_explorer_cache_files(base_path: &Path) {
    let icon_cache_db = base_path.join("IconCache.db");
    if icon_cache_db.exists() {
        let _ = std::fs::remove_file(icon_cache_db);
    }

    let explorer_dir = base_path.join("Microsoft").join("Windows").join("Explorer");
    let Ok(entries) = std::fs::read_dir(explorer_dir) else {
        return;
    };

    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if name.starts_with("iconcache") || name.starts_with("thumbcache") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}
