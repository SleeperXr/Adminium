//! # Command Catalog Execution Runner
//!
//! Handles dispatching of commands into AppOutput, Terminal, DirectLaunch, or special custom pipelines.

use super::data::CATALOG;
use super::types::ExecutionMode;
use crate::maintenance::{emit_log, emit_log_finished};
use std::process::Command;
use tauri::AppHandle;

/// Closing line of the repair sequence; names every step that failed.
fn repair_summary(failed: &[&str]) -> String {
    if failed.is_empty() {
        "=== Update-Reparatursequenz abgeschlossen. Neustart empfohlen. ===".to_string()
    } else {
        format!(
            "=== Update-Reparatursequenz mit Fehlern beendet: {}. Einzelheiten stehen weiter oben. ===",
            failed.join(", ")
        )
    }
}

/// Executes a sequential Windows Update repair pipeline (reset -> DISM -> SFC) in a background thread.
pub fn execute_wu_repair_sequence(app: AppHandle, id: String) {
    std::thread::spawn(move || {
        emit_log(&app, &id, "=== Update-Reparatursequenz gestartet ===");
        #[allow(unused_mut)]
        let mut failed: Vec<&str> = Vec::new();

        #[cfg(target_os = "windows")]
        {
            use crate::maintenance::{get_wu_reset_steps, run_logged_command, run_wu_reset_steps};

            emit_log(
                &app,
                &id,
                "[Schritt 1/3] Windows Update Komponenten werden zurückgesetzt...",
            );
            // The last step only starts a new search, which would collide with DISM.
            if !run_wu_reset_steps(&app, &id, &get_wu_reset_steps()[..3]) {
                failed.push("Update-Cache löschen");
            }

            // 3010: successful, restart required.
            let repairs: [(&str, &str, &str, &[i32]); 2] = [
                (
                    "DISM",
                    "[Schritt 2/3] DISM RestoreHealth wird ausgeführt...",
                    "dism /online /cleanup-image /restorehealth",
                    &[0, 3010],
                ),
                (
                    "SFC",
                    "[Schritt 3/3] SFC /scannow wird ausgeführt...",
                    "sfc /scannow",
                    &[0],
                ),
            ];
            for (name, title, cmd, success_codes) in repairs {
                emit_log(&app, &id, title);
                let line = match run_logged_command(&app, &id, cmd) {
                    Ok(code) if success_codes.contains(&code) => {
                        format!("  ✅ {} erfolgreich", name)
                    }
                    Ok(code) => {
                        failed.push(name);
                        format!("  ❌ {} fehlgeschlagen (Exit Code: {})", name, code)
                    }
                    Err(e) => {
                        failed.push(name);
                        format!("  ❌ {} konnte nicht gestartet werden: {}", name, e)
                    }
                };
                emit_log(&app, &id, &line);
            }
        }

        emit_log_finished(&app, &id, &repair_summary(&failed), true);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repair_summary_names_failed_steps() {
        assert!(repair_summary(&[]).contains("abgeschlossen"));
        let text = repair_summary(&["DISM", "SFC"]);
        assert!(text.contains("DISM, SFC") && !text.contains("abgeschlossen"));
    }
}
