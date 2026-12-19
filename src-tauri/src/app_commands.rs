//! Application-level IPC commands (drive enumeration, disk scanning, window control, telemetry).

use crate::disk_analyzer;
use crate::state::{AppState, DriveInfo, ScanResponse};
use std::path::Path;
use tauri::State;
use tauri::{Emitter, Manager};

#[tauri::command]
pub fn get_drives() -> Vec<DriveInfo> {
    let mut drives = Vec::new();
    #[cfg(target_os = "windows")]
    {
        for c in b'A'..=b'Z' {
            let drive = format!("{}:\\", c as char);
            let path = Path::new(&drive);
            if path.exists() {
                match fs2_disk_space(&drive) {
                    Some((total, free)) => {
                        drives.push(DriveInfo {
                            path: drive,
                            total,
                            used: total.saturating_sub(free),
                            free,
                        });
                    }
                    None => {
                        drives.push(DriveInfo {
                            path: drive,
                            total: 0,
                            used: 0,
                            free: 0,
                        });
                    }
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        drives.push(DriveInfo {
            path: "/".to_string(),
            total: 100 * 1024 * 1024 * 1024,
            used: 50 * 1024 * 1024 * 1024,
            free: 50 * 1024 * 1024 * 1024,
        });
    }
    drives
}

#[cfg(target_os = "windows")]
pub fn fs2_disk_space(path: &str) -> Option<(u64, u64)> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    let wide: Vec<u16> = OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut free_bytes_available: u64 = 0;
    let mut total_bytes: u64 = 0;
    let mut total_free_bytes: u64 = 0;

    let result = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_bytes_available,
            &mut total_bytes,
            &mut total_free_bytes,
        )
    };

    if result != 0 {
        Some((total_bytes, total_free_bytes))
    } else {
        None
    }
}

pub fn convert_to_scan_node(temp: &disk_analyzer::TempNode) -> disk_analyzer::ScanNode {
    disk_analyzer::ScanNode {
        name: temp.name.clone(),
        path: temp.path.clone(),
        is_dir: temp.is_dir,
        size: temp.size,
        children: Vec::new(),
        extension: temp.extension.clone(),
        item_count: temp.item_count,
        dir_count: temp.dir_count,
        files_count: temp.files_count,
        folders_count: temp.folders_count,
        mtime: temp.mtime,
        allocated_size: temp.allocated_size,
        is_hardlink_duplicate: temp.is_hardlink_duplicate,
        is_virtual: temp.is_virtual,
        is_junction: temp.is_junction,
        is_symlink: temp.is_symlink,
        link_target: temp.link_target.clone(),
    }
}

pub fn get_root_node_with_children(nodes: &[disk_analyzer::TempNode]) -> disk_analyzer::ScanNode {
    let mut root = convert_to_scan_node(&nodes[0]);
    for &child_idx in &nodes[0].children_indices {
        let child_temp = &nodes[child_idx];
        root.children.push(convert_to_scan_node(child_temp));
    }
    root
}

pub fn get_top_files(nodes: &[disk_analyzer::TempNode]) -> Vec<disk_analyzer::ScanNode> {
    let mut files: Vec<&disk_analyzer::TempNode> = nodes.iter().filter(|n| !n.is_dir).collect();

    // Nach tatsächlich belegtem Speicher sortieren, damit OneDrive-Platzhalter
    // ("Nur online verfügbar") die Liste nicht verfälschen.
    files.sort_by_key(|n| std::cmp::Reverse((n.allocated_size, n.size)));

    files
        .into_iter()
        .take(50)
        .map(convert_to_scan_node)
        .collect()
}

#[tauri::command]
pub fn start_scan(
    app: tauri::AppHandle,
    path: String,
    method: Option<String>,
) -> Result<(), String> {
    println!(
        "start_scan: spawning scan thread for path: {}, method: {:?}",
        path, method
    );

    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let app_emit = app.clone();

        let last_emit = std::sync::Arc::new(std::sync::Mutex::new(std::time::Instant::now()));
        let progress_cb = move |count| {
            if let Ok(mut last) = last_emit.lock() {
                if last.elapsed() >= std::time::Duration::from_millis(100) {
                    *last = std::time::Instant::now();
                    let _ = app_emit.emit("scan-progress", count);
                }
            }
        };

        match state.scanner.scan(&path, method.as_deref(), progress_cb) {
            Some((temp_nodes, path_to_index)) => {
                let root_with_children = get_root_node_with_children(&temp_nodes);
                let top_files = get_top_files(&temp_nodes);

                let response = ScanResponse {
                    root: root_with_children,
                    top_files,
                };

                if let Ok(mut t_nodes) = state.temp_nodes.lock() {
                    *t_nodes = temp_nodes;
                }
                if let Ok(mut p_index) = state.path_to_index.lock() {
                    *p_index = path_to_index;
                }

                let _ = app.emit("scan-finished", response);
            }
            None => {
                let _ = app.emit(
                    "scan-failed",
                    "Scan abgebrochen oder fehlgeschlagen".to_string(),
                );
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn get_children(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<disk_analyzer::ScanNode>, String> {
    let path_to_index = state.path_to_index.lock().map_err(|e| e.to_string())?;
    let temp_nodes = state.temp_nodes.lock().map_err(|e| e.to_string())?;

    let clean_path = path.trim_end_matches('\\').to_lowercase();
    if let Some(&idx) = path_to_index.get(&clean_path) {
        let parent_temp = &temp_nodes[idx];
        let mut children = Vec::new();
        for &child_idx in &parent_temp.children_indices {
            let child_temp = &nodes_at_index(&temp_nodes, child_idx);
            children.push(convert_to_scan_node(child_temp));
        }

        children.sort_by(|a, b| match (a.is_dir, b.is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => b.size.cmp(&a.size),
        });

        return Ok(children);
    }
    Err("Ordner wurde nicht im Scan-Ergebnis gefunden".to_string())
}

#[inline]
fn nodes_at_index(nodes: &[disk_analyzer::TempNode], idx: usize) -> &disk_analyzer::TempNode {
    &nodes[idx]
}

#[tauri::command]
pub fn abort_scan(state: State<'_, AppState>) -> Result<(), String> {
    state.scanner.abort();
    Ok(())
}

#[tauri::command]
pub fn log_perf(tag: String, duration_ms: f64, extra: Option<String>) {
    if let Some(details) = extra {
        println!("[PERF] {}: {:.2}ms ({})", tag, duration_ms, details);
    } else {
        println!("[PERF] {}: {:.2}ms", tag, duration_ms);
    }
}

#[tauri::command]
pub fn search_scan_results(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<disk_analyzer::ScanNode>, String> {
    let query_lc = query.trim().to_lowercase();
    if query_lc.is_empty() {
        return Ok(Vec::new());
    }

    let temp_nodes = state.temp_nodes.lock().map_err(|e| e.to_string())?;
    let mut matches: Vec<disk_analyzer::ScanNode> = temp_nodes
        .iter()
        .filter(|n| n.name.to_lowercase().contains(&query_lc))
        .map(convert_to_scan_node)
        .collect();

    matches.sort_by_key(|n| std::cmp::Reverse(n.size));
    matches.truncate(100);
    Ok(matches)
}

#[tauri::command]
pub fn get_node_by_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<disk_analyzer::ScanNode, String> {
    let path_to_index = state.path_to_index.lock().map_err(|e| e.to_string())?;
    let temp_nodes = state.temp_nodes.lock().map_err(|e| e.to_string())?;

    let clean_path = path.trim_end_matches('\\').to_lowercase();
    if let Some(&idx) = path_to_index.get(&clean_path) {
        let mut node = convert_to_scan_node(&temp_nodes[idx]);
        for &child_idx in &temp_nodes[idx].children_indices {
            node.children
                .push(convert_to_scan_node(&temp_nodes[child_idx]));
        }
        return Ok(node);
    }
    Err("Ordner wurde nicht im Scan-Ergebnis gefunden".to_string())
}

#[tauri::command]
pub fn open_in_explorer(path: String, is_dir: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        let clean_path = path.replace('/', "\\");
        let mut cmd = Command::new("explorer.exe");
        if is_dir {
            cmd.arg(&clean_path);
        } else {
            cmd.arg("/select,");
            cmd.arg(&clean_path);
        }

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        let _ = cmd.spawn();
    }
    Ok(())
}

#[tauri::command]
pub fn hide_window(window: tauri::Window) -> Result<(), String> {
    window.hide().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn show_window(window: tauri::Window) -> Result<(), String> {
    println!("show_window: revealing window to user!");
    let _ = window.unminimize();
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

async fn find_first_mig_size(dir: &std::path::Path) -> Option<u64> {
    let candidate_paths = [
        dir.join("USMT.MIG"),
        dir.join("USMT").join("USMT.MIG"),
        dir.join("USMT").join("USMT").join("USMT.MIG"),
    ];

    for candidate in &candidate_paths {
        if candidate.exists() {
            if let Ok(meta) = tokio::fs::metadata(candidate).await {
                return Some(meta.len());
            }
        }
    }

    if let Ok(mut entries) = tokio::fs::read_dir(dir).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let entry_path = entry.path();
            let is_mig = entry_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("mig"))
                .unwrap_or(false);

            if is_mig {
                if let Ok(meta) = entry.metadata().await {
                    return Some(meta.len());
                }
            }
        }
    }

    None
}

/// Returns the size in bytes of a file or scans a folder for USMT.MIG size.
#[tauri::command]
pub async fn get_path_size_bytes(path: String) -> Result<u64, String> {
    let p = std::path::Path::new(&path);
    if p.is_file() {
        let meta = tokio::fs::metadata(p).await.map_err(|e| e.to_string())?;
        return Ok(meta.len());
    }

    if p.is_dir() {
        if let Some(size) = find_first_mig_size(p).await {
            return Ok(size);
        }
    }

    Ok(0)
}
