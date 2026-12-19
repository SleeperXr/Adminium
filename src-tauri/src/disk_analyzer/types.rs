use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScanNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub children: Vec<ScanNode>,
    pub extension: String,
    pub item_count: u64,    // Total files inside (recursively)
    pub dir_count: u64,     // Total folders inside (recursively)
    pub files_count: u64,   // Immediate files count
    pub folders_count: u64, // Immediate folders count
    pub mtime: f64,         // Modification time (Unix epoch seconds)

    pub allocated_size: u64,
    pub is_hardlink_duplicate: bool,
    pub is_virtual: bool,
    pub is_junction: bool,
    pub is_symlink: bool,
    pub link_target: Option<String>,
}

impl ScanNode {
    #[allow(dead_code)]
    pub fn new(
        name: String,
        path: String,
        is_dir: bool,
        size: u64,
        extension: String,
        mtime: f64,
    ) -> Self {
        Self {
            name,
            path,
            is_dir,
            size,
            children: Vec::new(),
            extension,
            item_count: 0,
            dir_count: 0,
            files_count: 0,
            folders_count: 0,
            mtime,
            allocated_size: size,
            is_hardlink_duplicate: false,
            is_virtual: false,
            is_junction: false,
            is_symlink: false,
            link_target: None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct TempNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub children_indices: Vec<usize>,
    pub extension: String,
    pub mtime: f64,
    pub item_count: u64,
    pub dir_count: u64,
    pub files_count: u64,
    pub folders_count: u64,

    pub allocated_size: u64,
    pub file_index: Option<u64>,
    pub is_hardlink_duplicate: bool,
    pub is_virtual: bool,
    pub is_junction: bool,
    pub is_symlink: bool,
    pub link_target: Option<String>,
    #[allow(dead_code)]
    pub parent_idx: usize,
}

impl Default for TempNode {
    fn default() -> Self {
        Self {
            name: String::new(),
            path: String::new(),
            is_dir: false,
            size: 0,
            children_indices: Vec::new(),
            extension: String::new(),
            mtime: 0.0,
            item_count: 0,
            dir_count: 0,
            files_count: 0,
            folders_count: 0,
            allocated_size: 0,
            file_index: None,
            is_hardlink_duplicate: false,
            is_virtual: false,
            is_junction: false,
            is_symlink: false,
            link_target: None,
            parent_idx: 0,
        }
    }
}

impl TempNode {
    #[allow(dead_code)]
    pub fn new(name: String, path: String, is_dir: bool, parent_idx: usize) -> Self {
        Self {
            parent_idx,
            name,
            path,
            is_dir,
            ..Default::default()
        }
    }
}

pub trait ScanBackend: Send + Sync {
    #[allow(dead_code)]
    fn name(&self) -> &str;
    fn scan(
        &self,
        root_path: &str,
        aborted: Arc<AtomicBool>,
        progress: &mut dyn FnMut(u64),
    ) -> Option<(Vec<TempNode>, HashMap<String, usize>)>;
}

#[allow(dead_code)]
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DiskAnalysisResult {
    pub root: ScanNode,
    pub backend_used: String,
    pub scan_duration_secs: f64,
}

#[derive(Debug, Clone)]
pub struct RawRecord {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub allocated_size: u64,
    pub mtime: f64,
    pub is_reparse: bool,
}

#[derive(Debug, Clone)]
pub struct MftRun {
    pub lcn: i64,
    pub length: u64,
}

#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct NtfsBootParams {
    pub bytes_per_sector: u64,
    pub sectors_per_cluster: u64,
    pub cluster_size: u64,
    pub record_size: usize,
    pub mft_start_lcn: i64,
}
