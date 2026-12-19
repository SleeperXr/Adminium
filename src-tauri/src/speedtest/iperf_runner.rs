use super::types::{IperfParams, SpeedtestState};
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State};

pub fn check_iperf_installed(app: AppHandle, version: String) -> bool {
    get_iperf_exe_path(Some(&app), &version).is_some()
}

pub fn get_iperf_exe_path(app: Option<&AppHandle>, version: &str) -> Option<std::path::PathBuf> {
    let tools_dir = crate::portable::get_portable_tools_dir();
    let exe_name = format!("iperf{}.exe", version);

    let local_path = tools_dir.join(&exe_name);
    if local_path.exists() {
        return Some(local_path);
    }

    if let Some(app_handle) = app {
        if let Ok(resource_dir) = app_handle.path().resource_dir() {
            let res_path = resource_dir.join("tools").join(&exe_name);
            if res_path.exists() {
                return Some(res_path);
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join(&exe_name);
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

pub fn build_iperf_common_args(params: &IperfParams, args: &mut Vec<String>) {
    if params.mode == "client" {
        args.push("-c".to_string());
        args.push(params.host.clone());
    } else {
        args.push("-s".to_string());
    }

    args.push("-p".to_string());
    args.push(params.port.clone());
    args.push("-f".to_string());
    args.push("m".to_string());

    if params.protocol == "udp" {
        args.push("-u".to_string());
        if !params.bandwidth.is_empty() && params.bandwidth != "0" {
            args.push("-b".to_string());
            args.push(format!("{}M", params.bandwidth));
        }
    }

    if !params.duration.is_empty() && params.duration != "10" {
        args.push("-t".to_string());
        args.push(params.duration.clone());
    }

    if params.json_out {
        args.push("-J".to_string());
    }
}

pub fn build_iperf_v3_args(params: &IperfParams, args: &mut Vec<String>) {
    if !params.parallel.is_empty() && params.parallel != "1" {
        args.push("-P".to_string());
        args.push(params.parallel.clone());
    }

    if params.mode == "client" && params.reverse {
        args.push("-R".to_string());
    }

    if !params.omit.is_empty() && params.omit != "0" {
        args.push("-O".to_string());
        args.push(params.omit.clone());
    }
}

pub fn build_iperf_v2_args(params: &IperfParams, args: &mut Vec<String>) {
    if !params.parallel.is_empty() && params.parallel != "1" {
        args.push("-P".to_string());
        args.push(params.parallel.clone());
    }

    if !params.buffer.is_empty() {
        args.push("-l".to_string());
        args.push(params.buffer.clone());
    }

    if params.mode == "client" && params.reverse {
        args.push("-d".to_string());
    }
}

pub fn build_iperf_args(params: &IperfParams) -> Vec<String> {
    let mut args = Vec::new();
    build_iperf_common_args(params, &mut args);

    if params.version == "3" {
        build_iperf_v3_args(params, &mut args);
    } else {
        build_iperf_v2_args(params, &mut args);
    }

    args
}

pub async fn run_iperf_execution(
    app: AppHandle,
    state: State<'_, SpeedtestState>,
    params: IperfParams,
) -> Result<(), String> {
    if state.iperf_running.load(Ordering::Relaxed) {
        return Err("iPerf läuft bereits.".to_string());
    }

    let exe = match get_iperf_exe_path(Some(&app), &params.version) {
        Some(path) => path,
        None => {
            return Err(format!(
                "FEHLER: iperf{}.exe nicht im tools/ Ordner oder im System-Pfad gefunden.",
                params.version
            ))
        }
    };

    state.iperf_running.store(true, Ordering::Relaxed);

    let args = build_iperf_args(&params);

    let mut cmd = std::process::Command::new(&exe);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            state.iperf_running.store(false, Ordering::Relaxed);
            return Err(format!(
                "FEHLER beim Spawnen von iPerf{}: {}",
                params.version, e
            ));
        }
    };

    let stdout = child.stdout.take().ok_or("Failed to open iperf stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to open iperf stderr")?;

    {
        let mut proc_guard = state
            .active_processes
            .lock()
            .map_err(|e| format!("active_processes Mutex poisoned: {}", e))?;
        proc_guard.insert("iperf".to_string(), child);
    }

    let app_handle = app.clone();
    let is_running_iperf = Arc::clone(&state.iperf_running);
    let active_proc_mutex = Arc::clone(&state.active_processes);

    tokio::task::spawn_blocking(move || {
        use std::io::{BufRead, BufReader};

        let reader = BufReader::new(stdout);
        for l in reader.lines().map_while(Result::ok) {
            let _ = app_handle.emit("iperf-line", l.trim_end().to_string());
        }

        let err_reader = BufReader::new(stderr);
        for l in err_reader.lines().map_while(Result::ok) {
            let _ = app_handle.emit("iperf-line", format!("Error: {}", l.trim_end()));
        }

        if let Ok(mut proc_guard) = active_proc_mutex.lock() {
            if let Some(mut child) = proc_guard.remove("iperf") {
                let _ = child.wait();
            }
        }

        is_running_iperf.store(false, Ordering::Relaxed);
        let _ = app_handle.emit("iperf-finished", ());
    });

    Ok(())
}
