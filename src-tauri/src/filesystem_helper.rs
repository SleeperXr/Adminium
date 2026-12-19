//! Helper functions for the standard `filesystem_scan` implementation.
//!
//! The original entry‑processing logic lived inline inside `filesystem_scan`.
//! Extracting it into its own module reduces the size of `filesystem_scan`
//! and makes the code easier to test and maintain.

#[cfg(target_os = "windows")]
use crate::disk_analyzer::{
    add_size_delta_to_ancestors, get_allocated_size, get_file_index, get_link_target, TempNode,
};
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

/// Processes a single `std::fs::DirEntry` from the `filesystem_scan` walk.
///
/// Returns the index of the newly created child node. The caller is
/// responsible for adding the child index to the parent's `children_indices`
/// and for updating the traversal `stack` when the entry is a directory.
#[allow(dead_code)]
#[allow(clippy::too_many_arguments)]
pub fn process_filesystem_entry(
    entry: std::fs::DirEntry,
    parent_idx: usize,
    temp_nodes: &mut Vec<TempNode>,
    path_to_index: &mut HashMap<String, usize>,
    stack: &mut Vec<usize>,
    aborted: &Arc<AtomicBool>,
) -> usize {
    // Abort early if the user requested cancellation.
    if aborted.load(std::sync::atomic::Ordering::Relaxed) {
        return usize::MAX; // sentinel – caller will ignore this entry.
    }

    let path_buf = entry.path();
    let path_str = path_buf.to_string_lossy().into_owned();
    let name = entry.file_name().to_string_lossy().into_owned();

    let file_type = match entry.file_type() {
        Ok(ft) => ft,
        Err(_) => return usize::MAX,
    };
    let is_dir = path_buf.is_dir();

    // Windows‑specific reparse/junction detection.
    let mut is_reparse = false;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        if let Ok(meta) = entry.metadata() {
            if (meta.file_attributes() & 0x400) != 0 {
                is_reparse = true;
            }
        }
    }
    let is_symlink = file_type.is_symlink();
    let is_junction = is_reparse && is_dir;

    // Extension handling – directories have none.
    let extension = if is_dir {
        String::new()
    } else {
        path_buf
            .extension()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default()
    };

    // Junctions / symlinks need a target but no size information.
    if is_junction || is_symlink {
        let link_target = get_link_target(&path_buf);
        let child_idx = temp_nodes.len();
        temp_nodes.push(TempNode {
            name,
            path: path_str.clone(),
            is_dir,
            size: 0,
            children_indices: Vec::new(),
            extension,
            mtime: 0.0,
            item_count: 0,
            dir_count: 0,
            files_count: 0,
            folders_count: 0,
            allocated_size: 0,
            file_index: None,
            is_hardlink_duplicate: false,
            is_virtual: false,
            is_junction,
            is_symlink,
            link_target,
            parent_idx,
        });
        // Parent always gets the child reference.
        temp_nodes[parent_idx].children_indices.push(child_idx);
        return child_idx;
    }

    // Regular file / directory handling.
    let (size, mtime, allocated_size, file_index) = read_entry_metadata(&entry, &path_str, is_dir);

    let child_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name,
        path: path_str.clone(),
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
        is_junction: false,
        is_symlink: false,
        link_target: None,
        parent_idx,
    });

    // If this entry is a directory we need to remember it for later traversal.
    if is_dir {
        let clean = path_str.trim_end_matches('\\').to_lowercase();
        path_to_index.insert(clean, child_idx);
        stack.push(child_idx);
    } else {
        // Propagate size information up the tree.
        add_size_delta_to_ancestors(temp_nodes, child_idx, size, allocated_size);
    }

    // Parent always gets the child reference.
    temp_nodes[parent_idx].children_indices.push(child_idx);
    child_idx
}

fn read_entry_metadata(
    entry: &std::fs::DirEntry,
    path_str: &str,
    is_dir: bool,
) -> (u64, f64, u64, Option<u64>) {
    let Ok(meta) = entry.metadata() else {
        return (0, 0.0, 0, None);
    };

    let size = if is_dir { 0 } else { meta.len() };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);

    let allocated_size = if is_dir {
        0
    } else {
        #[cfg(target_os = "windows")]
        {
            get_allocated_size(path_str)
        }
        #[cfg(not(target_os = "windows"))]
        {
            size
        }
    };
    let file_index = get_file_index(path_str, &meta);

    (size, mtime, allocated_size, file_index)
}
