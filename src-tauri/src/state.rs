//! # Application Global State & Shared Data Models
//!
//! Encapsulates thread-safe application state container (`AppState`), tracking CPU metrics,
//! disk analyzer caches, and disk/network IO metrics.

use crate::disk_analyzer;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::AtomicU64;
use std::sync::Mutex;
use std::time::Instant;

#[derive(Default)]
pub struct CpuTracker {
    pub last_idle_time: u64,
    pub last_kernel_time: u64,
    pub last_user_time: u64,
}

pub struct AppState {
    pub cpu_tracker: Mutex<CpuTracker>,
    pub scanner: disk_analyzer::DiskScanner,
    pub temp_nodes: Mutex<Vec<disk_analyzer::TempNode>>,
    pub path_to_index: Mutex<HashMap<String, usize>>,
    pub last_disk_read: AtomicU64,
    pub last_disk_write: AtomicU64,
    pub last_disk_time: Mutex<Instant>,
    pub last_disk_devices: Mutex<HashMap<u32, (u64, u64, Instant)>>,
    pub last_net_recv: AtomicU64,
    pub last_net_send: AtomicU64,
    pub last_net_time: Mutex<Instant>,
    pub last_net_devices: Mutex<HashMap<String, (u64, u64, Instant)>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            cpu_tracker: Mutex::new(CpuTracker::default()),
            scanner: disk_analyzer::DiskScanner::new(),
            temp_nodes: Mutex::new(Vec::new()),
            path_to_index: Mutex::new(HashMap::new()),
            last_disk_read: AtomicU64::new(0),
            last_disk_write: AtomicU64::new(0),
            last_disk_time: Mutex::new(Instant::now()),
            last_disk_devices: Mutex::new(HashMap::new()),
            last_net_recv: AtomicU64::new(0),
            last_net_send: AtomicU64::new(0),
            last_net_time: Mutex::new(Instant::now()),
            last_net_devices: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Serialize, Debug, Clone)]
pub struct DriveInfo {
    pub path: String,
    pub total: u64,
    pub used: u64,
    pub free: u64,
}

#[derive(Serialize, Clone)]
pub(crate) struct ScanResponse {
    pub root: disk_analyzer::ScanNode,
    pub top_files: Vec<disk_analyzer::ScanNode>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_app_state_default() {
        let state = AppState::default();
        let nodes = state.temp_nodes.lock().unwrap();
        assert!(nodes.is_empty());
        let index = state.path_to_index.lock().unwrap();
        assert!(index.is_empty());
    }

    #[test]
    fn test_drive_info_serialization() {
        let drive = DriveInfo {
            path: "C:\\".to_string(),
            total: 100_000,
            used: 40_000,
            free: 60_000,
        };
        let json = serde_json::to_string(&drive).unwrap();
        assert!(json.contains("\"path\":\"C:\\\\\""));
        assert!(json.contains("\"total\":100000"));
    }
}
