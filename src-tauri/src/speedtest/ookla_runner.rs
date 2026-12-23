use super::types::OoklaProgress;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

pub struct OoklaTaskContext {
    pub app: AppHandle,
    pub cancel: Arc<AtomicBool>,
    pub is_running: Arc<AtomicBool>,
    pub active_proc: Arc<std::sync::Mutex<HashMap<String, std::process::Child>>>,
}

pub struct OoklaSpeedtestRunner;

impl OoklaSpeedtestRunner {
    pub fn process_line(l: &str, app: &AppHandle, final_data: &mut Option<serde_json::Value>) {
        let Ok(parsed) = serde_json::from_str::<OoklaProgress>(l) else {
            return;
        };
        match parsed.msg_type.as_str() {
            "download" => Self::handle_download_event(app, parsed),
            "upload" => Self::handle_upload_event(app, parsed),
            "result" => {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(l) {
                    *final_data = Some(val);
                }
            }
            _ => {}
        }
    }

    fn handle_download_event(app: &AppHandle, parsed: OoklaProgress) {
        let progress = parsed.progress.unwrap_or(0.0);
        if let Some(dl) = parsed.download {
            let speed_mbps = (dl.bandwidth * 8) as f64 / 1_000_000.0;
            let _ = app.emit(
                "speedtest-progress",
                serde_json::json!({
                    "speed_mbps": speed_mbps,
                    "progress": progress,
                    "phase": "download"
                }),
            );
        }
    }

    fn handle_upload_event(app: &AppHandle, parsed: OoklaProgress) {
        let progress = parsed.progress.unwrap_or(0.0);
        if let Some(ul) = parsed.upload {
            let speed_mbps = (ul.bandwidth * 8) as f64 / 1_000_000.0;
            let _ = app.emit(
                "speedtest-progress",
                serde_json::json!({
                    "speed_mbps": speed_mbps,
                    "progress": progress,
                    "phase": "upload"
                }),
            );
        }
    }

    pub fn emit_final_results(app: &AppHandle, res: serde_json::Value) {
        let metrics = extract_ookla_metrics(&res);

        let _ = app.emit(
            "speedtest-log",
            format!(
                "Ergebnis: DL {:.1} Mbit/s, UL {:.1} Mbit/s, Ping {:.1} ms",
                metrics.download_mbps, metrics.upload_mbps, metrics.ping_ms
            ),
        );
        let _ = app.emit(
            "speedtest-finished",
            serde_json::json!({
                "download": metrics.download_mbps,
                "upload": metrics.upload_mbps,
                "ping": metrics.ping_ms,
                "jitter": metrics.jitter_ms,
                "loaded_ping": metrics.loaded_ping,
                "loss": metrics.packet_loss
            }),
        );
    }

    pub async fn run(ctx: OoklaTaskContext) {
        let tools_dir = crate::portable::get_portable_tools_dir();
        let exe = tools_dir.join("speedtest.exe");
        if !exe.exists() {
            let _ = ctx.app.emit(
                "speedtest-log",
                "FEHLER: speedtest.exe nicht in tools/ gefunden.".to_string(),
            );
            let _ = ctx.app.emit(
                "speedtest-finished",
                serde_json::json!({ "error": "Ookla CLI nicht gefunden" }),
            );
            ctx.is_running.store(false, Ordering::Relaxed);
            return;
        }

        let _ = ctx
            .app
            .emit("speedtest-log", format!("Starte Ookla CLI: {:?}", exe));

        let mut child = match setup_ookla_process(&exe) {
            Ok(c) => c,
            Err(e) => {
                let _ = ctx.app.emit(
                    "speedtest-finished",
                    serde_json::json!({ "error": format!("Process spawn error: {}", e) }),
                );
                ctx.is_running.store(false, Ordering::Relaxed);
                return;
            }
        };

        let stdout = child.stdout.take();
        if let Ok(mut lock) = ctx.active_proc.lock() {
            lock.insert("ookla".to_string(), child);
        }

        let mut final_data: Option<serde_json::Value> = None;
        if let Some(stdout_stream) = stdout {
            read_stdout_lines(stdout_stream, &ctx.cancel, &ctx.app, &mut final_data);
        }

        cleanup_active_process(&ctx.active_proc);
        emit_completion_or_abort(&ctx.app, ctx.cancel.load(Ordering::Relaxed), final_data);

        ctx.is_running.store(false, Ordering::Relaxed);
    }
}

#[derive(Debug, PartialEq, Clone)]
pub struct OoklaMetrics {
    pub download_mbps: f64,
    pub upload_mbps: f64,
    pub ping_ms: f64,
    pub jitter_ms: f64,
    pub loaded_ping: f64,
    /// Percent; `None` when the server does not measure packet loss.
    pub packet_loss: Option<f64>,
}

pub fn extract_ookla_metrics(res: &serde_json::Value) -> OoklaMetrics {
    let download_bps = res
        .pointer("/download/bandwidth")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let upload_bps = res
        .pointer("/upload/bandwidth")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let ping_ms = res
        .pointer("/ping/latency")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let jitter_ms = res
        .pointer("/ping/jitter")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);

    let dl_lat = res
        .pointer("/download/latency/iqm")
        .and_then(|v| v.as_f64())
        .unwrap_or(ping_ms);
    let ul_lat = res
        .pointer("/upload/latency/iqm")
        .and_then(|v| v.as_f64())
        .unwrap_or(ping_ms);
    let loaded_ping = (dl_lat + ul_lat) / 2.0;

    let download_mbps = (download_bps * 8) as f64 / 1_000_000.0;
    let upload_mbps = (upload_bps * 8) as f64 / 1_000_000.0;

    OoklaMetrics {
        download_mbps,
        upload_mbps,
        ping_ms,
        jitter_ms,
        loaded_ping,
        packet_loss: res.pointer("/packetLoss").and_then(|v| v.as_f64()),
    }
}

fn setup_ookla_process(exe: &std::path::Path) -> std::io::Result<std::process::Child> {
    let mut cmd = std::process::Command::new(exe);
    cmd.args(["--accept-license", "--accept-gdpr", "-f", "json"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    cmd.spawn()
}

fn read_stdout_lines(
    stdout_stream: std::process::ChildStdout,
    cancel: &AtomicBool,
    app: &tauri::AppHandle,
    final_data: &mut Option<serde_json::Value>,
) {
    use std::io::{BufRead, BufReader};
    let reader = BufReader::new(stdout_stream);
    for line_res in reader.lines() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        if let Ok(line) = line_res {
            OoklaSpeedtestRunner::process_line(&line, app, final_data);
        }
    }
}

fn cleanup_active_process(active_proc: &std::sync::Mutex<HashMap<String, std::process::Child>>) {
    if let Ok(mut lock) = active_proc.lock() {
        if let Some(mut child) = lock.remove("ookla") {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn emit_completion_or_abort(
    app: &tauri::AppHandle,
    is_cancelled: bool,
    final_data: Option<serde_json::Value>,
) {
    if is_cancelled {
        let _ = app.emit("speedtest-finished", serde_json::json!({ "aborted": true }));
    } else if let Some(res) = final_data {
        OoklaSpeedtestRunner::emit_final_results(app, res);
    } else {
        let _ = app.emit(
            "speedtest-finished",
            serde_json::json!({ "error": "Keine Ergebnisse von Ookla CLI erhalten" }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_ookla_metrics_valid() {
        let data = serde_json::json!({
            "download": { "bandwidth": 12500000 },
            "upload": { "bandwidth": 6250000 },
            "ping": { "latency": 15.5, "jitter": 2.1 },
            "packetLoss": 1.5
        });
        let metrics = extract_ookla_metrics(&data);
        assert!((metrics.download_mbps - 100.0).abs() < 0.01);
        assert!((metrics.upload_mbps - 50.0).abs() < 0.01);
        assert!((metrics.ping_ms - 15.5).abs() < 0.01);
        assert!((metrics.jitter_ms - 2.1).abs() < 0.01);
        assert!((metrics.loaded_ping - 15.5).abs() < 0.01);
        assert_eq!(metrics.packet_loss, Some(1.5));
    }

    #[test]
    fn test_extract_ookla_metrics_empty() {
        let data = serde_json::json!({});
        let metrics = extract_ookla_metrics(&data);
        assert_eq!(metrics.download_mbps, 0.0);
        assert_eq!(metrics.upload_mbps, 0.0);
        assert_eq!(metrics.ping_ms, 0.0);
        assert_eq!(metrics.packet_loss, None);
    }
}
