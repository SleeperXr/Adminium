//! # Command Catalog Execution Runner
//!
//! Handles dispatching of commands into AppOutput, Terminal, DirectLaunch, or special custom pipelines.

use super::data::CATALOG;
use super::types::ExecutionMode;
use crate::maintenance::{emit_log, emit_log_finished};
use std::process::Command;
use tauri::AppHandle;

/// Executes a sequential Windows Update repair pipeline (reset -> DISM -> SFC) in a background thread.
pub fn execute_wu_repair_sequence(app: AppHandle, id: String) {
    std::thread::spawn(move || {
        emit_log(&app, &id, "=== Update-Reparatursequenz gestartet ===");

        // 1. Reset Update components
        emit_log(
            &app,
            &id,
            "[Schritt 1/3] Windows Update Komponenten werden zurückgesetzt...",
        );

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let steps = vec![
                (
                    "Dienste stoppen...",
                    "net stop wuauserv & net stop bits & net stop cryptsvc",
                ),
                (
                    "SoftwareDistribution löschen...",
                    "rd /s /q %systemroot%\\SoftwareDistribution",
                ),
                (
                    "Dienste starten...",
                    "net start wuauserv & net start bits & net start cryptsvc",
                ),
            ];

            for (desc, cmd) in steps {
                emit_log(&app, &id, &format!("  -> {}", desc));
                let child = Command::new("cmd.exe")
                    .args(["/C", cmd])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn();
                if let Ok(mut c) = child {
                    let _ = c.wait();
                }
            }
        }

        // 2. DISM RestoreHealth
        emit_log(
            &app,
            &id,
            "[Schritt 2/3] DISM RestoreHealth wird ausgeführt...",
        );
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let child = Command::new("cmd.exe")
                .args(["/C", "dism /online /cleanup-image /restorehealth"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
            if let Ok(mut c) = child {
                let _ = c.wait();
            }
        }

        // 3. SFC Scannow
        emit_log(&app, &id, "[Schritt 3/3] SFC /scannow wird ausgeführt...");
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let child = Command::new("cmd.exe")
                .args(["/C", "sfc /scannow"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
            if let Ok(mut c) = child {
                let _ = c.wait();
            }
        }

        emit_log_finished(
            &app,
            &id,
            "=== Update-Reparatursequenz abgeschlossen. Neustart empfohlen. ===",
            true,
        );
    });
}

/// Emits guidance log lines for external hardware stability testing tools.
pub fn execute_hw_stability_check(app: AppHandle, id: String) {
    std::thread::spawn(move || {
        let lines = [
            "=== Hardware-Stabilitätscheck ===",
            "Hinweis: Der in-app Hardware-Stabilitätscheck wurde durch Verweise",
            "auf externe professionelle Tools ersetzt, da diese zuverlässiger sind.",
            "Bitte wechsle zum Tab 'Links' -> 'Stress- & Benchmark-Tools'.",
            "Dort findest du direkte Verweise auf OCCT, FurMark, Prime95 etc.",
        ];
        for (idx, line) in lines.iter().enumerate() {
            let is_last = idx == lines.len() - 1;
            emit_log_finished(&app, &id, line, is_last);
        }
    });
}

/// Dispatches special custom maintenance actions (`custom:<task_id>`).
pub async fn execute_custom_catalog_command(
    app: AppHandle,
    id: String,
    task_id: &str,
) -> Result<(), String> {
    match task_id {
        "wu_reset" => {
            crate::maintenance::run_maintenance_task(app, "wu_reset".to_string()).await?;
        }
        "wu_repair_seq" => {
            execute_wu_repair_sequence(app, id);
        }
        "hw_stability" => {
            execute_hw_stability_check(app, id);
        }
        _ => return Err(format!("Unbekannter Custom-Befehl: {}", task_id)),
    }
    Ok(())
}

/// Launches a command in a separate interactive terminal window.
pub fn execute_terminal_command(command: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if Command::new("wt.exe")
            .args(["cmd.exe", "/K", command])
            .spawn()
            .is_err()
        {
            Command::new("cmd.exe")
                .args(["/C", "start", "cmd.exe", "/K", command])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Fehler beim Starten des Terminals: {}", e))?;
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = command;
        Err("Terminal-Modus wird nur auf Windows unterstützt.".to_string())
    }
}

/// Executes the given catalog entry by ID according to its configured `ExecutionMode`.
pub async fn run_catalog_entry(app: AppHandle, id: String) -> Result<(), String> {
    let entry = CATALOG
        .iter()
        .find(|e| e.id == id)
        .ok_or_else(|| format!("Befehl mit ID {} nicht gefunden.", id))?;

    match entry.execution_mode {
        ExecutionMode::AppOutput => {
            if let Some(task_id) = entry.command.strip_prefix("custom:") {
                execute_custom_catalog_command(app, id, task_id).await?;
            } else {
                crate::maintenance::run_command_stream(app, id, entry.command);
            }
        }
        ExecutionMode::Terminal => {
            execute_terminal_command(entry.command)?;
        }
        ExecutionMode::DirectLaunch => {
            crate::tools::launch_admin_tool(entry.command.to_string())?;
        }
        ExecutionMode::CopyOnly => {}
    }

    Ok(())
}
