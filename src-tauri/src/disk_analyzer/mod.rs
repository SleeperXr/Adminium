pub mod jwalk;
pub mod mft;
pub mod std_scan;
pub mod types;
pub mod utils;

pub use jwalk::JwalkBackend;
pub use mft::MftBackend;
pub use std_scan::FilesystemBackend;
pub use types::{ScanBackend, ScanNode, TempNode};
pub use utils::{
    add_size_delta_to_ancestors, aggregate_sizes, deduplicate_hardlinks, get_allocated_size,
    get_extension_from_name, get_file_index, get_link_target, group_root_files, is_ntfs_volume,
    logical_to_allocated, FileIdBothDirInformation,
};

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub struct DiskScanner {
    pub aborted: Arc<AtomicBool>,
    backends: Vec<Box<dyn ScanBackend>>,
}

impl Default for DiskScanner {
    fn default() -> Self {
        Self::new()
    }
}

impl DiskScanner {
    pub fn new() -> Self {
        Self {
            aborted: Arc::new(AtomicBool::new(false)),
            backends: vec![
                Box::new(MftBackend),
                Box::new(JwalkBackend),
                Box::new(FilesystemBackend),
            ],
        }
    }

    pub fn abort(&self) {
        self.aborted.store(true, Ordering::SeqCst);
    }

    fn select_backends_to_try<'a>(
        backends: &'a [Box<dyn ScanBackend>],
        method: &str,
        can_try_mft: bool,
    ) -> Vec<&'a dyn ScanBackend> {
        match method {
            "mft" => {
                if can_try_mft {
                    vec![backends[0].as_ref()]
                } else {
                    vec![]
                }
            }
            "jwalk" => vec![backends[1].as_ref()],
            "filesystem" => vec![backends[2].as_ref()],
            _ => {
                let mut list: Vec<&'a dyn ScanBackend> = Vec::new();
                if can_try_mft {
                    list.push(backends[0].as_ref());
                }
                list.push(backends[1].as_ref());
                list.push(backends[2].as_ref());
                list
            }
        }
    }

    pub fn scan<F>(
        &self,
        root_path: &str,
        method: Option<&str>,
        mut progress_callback: F,
    ) -> Option<(Vec<TempNode>, HashMap<String, usize>)>
    where
        F: FnMut(u64) + Send + Sync + 'static,
    {
        self.aborted.store(false, Ordering::SeqCst);

        let is_ntfs = is_ntfs_volume(root_path);
        let is_admin = {
            #[cfg(target_os = "windows")]
            {
                crate::system_info::is_admin()
            }
            #[cfg(not(target_os = "windows"))]
            {
                false
            }
        };

        let method_str = method.unwrap_or("auto").to_lowercase();
        let candidates =
            Self::select_backends_to_try(&self.backends, &method_str, is_admin && is_ntfs);

        let mut scan_result = None;
        for backend in candidates {
            if let Some(res) = backend.scan(root_path, self.aborted.clone(), &mut progress_callback)
            {
                scan_result = Some(res);
                break;
            }
        }

        let (mut temp_nodes, mut path_to_index) = scan_result?;

        let _hardlink_duplicate_count = deduplicate_hardlinks(&mut temp_nodes);

        group_root_files(&mut temp_nodes, &mut path_to_index);

        aggregate_sizes(&mut temp_nodes);

        Some((temp_nodes, path_to_index))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk_analyzer::utils::is_cloud_placeholder;

    fn create_test_node(
        name: &str,
        path: &str,
        is_dir: bool,
        size: u64,
        parent_idx: usize,
    ) -> TempNode {
        TempNode {
            name: name.to_string(),
            path: path.to_string(),
            is_dir,
            size,
            children_indices: Vec::new(),
            extension: if is_dir {
                String::new()
            } else {
                utils::get_extension_from_name(name)
            },
            mtime: 0.0,
            item_count: 0,
            dir_count: 0,
            files_count: 0,
            folders_count: 0,
            allocated_size: size,
            file_index: None,
            is_hardlink_duplicate: false,
            is_virtual: false,
            is_junction: false,
            is_symlink: false,
            link_target: None,
            parent_idx,
        }
    }

    #[test]
    fn test_temp_node_creation() {
        let node = TempNode::new("test".to_string(), "C:\\test".to_string(), true, 0);
        assert_eq!(node.name, "test");
        assert!(node.is_dir);
        assert_eq!(node.parent_idx, 0);
    }

    #[test]
    fn test_logical_to_allocated_boundary() {
        assert_eq!(logical_to_allocated(0, 4096), 0);
        assert_eq!(logical_to_allocated(1, 4096), 4096);
        assert_eq!(logical_to_allocated(4096, 4096), 4096);
        assert_eq!(logical_to_allocated(4097, 4096), 8192);
    }

    #[test]
    fn test_is_cloud_placeholder() {
        assert!(!is_cloud_placeholder(0x20)); // ARCHIVE
        assert!(!is_cloud_placeholder(0x200 | 0x400)); // SPARSE | REPARSE
        assert!(is_cloud_placeholder(0x0040_0000 | 0x400 | 0x200)); // OneDrive online-only
        assert!(is_cloud_placeholder(0x0004_0000));
        assert!(is_cloud_placeholder(0x1000));
    }

    #[test]
    fn test_extract_drive_letter() {
        assert_eq!(
            mft::extract_drive_letter("C:\\Users"),
            Some("C:".to_string())
        );
        assert_eq!(mft::extract_drive_letter("D:\\"), Some("D:".to_string()));
        assert_eq!(mft::extract_drive_letter("relative/path"), None);
    }

    #[test]
    fn filetime_is_converted_to_unix_seconds() {
        assert_eq!(utils::filetime_to_unix_secs(0), 0.0);
        // 2024-01-01T00:00:00Z
        assert_eq!(
            utils::filetime_to_unix_secs(133_485_408_000_000_000),
            1_704_067_200.0
        );
    }

    #[test]
    fn test_group_root_files_single_file_no_grouping() {
        let mut nodes = vec![
            create_test_node("C:\\", "C:\\", true, 0, 0),
            create_test_node("sole_file.txt", "C:\\sole_file.txt", false, 500, 0),
        ];
        nodes[0].children_indices.push(1);

        let mut path_to_index = HashMap::new();
        path_to_index.insert("c:\\".to_string(), 0);
        path_to_index.insert("c:\\sole_file.txt".to_string(), 1);

        group_root_files(&mut nodes, &mut path_to_index);
        assert_eq!(nodes.len(), 2);
    }

    #[test]
    fn test_select_backends_to_try() {
        let scanner = DiskScanner::new();
        let mft_only = DiskScanner::select_backends_to_try(&scanner.backends, "mft", true);
        assert_eq!(mft_only.len(), 1);
        assert_eq!(mft_only[0].name(), "Mft");

        let mft_no_admin = DiskScanner::select_backends_to_try(&scanner.backends, "mft", false);
        assert_eq!(mft_no_admin.len(), 0);

        let auto_admin = DiskScanner::select_backends_to_try(&scanner.backends, "auto", true);
        assert_eq!(auto_admin.len(), 3);

        let auto_non_admin = DiskScanner::select_backends_to_try(&scanner.backends, "auto", false);
        assert_eq!(auto_non_admin.len(), 2);
    }
}
