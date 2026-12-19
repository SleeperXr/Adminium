use super::types::{NetworkState, PingParams, TracerouteParams};
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[tauri::command]
pub async fn start_ping_tool(
    app: AppHandle,
    state: State<'_, NetworkState>,
    params: PingParams,
) -> Result<(), String> {
    let target = params.host;
    let count = params
        .count
        .and_then(|c| c.parse::<u32>().ok())
        .unwrap_or(4);
    let timeout = params
        .timeout
        .and_then(|t| t.parse::<u32>().ok())
        .unwrap_or(1000);
    let buffer_size = params
        .buffer_size
        .and_then(|b| b.parse::<u32>().ok())
        .unwrap_or(32);
    let ttl = params
        .ttl
        .and_then(|t| t.parse::<u32>().ok())
        .unwrap_or(128)
        .clamp(1, 255);

    {
        let mut processes = state.active_processes.lock().await;
        if let Some(mut child) = processes.remove("ping") {
            let _ = child.kill();
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut args = Vec::new();

        if params.ipv4.unwrap_or(false) {
            args.push("-4".to_string());
        } else if params.ipv6.unwrap_or(false) {
            args.push("-6".to_string());
        }

        if params.resolve_names.unwrap_or(false) {
            args.push("-a".to_string());
        }

        if params.continuous.unwrap_or(false) {
            args.push("-t".to_string());
        } else {
            args.push("-n".to_string());
            args.push(count.to_string());
        }

        args.push("-w".to_string());
        args.push(timeout.to_string());
        args.push("-l".to_string());
        args.push(buffer_size.to_string());
        args.push("-i".to_string());
        args.push(ttl.to_string());
        args.push(target.clone());

        let mut child = std::process::Command::new("ping.exe")
            .args(&args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("Failed to spawn ping: {}", e))?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to capture ping stdout".to_string())?;

        {
            let mut processes = state.active_processes.lock().await;
            processes.insert("ping".to_string(), child);
        }

        let app_handle = app.clone();
        tokio::task::spawn_blocking(move || {
            use std::io::{BufRead, BufReader};
            let reader = BufReader::new(stdout);
            for line_bytes in reader.split(b'\n').flatten() {
                let line_str = crate::portable::decode_oem_to_utf8(&line_bytes);
                let line_str = line_str.trim_end();
                let _ = app_handle.emit("ping-line", line_str.to_string());
            }
            let _ = app_handle.emit("ping-line", "--- Fertig ---".to_string());
            let _ = app_handle.emit("ping-finished", ());
        });
    }

    Ok(())
}

#[tauri::command]
pub async fn stop_ping_tool(state: State<'_, NetworkState>) -> Result<(), String> {
    let mut processes = state.active_processes.lock().await;
    if let Some(mut child) = processes.remove("ping") {
        let _ = child.kill();
    }
    Ok(())
}

#[tauri::command]
pub async fn start_traceroute_tool(
    app: AppHandle,
    state: State<'_, NetworkState>,
    params: TracerouteParams,
) -> Result<(), String> {
    let target = params.host;
    let max_hops = params
        .max_hops
        .and_then(|h| h.parse::<u32>().ok())
        .unwrap_or(30)
        .clamp(1, 255);
    let timeout = params
        .timeout
        .and_then(|t| t.parse::<u32>().ok())
        .unwrap_or(3000);
    let no_resolve = !params.resolve_names.unwrap_or(true);

    {
        let mut processes = state.active_processes.lock().await;
        if let Some(mut child) = processes.remove("traceroute") {
            let _ = child.kill();
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut args = Vec::new();
        if params.ipv4.unwrap_or(false) {
            args.push("-4".to_string());
        } else if params.ipv6.unwrap_or(false) {
            args.push("-6".to_string());
        }
        args.push("-h".to_string());
        args.push(max_hops.to_string());
        args.push("-w".to_string());
        args.push(timeout.to_string());
        if no_resolve {
            args.push("-d".to_string());
        }
        args.push(target);

        let mut child = std::process::Command::new("tracert.exe")
            .args(&args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("Failed to spawn traceroute: {}", e))?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to capture traceroute stdout".to_string())?;

        {
            let mut processes = state.active_processes.lock().await;
            processes.insert("traceroute".to_string(), child);
        }

        let app_handle = app.clone();
        tokio::task::spawn_blocking(move || {
            use std::io::{BufRead, BufReader};
            let reader = BufReader::new(stdout);
            for line_bytes in reader.split(b'\n').flatten() {
                let line_str = crate::portable::decode_oem_to_utf8(&line_bytes);
                let line_str = line_str.trim_end();
                let _ = app_handle.emit("traceroute-line", line_str.to_string());
            }
            let _ = app_handle.emit("traceroute-line", "--- Traceroute beendet ---".to_string());
            let _ = app_handle.emit("traceroute-finished", ());
        });
    }

    Ok(())
}

#[tauri::command]
pub async fn stop_traceroute_tool(state: State<'_, NetworkState>) -> Result<(), String> {
    let mut processes = state.active_processes.lock().await;
    if let Some(mut child) = processes.remove("traceroute") {
        let _ = child.kill();
    }
    Ok(())
}
