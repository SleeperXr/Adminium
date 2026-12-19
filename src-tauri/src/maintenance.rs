use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use tauri::{command, AppHandle, Emitter};

#[derive(Clone, serde::Serialize)]
struct LogPayload {
    task_id: String,
    line: String,
    finished: bool,
}

pub(crate) fn run_command_stream(app: AppHandle, task_id: String, cmd_str: &str) {
    let app_clone = app.clone();
    let task_id_clone = task_id.clone();
    let cmd_str_owned = cmd_str.to_string();

    std::thread::spawn(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            let mut child = match Command::new("cmd.exe")
                .args(["/C", &cmd_str_owned])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
            {
                Ok(c) => c,
                Err(e) => {
                    emit_log_finished(
                        &app_clone,
                        &task_id_clone,
                        &format!("Fehler beim Starten des Befehls: {}", e),
                        true,
                    );
                    return;
                }
            };

            stream_child_output(&app_clone, &task_id_clone, &mut child, "");
            let status = child.wait();
            let code = status.map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
            emit_log_finished(
                &app_clone,
                &task_id_clone,
                &format!("Fertig. Befehl beendet mit Code: {}", code),
                true,
            );
        }
        #[cfg(not(target_os = "windows"))]
        {
            emit_log_finished(
                &app_clone,
                &task_id_clone,
                "Befehl wird auf diesem Betriebssystem nicht unterstützt.",
                true,
            );
        }
    });
}

/// One progress line of a running task; the UI keeps the run button locked.
pub(crate) fn emit_log(app: &AppHandle, task_id: &str, line: &str) {
    emit_log_finished(app, task_id, line, false);
}

/// Every `maintenance-log` event goes through here so it always carries an
/// explicit `finished` flag. The UI used to guess the end from the text,
/// and `dism`/`sfc` print "... abgeschlossen" long before they are done.
pub(crate) fn emit_log_finished(app: &AppHandle, task_id: &str, line: &str, finished: bool) {
    let _ = app.emit("maintenance-log", log_payload(task_id, line, finished));
}

fn log_payload(task_id: &str, line: &str, finished: bool) -> LogPayload {
    LogPayload {
        task_id: task_id.to_string(),
        line: line.to_string(),
        finished,
    }
}

fn stream_child_output(
    app: &AppHandle,
    task_id: &str,
    child: &mut std::process::Child,
    prefix: &str,
) {
    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line_bytes in reader.split(b'\n').flatten() {
            let line_str = crate::portable::decode_oem_to_utf8(&line_bytes)
                .trim()
                .to_string();
            if !line_str.is_empty() {
                emit_log(app, task_id, &format!("{}{}", prefix, line_str));
            }
        }
    }

    if let Some(stderr) = child.stderr.take() {
        let reader = BufReader::new(stderr);
        for line_bytes in reader.split(b'\n').flatten() {
            let line_str = crate::portable::decode_oem_to_utf8(&line_bytes)
                .trim()
                .to_string();
            if !line_str.is_empty() {
                emit_log(app, task_id, &format!("Err: {}{}", prefix, line_str));
            }
        }
    }
}

pub fn resolve_maintenance_command(task_id: &str) -> Option<&'static str> {
    match task_id {
        "sfc" => Some("sfc /scannow"),
        "dism" => Some("dism /online /cleanup-image /restorehealth"),
        "dns" => Some("ipconfig /flushdns"),
        "gpupdate" => Some("gpupdate /force"),
        "winsock" => Some("netsh winsock reset"),
        _ => None,
    }
}

pub fn get_wu_reset_steps() -> Vec<(&'static str, &'static str)> {
    vec![
        (
            "Dienste stoppen (wuauserv, bits, cryptsvc)...",
            "net stop wuauserv & net stop bits & net stop cryptsvc",
        ),
        (
            "SoftwareDistribution wird gelöscht...",
            "rd /s /q %systemroot%\\SoftwareDistribution",
        ),
        (
            "Dienste starten (wuauserv, bits, cryptsvc)...",
            "net start wuauserv & net start bits & net start cryptsvc",
        ),
        (
            "Windows Update Suche wird gestartet...",
            "wuauclt.exe /detectnow",
        ),
    ]
}

#[command]
pub async fn run_maintenance_task(app: AppHandle, task_id: String) -> Result<(), String> {
    println!("run_maintenance_task: task_id = {}", task_id);

    if let Some(cmd) = resolve_maintenance_command(&task_id) {
        run_command_stream(app, task_id, cmd);
        return Ok(());
    }

    if task_id == "wu_reset" {
        execute_wu_reset_task(app, task_id);
        return Ok(());
    }

    Err(format!("Unbekannte Wartungsaufgabe: {}", task_id))
}

fn execute_wu_reset_task(app: AppHandle, task_id: String) {
    std::thread::spawn(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            for (desc, cmd) in get_wu_reset_steps() {
                emit_log(&app, &task_id, &format!("→ {}", desc));

                let mut child = match Command::new("cmd.exe")
                    .args(["/C", cmd])
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                {
                    Ok(c) => c,
                    Err(e) => {
                        emit_log(&app, &task_id, &format!("  ❌ Fehler: {}", e));
                        continue;
                    }
                };

                stream_child_output(&app, &task_id, &mut child, "    > ");
                let status = child.wait();
                let code = status.map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
                let status_marker = if code == 0 {
                    "✅ OK"
                } else {
                    "⚠️ Warnung"
                };
                emit_log(
                    &app,
                    &task_id,
                    &format!("  {}: {} (Exit Code: {})", status_marker, desc, code),
                );
            }

            emit_log_finished(
                &app,
                &task_id,
                "Fertig: Windows Update Reset abgeschlossen.",
                true,
            );
        }
        #[cfg(not(target_os = "windows"))]
        {
            emit_log_finished(&app, &task_id, "Nicht unterstützt.", true);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_payload_always_carries_an_explicit_finished_flag() {
        // An intermediate line that reads like an end must still say false.
        let progress =
            serde_json::to_value(log_payload("dism", "100 % abgeschlossen", false)).unwrap();
        assert_eq!(progress["finished"], serde_json::Value::Bool(false));
        assert_eq!(progress["task_id"], "dism");
        assert_eq!(progress["line"], "100 % abgeschlossen");

        let done = serde_json::to_value(log_payload("dism", "Fertig. Code: 0", true)).unwrap();
        assert_eq!(done["finished"], serde_json::Value::Bool(true));
    }

    #[test]
    fn test_resolve_maintenance_command_known_tasks() {
        assert_eq!(resolve_maintenance_command("sfc"), Some("sfc /scannow"));
        assert_eq!(
            resolve_maintenance_command("dism"),
            Some("dism /online /cleanup-image /restorehealth")
        );
        assert_eq!(
            resolve_maintenance_command("dns"),
            Some("ipconfig /flushdns")
        );
        assert_eq!(
            resolve_maintenance_command("gpupdate"),
            Some("gpupdate /force")
        );
        assert_eq!(
            resolve_maintenance_command("winsock"),
            Some("netsh winsock reset")
        );
    }

    #[test]
    fn test_resolve_maintenance_command_unknown_task() {
        assert_eq!(resolve_maintenance_command("unknown_task"), None);
        assert_eq!(resolve_maintenance_command("wu_reset"), None);
    }

    #[test]
    fn test_get_wu_reset_steps_returns_four_steps() {
        let steps = get_wu_reset_steps();
        assert_eq!(steps.len(), 4);
        assert!(steps[0].1.contains("wuauserv"));
        assert!(steps[1].1.contains("SoftwareDistribution"));
    }
}
