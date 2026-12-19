//! # Application Auto-Updater Module
//!
//! Manages update checks against GitHub Releases, binary downloads, SHA-256 integrity verification,
//! and self-replacement of running executables on Windows.
//!
//! ## Update Sequence
//! 1. **`check_app_update`**: Fetches `latest.json` of the newest GitHub release and compares version using `is_newer_version`.
//! 2. **`start_app_update`**: Streams binary download into a `.new` file with progress events.
//! 3. **`finalize_app_update`**: Swaps running executable and spawns new binary with `--cleanup-old`.
//! 4. **`adopt_canonical_name_after_update`**: The new binary renames itself to `Adminium.exe`.

use crate::updater_core;
use serde::Serialize;
use std::fs;
use tauri::Emitter;

// Constants now live in updater_core

#[derive(Serialize, Clone)]
pub struct AppUpdateInfo {
    pub update_available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub filename: String,
    pub sha256: String,
    pub changelog: String,
}

#[derive(Serialize, Clone)]
struct AppUpdateProgress {
    percent: f64,
    downloaded_bytes: u64,
    total_bytes: u64,
}

/// Gives the app its fixed file name once, right after an in-app update.
///
/// The updater replaces the running file in place, so a copy downloaded as
/// `Adminium_v1.0.0.exe` kept that name through every later version.
/// Right after an update the file is renamed to `Adminium.exe` and
/// started again from there, before any window or temp folder exists. "Right
/// after an update" means started with `--cleanup-old` ("Neue Version starten
/// & alte löschen", in this and older versions) or with the updater's
/// `<name>.exe.old` still next to it ("Beide Versionen geöffnet lassen",
/// which passes no arguments). An autostart entry for the old name moves
/// along. Other starts, copies in `releases/` and files side by side are never
/// touched, and an existing `Adminium.exe` is never overwritten.
pub fn adopt_canonical_name_after_update() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Ok(current) = std::env::current_exe() else {
        return;
    };
    let just_updated =
        args.iter().any(|arg| arg == "--cleanup-old") || current.with_extension("exe.old").exists();
    if !just_updated {
        return;
    }
    let Some(target) = updater_core::canonical_exe_path(&current) else {
        return;
    };
    // Windows allows renaming a running EXE; the updater relies on that too.
    if target.exists() || fs::rename(&current, &target).is_err() {
        return;
    }
    crate::settings::retarget_autostart(&current, &target);

    // Same arguments, so the renamed instance still removes the `.exe.old`.
    if updater_core::spawn_detached_process_with_args(&target, &args).is_ok() {
        std::process::exit(0);
    }
    // The renamed file could not be started: undo, so this instance keeps
    // running from a path that exists.
    let _ = fs::rename(&target, &current);
    crate::settings::retarget_autostart(&target, &current);
}

#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateInfo, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let manifest = updater_core::fetch_manifest(&client)
        .await
        .ok_or_else(|| "Verbindung zum Update-Server fehlgeschlagen".to_string())?;

    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let update_available = updater_core::is_newer_version(&current_version, &manifest.version);

    Ok(AppUpdateInfo {
        update_available,
        current_version,
        latest_version: manifest.version,
        filename: manifest.filename,
        sha256: manifest.sha256,
        changelog: manifest.changelog.unwrap_or_default(),
    })
}

#[tauri::command]
pub async fn start_app_update(
    app: tauri::AppHandle,
    filename: String,
    sha256: String,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let old_exe = current_exe.with_extension("exe.old");

    // Rename current running executable to release the file lock on Windows.
    if old_exe.exists() {
        let _ = fs::remove_file(&old_exe);
    }
    fs::rename(&current_exe, &old_exe)
        .map_err(|e| format!("Konnte laufende Exe nicht umbenennen: {}", e))?;

    let download_url = format!("{}/{}", updater_core::BASE_URL, filename);
    let download_opts = updater_core::DownloadOptions {
        client: &client,
        url: &download_url,
        target_path: &current_exe,
    };

    // Download with progress events
    let app_emit = app.clone();
    let res = updater_core::download_file(&download_opts, move |downloaded, total| {
        let percent = if total > 0 {
            (downloaded as f64 / total as f64) * 100.0
        } else {
            0.0
        };
        let _ = app_emit.emit(
            "app-update-progress",
            AppUpdateProgress {
                percent: percent.clamp(0.0, 100.0),
                downloaded_bytes: downloaded,
                total_bytes: total,
            },
        );
    })
    .await;

    if let Err(err) = res {
        // Restore the old executable if download failed
        let _ = fs::rename(&old_exe, &current_exe);
        return Err(format!("Download fehlgeschlagen: {}", err));
    }

    // Verify SHA-256 integrity
    if !updater_core::verify_sha256(&current_exe, &sha256) {
        let _ = fs::remove_file(&current_exe);
        let _ = fs::rename(&old_exe, &current_exe);
        return Err("Sicherheitsfehler: SHA-256 Prüfsumme der heruntergeladenen Datei stimmt nicht überein!".to_string());
    }

    Ok(old_exe.to_string_lossy().to_string())
}

#[tauri::command]
pub fn finalize_app_update(
    old_exe_path: String,
    launch_new: bool,
    terminate_old: bool,
) -> Result<(), String> {
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;

    if launch_new {
        let mut args = Vec::new();
        if terminate_old {
            args.push("--cleanup-old".to_string());
            args.push(old_exe_path.clone());
        }
        updater_core::spawn_detached_process_with_args(&current_exe, &args)
            .map_err(|e| format!("Konnte neue Exe nicht starten: {}", e))?;
    }

    if terminate_old {
        std::process::exit(0);
    }

    Ok(())
}
