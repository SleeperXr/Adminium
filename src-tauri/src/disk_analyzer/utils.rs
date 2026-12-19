use super::types::{MftRun, TempNode};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[cfg(target_os = "windows")]
#[repr(C)]
#[allow(dead_code)]
pub struct IoStatusBlock {
    pub status: i32,
    pub information: usize,
}

#[cfg(target_os = "windows")]
#[repr(C)]
#[allow(dead_code)]
pub struct FileIdBothDirInformation {
    pub next_entry_offset: u32,
    pub file_index: u32,
    pub creation_time: i64,
    pub last_access_time: i64,
    pub last_write_time: i64,
    pub change_time: i64,
    pub end_of_file: i64,
    pub allocation_size: i64,
    pub file_attributes: u32,
    pub file_name_length: u32,
    pub ea_size: u32,
    pub short_name_length: u8,
    pub _short_name: [u16; 12],
    pub file_id: i64,
    pub file_name: [u16; 1],
}

#[cfg(target_os = "windows")]
pub fn get_cluster_size(root_path: &str) -> u64 {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    let path_buf = Path::new(root_path);
    let root_dir = if let Some(std::path::Component::Prefix(prefix)) = path_buf.components().next()
    {
        let mut prefix_str = prefix.as_os_str().to_string_lossy().into_owned();
        if !prefix_str.ends_with('\\') {
            prefix_str.push('\\');
        }
        prefix_str
    } else {
        root_path.to_string()
    };

    let wide: Vec<u16> = OsStr::new(&root_dir)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut sectors_per_cluster = 0u32;
    let mut bytes_per_sector = 0u32;
    let mut free_clusters = 0u32;
    let mut total_clusters = 0u32;

    unsafe {
        let success = windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceW(
            wide.as_ptr(),
            &mut sectors_per_cluster,
            &mut bytes_per_sector,
            &mut free_clusters,
            &mut total_clusters,
        );
        if success != 0 {
            (sectors_per_cluster as u64) * (bytes_per_sector as u64)
        } else {
            4096
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_cluster_size(_root_path: &str) -> u64 {
    4096
}

/// FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
const CLOUD_PLACEHOLDER_ATTRS: u32 = 0x0000_1000 | 0x0004_0000 | 0x0040_0000;

/// Cloud-Platzhalter (z.B. OneDrive "Nur online verfügbar") melden ihre volle
/// logische Größe, belegen lokal aber (fast) keinen Speicher.
pub fn is_cloud_placeholder(file_attributes: u32) -> bool {
    (file_attributes & CLOUD_PLACEHOLDER_ATTRS) != 0
}

pub fn logical_to_allocated(logical_size: u64, cluster_size: u64) -> u64 {
    if logical_size == 0 {
        return 0;
    }
    logical_size.div_ceil(cluster_size) * cluster_size
}

pub fn get_extension_from_name(name: &str) -> String {
    Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default()
}

pub fn parse_date_parts(nums: &[i32], mtime_str: &str) -> (i32, u32, u32) {
    if nums.len() < 3 {
        return (1970, 1, 1);
    }
    if nums[0] > 1000 {
        return (nums[0], nums[1] as u32, nums[2] as u32);
    }
    let is_us_format =
        mtime_str.contains('/') || mtime_str.contains("AM") || mtime_str.contains("PM");
    let year = if nums[2] < 100 {
        2000 + nums[2]
    } else {
        nums[2]
    };
    if is_us_format {
        (year, nums[0] as u32, nums[1] as u32)
    } else {
        (year, nums[1] as u32, nums[0] as u32)
    }
}

pub fn parse_mtime(mtime_str: &str) -> f64 {
    if mtime_str.is_empty() {
        return 0.0;
    }
    let mut parts = mtime_str.split_whitespace();
    let Some(date_part) = parts.next() else {
        return 0.0;
    };
    let nums: Vec<i32> = date_part
        .split(['-', '.', '/'])
        .filter_map(|s| s.parse::<i32>().ok())
        .collect();

    if nums.len() < 3 {
        return 0.0;
    }

    let (year, month, day) = parse_date_parts(&nums, mtime_str);

    let (hour, min, sec) = if let Some(time_part) = parts.next() {
        let tnums: Vec<u32> = time_part
            .split(':')
            .filter_map(|s| s.parse::<u32>().ok())
            .collect();
        let mut h = *tnums.first().unwrap_or(&0);
        let m = *tnums.get(1).unwrap_or(&0);
        let s = *tnums.get(2).unwrap_or(&0);
        if let Some(ampm) = parts.next() {
            if ampm.eq_ignore_ascii_case("PM") && h < 12 {
                h += 12;
            } else if ampm.eq_ignore_ascii_case("AM") && h == 12 {
                h = 0;
            }
        }
        (h, m, s)
    } else {
        (0, 0, 0)
    };

    let days_since_epoch =
        (year - 1970) as f64 * 365.25 + (month as f64 - 1.0) * 30.44 + (day as f64 - 1.0);
    days_since_epoch * 86400.0 + hour as f64 * 3600.0 + min as f64 * 60.0 + sec as f64
}

pub fn is_ntfs_volume(root_path: &str) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        let path_buf = Path::new(root_path);
        let root_dir =
            if let Some(std::path::Component::Prefix(prefix)) = path_buf.components().next() {
                let mut prefix_str = prefix.as_os_str().to_string_lossy().into_owned();
                if !prefix_str.ends_with('\\') {
                    prefix_str.push('\\');
                }
                prefix_str
            } else {
                root_path.to_string()
            };

        let wide: Vec<u16> = OsStr::new(&root_dir)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let mut fs_name = [0u16; 256];
        unsafe {
            let success = windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW(
                wide.as_ptr(),
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                fs_name.as_mut_ptr(),
                fs_name.len() as u32,
            );
            if success != 0 {
                let name = String::from_utf16_lossy(&fs_name)
                    .trim_matches('\0')
                    .to_uppercase();
                name == "NTFS"
            } else {
                false
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = root_path;
        false
    }
}

pub fn deduplicate_hardlinks(temp_nodes: &mut [TempNode]) -> u64 {
    let mut seen_indices = HashSet::new();
    let mut duplicate_count = 0;

    for node in temp_nodes.iter_mut() {
        if node.is_dir {
            continue;
        }
        let Some(idx) = node.file_index else {
            continue;
        };
        let masked_idx = idx & 0x0000_FFFF_FFFF_FFFF;
        if seen_indices.contains(&masked_idx) {
            node.is_hardlink_duplicate = true;
            node.size = 0;
            node.allocated_size = 0;
            duplicate_count += 1;
        } else {
            seen_indices.insert(masked_idx);
        }
    }
    duplicate_count
}

pub fn group_root_files(
    temp_nodes: &mut Vec<TempNode>,
    path_to_index: &mut HashMap<String, usize>,
) {
    if temp_nodes.is_empty() {
        return;
    }

    let root_idx = 0;
    let root_path = temp_nodes[root_idx].path.clone();
    let root_name = temp_nodes[root_idx].name.clone();

    let children_indices = temp_nodes[root_idx].children_indices.clone();
    let (files, dirs): (Vec<usize>, Vec<usize>) = children_indices
        .into_iter()
        .partition(|&idx| !temp_nodes[idx].is_dir);

    if files.len() > 1 {
        let virtual_idx = temp_nodes.len();
        let virtual_name = format!(
            "[{} Dateien in {}]",
            files.len(),
            root_name.trim_end_matches('\\')
        );
        let virtual_path = format!("{}[root_files]", root_path);

        let virtual_node = TempNode {
            name: virtual_name,
            path: virtual_path.clone(),
            is_dir: true,
            size: 0,
            children_indices: files,
            extension: String::new(),
            mtime: temp_nodes[root_idx].mtime,
            item_count: 0,
            dir_count: 0,
            files_count: 0,
            folders_count: 0,
            allocated_size: 0,
            file_index: None,
            is_hardlink_duplicate: false,
            is_virtual: true,
            is_junction: false,
            is_symlink: false,
            link_target: None,
            parent_idx: 0,
        };

        temp_nodes.push(virtual_node);
        path_to_index.insert(virtual_path.to_lowercase(), virtual_idx);

        let mut new_root_children = dirs;
        new_root_children.push(virtual_idx);
        temp_nodes[root_idx].children_indices = new_root_children;
    }
}

pub fn aggregate_sizes(nodes: &mut [TempNode]) {
    if nodes.is_empty() {
        return;
    }

    let mut dir_indices: Vec<usize> = (0..nodes.len()).filter(|&i| nodes[i].is_dir).collect();
    dir_indices.sort_unstable_by_key(|&i| std::cmp::Reverse(nodes[i].path.len()));

    for idx in dir_indices {
        let mut total_size: u64 = 0;
        let mut total_allocated: u64 = 0;
        let mut total_files: u64 = 0;
        let mut total_dirs: u64 = 0;
        let mut immediate_files: u64 = 0;
        let mut immediate_folders: u64 = 0;

        let children_count = nodes[idx].children_indices.len();
        for ci in 0..children_count {
            let child_idx = nodes[idx].children_indices[ci];
            let child = &nodes[child_idx];

            if !child.is_hardlink_duplicate {
                total_size = total_size.saturating_add(child.size);
                total_allocated = total_allocated.saturating_add(child.allocated_size);
            }

            if child.is_dir {
                total_dirs = total_dirs.saturating_add(child.dir_count).saturating_add(1);
                total_files = total_files.saturating_add(child.item_count);
                immediate_folders = immediate_folders.saturating_add(1);
            } else {
                total_files = total_files.saturating_add(1);
                immediate_files = immediate_files.saturating_add(1);
            }
        }

        let dir = &mut nodes[idx];
        dir.size = total_size;
        dir.allocated_size = total_allocated;
        dir.item_count = total_files;
        dir.dir_count = total_dirs;
        dir.files_count = immediate_files;
        dir.folders_count = immediate_folders;
    }
}

pub fn get_allocated_size(path: &str) -> u64 {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        let full_path = if path.starts_with(r"\\?\") {
            path.to_string()
        } else {
            format!(r"\\?\{}", path)
        };

        let wide: Vec<u16> = OsStr::new(&full_path)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let mut high: u32 = 0;
        unsafe {
            let low = windows_sys::Win32::Storage::FileSystem::GetCompressedFileSizeW(
                wide.as_ptr(),
                &mut high,
            );
            if low == 0xFFFFFFFF {
                let err = windows_sys::Win32::Foundation::GetLastError();
                if err != 0 {
                    return 0;
                }
            }
            ((high as u64) << 32) | (low as u64)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        0
    }
}

pub fn get_file_index(_path: &str, _meta: &std::fs::Metadata) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(_meta.ino() as u64)
    }
    #[cfg(not(unix))]
    {
        None
    }
}

pub fn get_link_target(path: &Path) -> Option<String> {
    std::fs::read_link(path)
        .ok()
        .map(|p| p.to_string_lossy().into_owned())
}

#[allow(dead_code)]
pub fn add_size_delta_to_ancestors(
    nodes: &mut [TempNode],
    node_idx: usize,
    size_delta: u64,
    alloc_delta: u64,
) {
    let mut current = nodes[node_idx].parent_idx;
    loop {
        nodes[current].size = nodes[current].size.saturating_add(size_delta);
        nodes[current].allocated_size = nodes[current].allocated_size.saturating_add(alloc_delta);
        if current == 0 {
            break;
        }
        current = nodes[current].parent_idx;
    }
}

pub fn parse_runlist(runlist: &[u8]) -> Vec<MftRun> {
    let mut runs = Vec::new();
    let mut offset = 0;
    let mut prev_lcn: i64 = 0;

    while offset < runlist.len() {
        let header = runlist[offset];
        if header == 0 {
            break;
        }
        offset += 1;

        let len_size = (header & 0x0F) as usize;
        let offset_size = ((header & 0xF0) >> 4) as usize;

        if len_size > 8 || offset_size > 8 {
            break;
        }

        if offset + len_size + offset_size > runlist.len() {
            break;
        }

        let mut length: u64 = 0;
        for i in 0..len_size {
            length |= (runlist[offset + i] as u64) << (i * 8);
        }
        offset += len_size;

        if offset_size > 0 {
            let mut lcn_delta: i64 = 0;
            for i in 0..offset_size {
                lcn_delta |= (runlist[offset + i] as i64) << (i * 8);
            }
            let shift = (8 - offset_size) * 8;
            lcn_delta = (lcn_delta << shift) >> shift;
            offset += offset_size;

            let abs_lcn = prev_lcn + lcn_delta;
            runs.push(MftRun {
                length,
                lcn: abs_lcn,
            });
            prev_lcn = abs_lcn;
        } else {
            runs.push(MftRun { length, lcn: -1 });
        }
    }
    runs
}
