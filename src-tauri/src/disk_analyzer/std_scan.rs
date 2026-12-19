use super::types::{ScanBackend, TempNode};
use super::utils::{
    get_allocated_size, get_cluster_size, get_extension_from_name, get_file_index, get_link_target,
    is_cloud_placeholder, logical_to_allocated, parse_mtime,
};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub struct FilesystemBackend;

impl ScanBackend for FilesystemBackend {
    fn name(&self) -> &str {
        "Filesystem"
    }

    fn scan(
        &self,
        root_path: &str,
        aborted: Arc<AtomicBool>,
        progress: &mut dyn FnMut(u64),
    ) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
        filesystem_scan(root_path, &aborted, progress)
    }
}

pub fn scan_single_entry(
    entry: &std::fs::DirEntry,
    dir_path: &str,
    parent_idx: usize,
    cluster_size: u64,
    temp_nodes: &mut Vec<TempNode>,
    path_to_index: &mut HashMap<String, usize>,
    stack: &mut Vec<(String, usize)>,
) {
    let path = entry.path();
    let name = entry.file_name().to_string_lossy().into_owned();
    let child_path = if dir_path.ends_with('\\') || dir_path.ends_with('/') {
        format!("{}{}", dir_path, name)
    } else {
        format!("{}\\{}", dir_path, name)
    };

    let Ok(sym_meta) = entry.metadata() else {
        return;
    };
    let file_type = sym_meta.file_type();
    let is_symlink = file_type.is_symlink();
    let is_dir = file_type.is_dir() && !is_symlink;
    let is_junction = is_symlink && is_dir;

    let link_target = if is_symlink {
        get_link_target(&path)
    } else {
        None
    };

    let (size, allocated_size, mtime) = if is_dir {
        (0, 0, 0.0)
    } else {
        let logical = sym_meta.len();
        let alloc = if is_cloud_placeholder(file_attributes(&sym_meta)) {
            // Nur-online-Dateien belegen lokal (fast) nichts; Abfrage hydriert nicht.
            get_allocated_size(&child_path)
        } else {
            logical_to_allocated(logical, cluster_size)
        };
        let mtime_str = sym_meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64().to_string())
            .unwrap_or_default();
        (logical, alloc, parse_mtime(&mtime_str))
    };

    let extension = if is_dir {
        String::new()
    } else {
        get_extension_from_name(&name)
    };

    let file_index = get_file_index(&child_path, &sym_meta);

    let child_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name,
        path: child_path.clone(),
        is_dir,
        size,
        children_indices: Vec::new(),
        extension,
        mtime,
        item_count: 0,
        dir_count: 0,
        files_count: 0,
        folders_count: 0,
        allocated_size,
        file_index,
        is_hardlink_duplicate: false,
        is_virtual: false,
        is_junction,
        is_symlink,
        link_target,
        parent_idx,
    });

    temp_nodes[parent_idx].children_indices.push(child_idx);

    if is_dir && !is_junction {
        path_to_index.insert(child_path.to_lowercase(), child_idx);
        stack.push((child_path, child_idx));
    }
}

#[cfg(target_os = "windows")]
fn file_attributes(meta: &std::fs::Metadata) -> u32 {
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes()
}

#[cfg(not(target_os = "windows"))]
fn file_attributes(_meta: &std::fs::Metadata) -> u32 {
    0
}

pub fn filesystem_scan(
    root_path: &str,
    aborted: &Arc<AtomicBool>,
    progress: &mut dyn FnMut(u64),
) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
    let search_path = if root_path.ends_with('\\') || root_path.ends_with('/') {
        root_path.to_string()
    } else {
        format!("{}\\", root_path)
    };
    let root_path_lower = search_path
        .trim_end_matches('\\')
        .trim_end_matches('/')
        .to_lowercase();
    let cluster_size = get_cluster_size(&search_path);

    let mut temp_nodes: Vec<TempNode> = Vec::with_capacity(500_000);
    let mut path_to_index: HashMap<String, usize> = HashMap::with_capacity(500_000);

    let root_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name: Path::new(&search_path)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| search_path.clone()),
        path: search_path.clone(),
        is_dir: true,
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
        parent_idx: root_idx,
    });
    path_to_index.insert(root_path_lower, root_idx);

    let mut stack: Vec<(String, usize)> = Vec::with_capacity(1024);
    stack.push((search_path, root_idx));

    let mut count: u64 = 0;

    while let Some((dir_path, parent_idx)) = stack.pop() {
        if aborted.load(Ordering::Relaxed) {
            return None;
        }

        let Ok(read_dir) = std::fs::read_dir(&dir_path) else {
            continue;
        };
        for entry in read_dir.flatten() {
            if aborted.load(Ordering::Relaxed) {
                return None;
            }

            scan_single_entry(
                &entry,
                &dir_path,
                parent_idx,
                cluster_size,
                &mut temp_nodes,
                &mut path_to_index,
                &mut stack,
            );

            count += 1;
            if count % 50_000 == 0 {
                progress(count);
            }
        }
    }

    progress(count);
    Some((temp_nodes, path_to_index))
}
