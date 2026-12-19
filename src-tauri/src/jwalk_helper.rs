//! Helper functions for the Windows‑specific `jwalk_scan` implementation.
//!
//! The original `process_jwalk_entry` function was defined inline inside
//! `jwalk_scan`.  Extracting it into its own module reduces the size of the
//! `jwalk_scan` function and makes the code easier to test and maintain.

#[cfg(target_os = "windows")]
use crate::disk_analyzer::{
    add_size_delta_to_ancestors, get_extension_from_name, logical_to_allocated,
    FileIdBothDirInformation, TempNode,
};
#[cfg(target_os = "windows")]
use std::collections::HashMap;

/// Processes a single directory entry returned by `NtQueryDirectoryFile`.
///
/// Returns `true` if the entry was successfully processed and added to the
/// temporary node list, `false` otherwise (e.g. `.`/`..` entries or empty
/// filenames).
#[allow(dead_code)]
#[cfg(target_os = "windows")]
pub fn process_jwalk_entry(
    info: &FileIdBothDirInformation,
    dir_path: &str,
    parent_idx: usize,
    cluster_size: u64,
    temp_nodes: &mut Vec<TempNode>,
    path_to_index: &mut HashMap<String, usize>,
    stack: &mut Vec<(String, usize)>,
) -> bool {
    // Constants matching the Windows file‑attribute flags.
    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

    // Decode the UTF‑16 filename.
    let name_len_u16 = (info.file_name_length as usize) / 2;
    if name_len_u16 == 0 {
        return false;
    }
    let name_slice = unsafe { std::slice::from_raw_parts(info.file_name.as_ptr(), name_len_u16) };
    let name = String::from_utf16_lossy(name_slice);

    // Skip the special entries.
    if name == "." || name == ".." {
        return false;
    }

    // Determine file attributes.
    let attrs = info.file_attributes;
    let is_dir = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
    let is_reparse = (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
    let is_junction = is_reparse && is_dir;
    let is_symlink = is_reparse && !is_dir;

    // Size handling.
    let size = if is_dir {
        0
    } else {
        info.end_of_file.max(0) as u64
    };
    let allocated_size = if is_dir {
        0
    } else if info.allocation_size > 0 {
        info.allocation_size as u64
    } else {
        logical_to_allocated(size, cluster_size)
    };

    // Modification time.
    let mtime = (info.last_write_time as f64) / 10_000_000.0 - 11_644_473_600.0;

    // Optional file index (masked to 48 bits).
    let file_index = if info.file_id != 0 {
        Some((info.file_id as u64) & 0x0000_FFFF_FFFF_FFFF)
    } else {
        None
    };

    // Build the full path for the entry.
    let path = if dir_path.ends_with('\\') {
        format!("{}{}", dir_path, name)
    } else {
        format!("{}\\{}", dir_path, name)
    };

    // Insert the node into the temporary structures.
    let child_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name: name.clone(),
        path: path.clone(),
        is_dir,
        size,
        children_indices: Vec::new(),
        extension: if is_dir {
            String::new()
        } else {
            get_extension_from_name(&name)
        },
        mtime: mtime.max(0.0),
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
        link_target: None,
        parent_idx,
    });
    temp_nodes[parent_idx].children_indices.push(child_idx);

    // Directory handling – update the lookup map and schedule sub‑directories.
    if is_dir {
        let clean = path.trim_end_matches('\\').to_lowercase();
        path_to_index.insert(clean, child_idx);
        if !is_reparse {
            stack.push((path, child_idx));
        }
    } else {
        // Propagate size information up the tree.
        add_size_delta_to_ancestors(temp_nodes, child_idx, size, allocated_size);
    }

    true
}
