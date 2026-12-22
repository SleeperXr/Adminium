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

/// Decodes one line of console output. `sfc` writes UTF-16, everything else
/// uses the OEM code page. Splitting UTF-16 at the byte `\n` leaves the second
/// byte of the line break at the start of the next line.
fn decode_console_line(bytes: &[u8]) -> String {
    if !bytes.contains(&0) {
        return crate::portable::decode_oem_to_utf8(bytes)
            .trim()
            .to_string();
    }
    let bytes = bytes.strip_prefix(&[0]).unwrap_or(bytes);
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    String::from_utf16_lossy(&units)
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}' || c == '\0')
        .to_string()
}

/// Runs one command of a longer sequence, streams its output into the log and
/// returns the exit code.
#[cfg(target_os = "windows")]
pub(crate) fn run_logged_command(app: &AppHandle, task_id: &str, cmd: &str) -> Result<i32, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    // raw_arg: cmd.exe has to see the quotes of `cmd` unchanged.
    let mut child = Command::new("cmd.exe")
        .arg("/C")
        .raw_arg(cmd)
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    stream_child_output(app, task_id, &mut child, "    > ");
    let status = child.wait().map_err(|e| e.to_string())?;
    Ok(status.code().unwrap_or(-1))
}

/// Runs the given reset steps. Returns false when the update cache could not be
/// deleted; `net stop`/`net start` also report an error for a service that is
/// already in the wanted state, so their exit codes are only shown.
#[cfg(target_os = "windows")]
pub(crate) fn run_wu_reset_steps(
    app: &AppHandle,
    task_id: &str,
    steps: &[(&'static str, &'static str)],
) -> bool {
    let mut cache_deleted = true;
    for (desc, cmd) in steps {
        emit_log(app, task_id, &format!("→ {}", desc));
        let result = run_logged_command(app, task_id, cmd);
        if *cmd == DELETE_SOFTWARE_DISTRIBUTION && result != Ok(0) {
            cache_deleted = false;
        }
        let line = match result {
            Ok(0) => format!("  ✅ OK: {}", desc),
            Ok(code) => format!("  ⚠️ Warnung: {} (Exit Code: {})", desc, code),
            Err(e) => format!("  ❌ Fehler: {}", e),
        };
        emit_log(app, task_id, &line);
    }
    cache_deleted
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
            let line_str = decode_console_line(&line_bytes);
            if !line_str.is_empty() {
                emit_log(app, task_id, &format!("{}{}", prefix, line_str));
            }
        }
    }

    if let Some(stderr) = child.stderr.take() {
        let reader = BufReader::new(stderr);
        for line_bytes in reader.split(b'\n').flatten() {
            let line_str = decode_console_line(&line_bytes);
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

/// `rd` returns 0 even when locked files remain, so the folder is checked.
const DELETE_SOFTWARE_DISTRIBUTION: &str =
    "rd /s /q %systemroot%\\SoftwareDistribution & if exist %systemroot%\\SoftwareDistribution (exit 1) else (exit 0)";

pub fn get_wu_reset_steps() -> Vec<(&'static str, &'static str)> {
    vec![
        (
            "Dienste stoppen (wuauserv, bits, cryptsvc)...",
            "net stop wuauserv & net stop bits & net stop cryptsvc",
        ),
        (
            "SoftwareDistribution wird gelöscht...",
            DELETE_SOFTWARE_DISTRIBUTION,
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
            let line = if run_wu_reset_steps(&app, &task_id, &get_wu_reset_steps()) {
                "Fertig: Windows Update Reset abgeschlossen."
            } else {
                "Windows Update Reset unvollständig: SoftwareDistribution konnte nicht vollständig gelöscht werden. Bitte neu starten und erneut versuchen."
            };
            emit_log_finished(&app, &task_id, line, true);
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
    fn utf16_output_of_sfc_is_readable() {
        let bytes: Vec<u8> = "Überprüfung 10 %\r\nFertig\r\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        let lines: Vec<String> = bytes
            .split(|b| *b == b'\n')
            .map(decode_console_line)
            .filter(|line| !line.is_empty())
            .collect();
        assert_eq!(lines, vec!["Überprüfung 10 %", "Fertig"]);
        assert_eq!(decode_console_line(b"  plain text\r"), "plain text");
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
