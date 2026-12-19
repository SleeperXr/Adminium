use super::types::{get_speedtest_size_config, ServerConfig, SpeedtestSizeConfig};
use super::utils::{parse_ping_ms, run_ping_measurements};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

pub struct HttpPhaseContext<'a> {
    pub app: &'a AppHandle,
    pub client: &'a reqwest::Client,
    pub url: &'a str,
    pub cfg: &'a SpeedtestSizeConfig,
    pub cancel: Arc<AtomicBool>,
}

pub struct CustomHttpSpeedtestTask {
    pub app: AppHandle,
    pub srv: &'static ServerConfig,
    pub size_label: String,
    pub cancel: Arc<AtomicBool>,
    pub is_running: Arc<AtomicBool>,
}

pub struct HttpSpeedtestRunner;

impl HttpSpeedtestRunner {
    pub fn spawn_loaded_ping_task(
        ping_host: String,
        loaded_pings: Arc<Mutex<Vec<f64>>>,
        ping_cancel: Arc<AtomicBool>,
    ) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            while !ping_cancel.load(Ordering::Relaxed) {
                let mut args = Vec::new();
                if !ping_host.contains(':') {
                    args.push("-4");
                }

                #[cfg(target_os = "windows")]
                let output = {
                    let mut win_args = args.clone();
                    win_args.extend(["-n", "1", "-w", "1000", &ping_host]);
                    tokio::process::Command::new("ping.exe")
                        .args(&win_args)
                        .creation_flags(0x08000000)
                        .output()
                        .await
                };

                #[cfg(not(target_os = "windows"))]
                let output = {
                    let mut unix_args = args.clone();
                    unix_args.extend(["-c", "1", "-W", "1", &ping_host]);
                    tokio::process::Command::new("ping")
                        .args(&unix_args)
                        .output()
                        .await
                };

                if let Ok(out) = output {
                    let stdout_str = String::from_utf8_lossy(&out.stdout);
                    if let Some(ms) = parse_ping_ms(&stdout_str) {
                        loaded_pings.lock().await.push(ms);
                    }
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        })
    }

    pub async fn run_download_phase(ctx: HttpPhaseContext<'_>) -> f64 {
        let downloaded_total = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut dl_tasks = Vec::new();
        let target_bytes = ctx.cfg.target_bytes as usize;

        for _ in 0..4 {
            let client_c = ctx.client.clone();
            let url_c = ctx.url.to_string();
            let dl_total = Arc::clone(&downloaded_total);
            let cancel_c = Arc::clone(&ctx.cancel);

            dl_tasks.push(tokio::spawn(async move {
                let res = client_c
                    .get(&url_c)
                    .header(
                        "User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    )
                    .header("Accept", "*/*")
                    .header("Connection", "keep-alive")
                    .send()
                    .await;

                let Ok(resp) = res else { return };
                use futures_util::StreamExt;
                let mut stream = resp.bytes_stream();
                while let Some(chunk_res) = stream.next().await {
                    if cancel_c.load(Ordering::Relaxed) {
                        break;
                    }
                    let Ok(chunk) = chunk_res else { break };
                    let len = chunk.len();
                    dl_total.fetch_add(len, Ordering::Relaxed);
                    if dl_total.load(Ordering::Relaxed) >= target_bytes {
                        break;
                    }
                }
            }));
        }

        let start_time = Instant::now();

        while !ctx.cancel.load(Ordering::Relaxed) {
            let elapsed = start_time.elapsed().as_secs_f64();
            let total = downloaded_total.load(Ordering::Relaxed);
            if elapsed >= ctx.cfg.max_duration as f64 || total >= target_bytes {
                break;
            }

            if !dl_tasks.iter().any(|t| !t.is_finished()) {
                break;
            }

            if elapsed > 0.1 {
                let speed_mbps = calculate_speed_mbps(total, elapsed);
                let progress = calculate_progress(total, target_bytes, 1.0);
                let _ = ctx.app.emit(
                    "speedtest-progress",
                    serde_json::json!({
                        "speed_mbps": speed_mbps,
                        "progress": progress,
                        "phase": "download"
                    }),
                );
            }

            tokio::time::sleep(Duration::from_millis(200)).await;
        }

        let final_elapsed = start_time.elapsed().as_secs_f64().max(0.01);
        let final_total_dl = downloaded_total.load(Ordering::Relaxed);
        calculate_speed_mbps(final_total_dl, final_elapsed)
    }

    pub async fn run_upload_phase(ctx: HttpPhaseContext<'_>) -> f64 {
        let target_upload_bytes = (ctx.cfg.upload_mb * 1024 * 1024) as usize;
        let upload_payload = vec![0u8; 5 * 1024 * 1024];
        let uploaded_total = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut ul_tasks = Vec::new();

        for _ in 0..3 {
            let client_c = ctx.client.clone();
            let url_c = ctx.url.to_string();
            let payload_c = upload_payload.clone();
            let ul_total = Arc::clone(&uploaded_total);
            let cancel_c = Arc::clone(&ctx.cancel);

            ul_tasks.push(tokio::spawn(async move {
                while ul_total.load(Ordering::Relaxed) < target_upload_bytes {
                    if cancel_c.load(Ordering::Relaxed) {
                        break;
                    }

                    let res = client_c
                        .post(&url_c)
                        .header(
                            "User-Agent",
                            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                        )
                        .header("Content-Length", payload_c.len().to_string())
                        .header("Content-Type", "application/octet-stream")
                        .body(payload_c.clone())
                        .send()
                        .await;

                    if let Ok(resp) = res {
                        let _ = resp.bytes().await;
                        ul_total.fetch_add(payload_c.len(), Ordering::Relaxed);
                    } else {
                        break;
                    }
                }
            }));
        }

        let ul_start_time = Instant::now();

        while !ctx.cancel.load(Ordering::Relaxed) {
            let elapsed = ul_start_time.elapsed().as_secs_f64();
            let total = uploaded_total.load(Ordering::Relaxed);
            if total >= target_upload_bytes || !ul_tasks.iter().any(|t| !t.is_finished()) {
                break;
            }

            if elapsed > 0.1 {
                let speed_mbps = calculate_speed_mbps(total, elapsed);
                let progress = calculate_progress(total, target_upload_bytes, 0.95);
                let _ = ctx.app.emit(
                    "speedtest-progress",
                    serde_json::json!({
                        "speed_mbps": speed_mbps,
                        "progress": progress,
                        "phase": "upload"
                    }),
                );
            }

            tokio::time::sleep(Duration::from_millis(200)).await;
        }

        let final_ul_elapsed = ul_start_time.elapsed().as_secs_f64().max(0.01);
        let final_total_ul = uploaded_total.load(Ordering::Relaxed);
        calculate_speed_mbps(final_total_ul, final_ul_elapsed)
    }
}

pub async fn run_custom_http_speedtest(task: CustomHttpSpeedtestTask) {
    let cfg = get_speedtest_size_config(task.srv, &task.size_label);
    let dl_url = task.srv.dl_pattern.replace("{file}", cfg.file_key);
    let ping_host = task.srv.ping_host;
    let upload_url = task.srv.ul_url;

    // 1. Measure Latency / Ping (Idle)
    let _ = task
        .app
        .emit("speedtest-log", "Messe Idle Latenz...".to_string());

    let ping_results = run_ping_measurements(ping_host, 5).await;
    if task.cancel.load(Ordering::Relaxed) {
        let _ = task
            .app
            .emit("speedtest-finished", serde_json::json!({ "aborted": true }));
        task.is_running.store(false, Ordering::Relaxed);
        return;
    }

    let _ = task.app.emit(
        "speedtest-log",
        format!(
            "Idle Ping: {:.1} ms, Jitter: {:.1} ms, Verlust: {:.0}%",
            ping_results.ping_ms, ping_results.jitter_ms, ping_results.loss_pct
        ),
    );

    let _ = task.app.emit(
        "speedtest-quality",
        serde_json::json!({
            "ping": ping_results.ping_ms,
            "jitter": ping_results.jitter_ms,
            "loss": ping_results.loss_pct
        }),
    );

    // 2. Loaded Ping Monitor
    let loaded_pings = Arc::new(Mutex::new(Vec::new()));
    let ping_cancel = Arc::new(AtomicBool::new(false));

    let ping_task = HttpSpeedtestRunner::spawn_loaded_ping_task(
        ping_host.to_string(),
        Arc::clone(&loaded_pings),
        Arc::clone(&ping_cancel),
    );

    // 3. Download Speedtest
    let _ = task.app.emit(
        "speedtest-log",
        format!("Messe Download ({}) von {}...", task.size_label, dl_url),
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(cfg.max_duration + 5))
        .danger_accept_invalid_certs(true)
        .build();

    let Ok(client) = client else {
        ping_cancel.store(true, Ordering::Relaxed);
        let _ = ping_task.await;
        let _ = task.app.emit(
            "speedtest-finished",
            serde_json::json!({ "error": "Client creation failed" }),
        );
        task.is_running.store(false, Ordering::Relaxed);
        return;
    };

    let dl_ctx = HttpPhaseContext {
        app: &task.app,
        client: &client,
        url: &dl_url,
        cfg: &cfg,
        cancel: Arc::clone(&task.cancel),
    };

    let final_dl_speed = HttpSpeedtestRunner::run_download_phase(dl_ctx).await;

    let _ = task.app.emit(
        "speedtest-log",
        format!("Download abgeschlossen: {:.1} Mbit/s", final_dl_speed),
    );

    ping_cancel.store(true, Ordering::Relaxed);
    let _ = ping_task.await;

    let pings_guard = loaded_pings.lock().await;
    let avg_loaded_ping = compute_average_ping(&pings_guard, ping_results.ping_ms);
    let _ = task.app.emit(
        "speedtest-log",
        format!("Loaded Ping: {:.1} ms (während Download)", avg_loaded_ping),
    );

    if task.cancel.load(Ordering::Relaxed) {
        let _ = task
            .app
            .emit("speedtest-finished", serde_json::json!({ "aborted": true }));
        task.is_running.store(false, Ordering::Relaxed);
        return;
    }

    // 4. Upload Speedtest
    let _ = task.app.emit(
        "speedtest-log",
        format!("Messe Upload zu {}...", upload_url),
    );

    let ul_ctx = HttpPhaseContext {
        app: &task.app,
        client: &client,
        url: upload_url,
        cfg: &cfg,
        cancel: Arc::clone(&task.cancel),
    };

    let final_ul_speed = HttpSpeedtestRunner::run_upload_phase(ul_ctx).await;

    let _ = task.app.emit(
        "speedtest-log",
        format!("Upload abgeschlossen: {:.1} Mbit/s", final_ul_speed),
    );

    if task.cancel.load(Ordering::Relaxed) {
        let _ = task
            .app
            .emit("speedtest-finished", serde_json::json!({ "aborted": true }));
        task.is_running.store(false, Ordering::Relaxed);
        return;
    }

    let _ = task.app.emit(
        "speedtest-finished",
        serde_json::json!({
            "download": final_dl_speed,
            "upload": final_ul_speed,
            "ping": ping_results.ping_ms,
            "jitter": ping_results.jitter_ms,
            "loaded_ping": avg_loaded_ping,
            "loss": ping_results.loss_pct
        }),
    );

    task.is_running.store(false, Ordering::Relaxed);
}

pub fn calculate_speed_mbps(bytes: usize, elapsed_secs: f64) -> f64 {
    if elapsed_secs <= 0.0 {
        return 0.0;
    }
    (bytes as f64 * 8.0) / (elapsed_secs * 1_000_000.0)
}

pub fn calculate_progress(current: usize, target: usize, max_cap: f64) -> f64 {
    if target == 0 {
        return 1.0;
    }
    (current as f64 / target as f64).min(max_cap)
}

pub fn compute_average_ping(pings: &[f64], default_ping: f64) -> f64 {
    if pings.is_empty() {
        default_ping
    } else {
        pings.iter().sum::<f64>() / pings.len() as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_calculate_speed_mbps() {
        // 12.5 MB in 1 second = 100 Mbps
        let speed = calculate_speed_mbps(12_500_000, 1.0);
        assert!((speed - 100.0).abs() < 0.001);

        assert_eq!(calculate_speed_mbps(1000, 0.0), 0.0);
    }

    #[test]
    fn test_calculate_progress() {
        assert_eq!(calculate_progress(50, 100, 1.0), 0.5);
        assert_eq!(calculate_progress(150, 100, 0.95), 0.95);
        assert_eq!(calculate_progress(0, 0, 1.0), 1.0);
    }

    #[test]
    fn test_compute_average_ping() {
        assert_eq!(compute_average_ping(&[], 15.0), 15.0);
        assert_eq!(compute_average_ping(&[10.0, 20.0, 30.0], 5.0), 20.0);
    }
}
