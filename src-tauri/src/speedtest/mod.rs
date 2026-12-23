pub mod http_runner;
pub mod iperf_runner;
pub mod ookla_runner;
pub mod types;
pub mod utils;

pub use types::{IperfParams, SpeedtestState};

use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, State};

// Re-export helpers for internal/external callers & unit tests
pub use http_runner::run_custom_http_speedtest;
pub use iperf_runner::run_iperf_execution;
pub use ookla_runner::OoklaSpeedtestRunner;
pub use types::resolve_server_target;
pub use utils::run_ping_measurements;

// ===========================================================================
// Tauri Commands
// ===========================================================================

/// Checks whether the required iperf version is installed on the system.
/// Returns `true` if the specified version is present.
#[tauri::command]
pub fn check_iperf_installed(app: AppHandle, version: String) -> bool {
    iperf_runner::check_iperf_installed(app, version)
}

#[tauri::command]
pub async fn check_speedtest_server_status(server_key: String) -> bool {
    let (_cfg, target) = match resolve_server_target(&server_key) {
        Some(t) => t,
        None => return false,
    };

    let stats = run_ping_measurements(target.ping_host, 1).await;
    if stats.loss_pct < 100.0 {
        return true;
    }

    // Fallback: try TCP connection to port 80 or 443 in case ICMP is blocked
    for port in &[80, 443] {
        let addr = format!("{}:{}", target.ping_host, port);
        let connected = tokio::time::timeout(
            std::time::Duration::from_millis(1500),
            tokio::net::TcpStream::connect(&addr),
        )
        .await
        .map(|res| res.is_ok())
        .unwrap_or(false);

        if connected {
            return true;
        }
    }

    false
}

#[tauri::command]
pub async fn start_speedtest(
    app: AppHandle,
    state: State<'_, SpeedtestState>,
    server_key: String,
    size_label: String,
) -> Result<(), String> {
    if state.is_running.swap(true, Ordering::Relaxed) {
        return Err("Speedtest läuft bereits.".to_string());
    }

    state.cancel_event.store(false, Ordering::Relaxed);

    let (srv, target) = match resolve_server_target(&server_key) {
        Some(t) => t,
        None => {
            state.is_running.store(false, Ordering::Relaxed);
            return Err("Unbekannter Speedtest Server".to_string());
        }
    };

    let cancel = Arc::clone(&state.cancel_event);
    let is_running = Arc::clone(&state.is_running);
    let active_proc = Arc::clone(&state.active_processes);

    if target.is_ookla {
        tokio::spawn(async move {
            let ctx = ookla_runner::OoklaTaskContext {
                app,
                cancel,
                is_running,
                active_proc,
            };
            OoklaSpeedtestRunner::run(ctx).await;
        });
    } else {
        tokio::spawn(async move {
            let task = http_runner::CustomHttpSpeedtestTask {
                app,
                srv,
                size_label,
                cancel,
                is_running,
            };
            run_custom_http_speedtest(task).await;
        });
    }

    Ok(())
}

#[tauri::command]
pub fn abort_speedtest(state: State<'_, SpeedtestState>) -> Result<(), String> {
    state.cancel_event.store(true, Ordering::Relaxed);

    if let Ok(mut processes) = state.active_processes.lock() {
        // Only killed here: the runner removes and reaps it once its output ends.
        if let Some(child) = processes.get_mut("ookla") {
            let _ = child.kill();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn start_iperf(
    app: AppHandle,
    state: State<'_, SpeedtestState>,
    params: IperfParams,
) -> Result<(), String> {
    run_iperf_execution(app, state, params).await
}

#[tauri::command]
pub fn stop_iperf(state: State<'_, SpeedtestState>) -> Result<(), String> {
    let mut processes = state
        .active_processes
        .lock()
        .map_err(|e| format!("active_processes Mutex poisoned: {}", e))?;
    if let Some(mut child) = processes.remove("iperf") {
        let _ = child.kill();
    }
    state.iperf_running.store(false, Ordering::Relaxed);
    Ok(())
}

// ===========================================================================
// Unit Tests
// ===========================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use iperf_runner::build_iperf_args;
    use types::get_speedtest_size_config;
    use utils::{calculate_stdev, parse_ping_ms};

    #[test]
    fn test_speedtest_state_new() {
        let state = SpeedtestState::new();
        assert!(!state.is_running.load(Ordering::Relaxed));
        assert!(!state.iperf_running.load(Ordering::Relaxed));
        assert!(!state.cancel_event.load(Ordering::Relaxed));
    }

    #[test]
    fn test_resolve_server_target_belwue() {
        let res = resolve_server_target("BelWü (DE)");
        assert!(res.is_some());
        let (cfg, target) = res.unwrap();
        assert_eq!(target.ping_host, "speedtest.belwue.net");
        assert!(!target.is_ookla);
        assert_eq!(cfg.ping_host, "speedtest.belwue.net");
    }

    #[test]
    fn test_resolve_server_target_tele2() {
        let res = resolve_server_target("Tele2 (NL)");
        assert!(res.is_some());
        let (cfg, target) = res.unwrap();
        assert_eq!(target.ping_host, "speedtest.tele2.net");
        assert!(!target.is_ookla);
        assert_eq!(cfg.ping_host, "speedtest.tele2.net");
    }

    #[test]
    fn test_resolve_server_target_ookla() {
        let res = resolve_server_target("Ookla Speedtest");
        assert!(res.is_some());
        let (_cfg, target) = res.unwrap();
        assert_eq!(target.ping_host, "speedtest.net");
        assert!(target.is_ookla);
    }

    #[test]
    fn test_resolve_server_target_invalid() {
        let res = resolve_server_target("Unknown Server");
        assert!(res.is_none());
    }

    #[test]
    fn test_parse_ping_ms() {
        assert_eq!(parse_ping_ms("Antwort von 1.1.1.1: Zeit=12ms"), Some(12.0));
        assert_eq!(parse_ping_ms("Reply from 8.8.8.8: time=45.2ms"), Some(45.2));
        assert_eq!(parse_ping_ms("Zeit<1ms TTL=128"), Some(1.0));
        assert_eq!(parse_ping_ms("Zeitüberschreitung der Anforderung."), None);
    }

    #[test]
    fn test_calculate_stdev_custom() {
        let data = vec![10.0, 12.0, 14.0, 16.0, 18.0];
        let mean = 14.0;
        let stdev = calculate_stdev(&data, mean);
        assert!((stdev - 3.16227).abs() < 0.001);

        assert_eq!(calculate_stdev(&[10.0], 10.0), 0.0);
        assert_eq!(calculate_stdev(&[], 0.0), 0.0);
    }

    #[test]
    fn test_speedtest_size_config() {
        let (cfg_ref, _) = resolve_server_target("BelWü (DE)").unwrap();

        let cfg10 = get_speedtest_size_config(cfg_ref, "10 MB");
        assert_eq!(cfg10.file_key, "10M");
        assert_eq!(cfg10.target_bytes, 10 * 1024 * 1024);

        let cfg500 = get_speedtest_size_config(cfg_ref, "500 MB");
        assert_eq!(cfg500.file_key, "1G");
        assert_eq!(cfg500.target_bytes, 500 * 1024 * 1024);

        let cfg1g = get_speedtest_size_config(cfg_ref, "1 GB");
        assert_eq!(cfg1g.file_key, "1G");
        assert_eq!(cfg1g.target_bytes, 1000 * 1024 * 1024);

        let cfg_default = get_speedtest_size_config(cfg_ref, "Unknown");
        assert_eq!(cfg_default.file_key, "100M");
        assert_eq!(cfg_default.target_bytes, 100 * 1024 * 1024);
    }

    #[test]
    fn test_build_iperf_args_client_v3() {
        let params = IperfParams {
            mode: "client".to_string(),
            host: "192.168.1.100".to_string(),
            port: "5201".to_string(),
            protocol: "tcp".to_string(),
            duration: "15".to_string(),
            parallel: "4".to_string(),
            buffer: "".to_string(),
            bandwidth: "".to_string(),
            reverse: true,
            bidir: false,
            json_out: true,
            omit: "2".to_string(),
            version: "3".to_string(),
        };

        let args = build_iperf_args(&params);
        assert!(args.contains(&"-c".to_string()));
        assert!(args.contains(&"192.168.1.100".to_string()));
        assert!(args.contains(&"-p".to_string()));
        assert!(args.contains(&"5201".to_string()));
        assert!(args.contains(&"-t".to_string()));
        assert!(args.contains(&"15".to_string()));
        assert!(args.contains(&"-P".to_string()));
        assert!(args.contains(&"4".to_string()));
        assert!(args.contains(&"-R".to_string()));
        assert!(args.contains(&"-J".to_string()));
        assert!(args.contains(&"-O".to_string()));
        assert!(args.contains(&"2".to_string()));
    }

    #[test]
    fn test_build_iperf_args_client_v2() {
        let params = IperfParams {
            mode: "client".to_string(),
            host: "10.0.0.1".to_string(),
            port: "5001".to_string(),
            protocol: "udp".to_string(),
            duration: "10".to_string(),
            parallel: "2".to_string(),
            buffer: "128k".to_string(),
            bandwidth: "100".to_string(),
            reverse: true,
            bidir: false,
            json_out: false,
            omit: "0".to_string(),
            version: "2".to_string(),
        };

        let args = build_iperf_args(&params);
        assert!(args.contains(&"-c".to_string()));
        assert!(args.contains(&"10.0.0.1".to_string()));
        assert!(args.contains(&"-u".to_string()));
        assert!(args.contains(&"-b".to_string()));
        assert!(args.contains(&"100M".to_string()));
        assert!(args.contains(&"-l".to_string()));
        assert!(args.contains(&"128k".to_string()));
        assert!(args.contains(&"-d".to_string()));
    }
}
