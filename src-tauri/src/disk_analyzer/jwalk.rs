use super::types::{ScanBackend, TempNode};
use super::utils::{
    filetime_to_unix_secs, get_cluster_size, get_extension_from_name, is_cloud_placeholder,
    logical_to_allocated,
};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub struct JwalkBackend;

impl ScanBackend for JwalkBackend {
    fn name(&self) -> &str {
        "Jwalk"
    }

    fn scan(
        &self,
        root_path: &str,
        aborted: Arc<AtomicBool>,
        progress: &mut dyn FnMut(u64),
    ) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
        jwalk_scan(root_path, aborted, progress)
    }
}

pub struct JwalkScanState<'a> {
    pub temp_nodes: &'a mut Vec<TempNode>,
    pub path_to_index: &'a mut HashMap<String, usize>,
    pub stack: &'a mut Vec<(String, usize)>,
    pub count: &'a mut u64,
}

pub struct SafeHandle(windows_sys::Win32::Foundation::HANDLE);
impl Drop for SafeHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
            // SAFETY: Handle is verified non-null and not INVALID_HANDLE_VALUE.
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.0);
            }
        }
    }
}

/// Opens a directory handle for raw Win32 directory querying.
///
/// # Safety
/// Passes a valid, zero-terminated UTF-16 wide path string pointer to `CreateFileW`.
pub fn open_dir(dir_path: &str) -> windows_sys::Win32::Foundation::HANDLE {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
            FILE_LIST_DIRECTORY, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
            OPEN_EXISTING,
        };

        let formatted = if dir_path.starts_with(r"\\?\") {
            dir_path.to_string()
        } else {
            format!(r"\\?\{}", dir_path)
        };

        let wide: Vec<u16> = OsStr::new(&formatted)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        // SAFETY: wide is a valid, null-terminated UTF-16 vector.
        unsafe {
            CreateFileW(
                wide.as_ptr(),
                FILE_LIST_DIRECTORY,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                0 as _,
            )
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = dir_path;
        windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE
    }
}

#[cfg(target_os = "windows")]
fn process_directory_query(
    dir_handle: windows_sys::Win32::Foundation::HANDLE,
    buf: &mut [u8],
    dir_path: &str,
    parent_idx: usize,
    cluster_size: u64,
    aborted: &Arc<AtomicBool>,
    state: &mut JwalkScanState<'_>,
    progress: &mut dyn FnMut(u64),
) -> bool {
    use super::utils::FileIdBothDirInformation;
    use super::utils::IoStatusBlock;

    extern "system" {
        fn NtQueryDirectoryFile(
            file_handle: windows_sys::Win32::Foundation::HANDLE,
            event: windows_sys::Win32::Foundation::HANDLE,
            apc_routine: *mut std::ffi::c_void,
            apc_context: *mut std::ffi::c_void,
            io_status_block: *mut IoStatusBlock,
            file_information: *mut std::ffi::c_void,
            length: u32,
            file_information_class: u32,
            return_single_entry: i32,
            file_name: *mut std::ffi::c_void,
            restart_scan: i32,
        ) -> i32;
    }

    let mut io_status = IoStatusBlock {
        status: 0,
        information: 0,
    };
    let mut restart_scan = 1i32;

    loop {
        if aborted.load(Ordering::Relaxed) {
            return false;
        }

        // SAFETY: Invokes NtQueryDirectoryFile with valid handle and mutable stack/heap buffers.
        let status = unsafe {
            NtQueryDirectoryFile(
                dir_handle,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut io_status,
                buf.as_mut_ptr() as *mut _,
                buf.len() as u32,
                37,
                0,
                std::ptr::null_mut(),
                restart_scan,
            )
        };
        restart_scan = 0;

        if status != 0 {
            break;
        }

        let mut offset = 0usize;
        loop {
            // SAFETY: Memory offset is guided by next_entry_offset returned directly by NT kernel.
            let entry_ptr = unsafe { buf.as_ptr().add(offset) as *const FileIdBothDirInformation };
            let entry = unsafe { &*entry_ptr };

            process_jwalk_entry(
                entry_ptr,
                dir_path,
                parent_idx,
                cluster_size,
                state,
                progress,
            );

            if entry.next_entry_offset == 0 {
                break;
            }
            offset += entry.next_entry_offset as usize;
        }
    }
    true
}

/// Processes a single raw directory entry struct returned from NT kernel.
///
/// # Safety
/// Expects `entry_ptr` to point to a valid, aligned `FileIdBothDirInformation` structure.
#[cfg(target_os = "windows")]
fn process_jwalk_entry(
    entry_ptr: *const super::utils::FileIdBothDirInformation,
    dir_path: &str,
    parent_idx: usize,
    cluster_size: u64,
    state: &mut JwalkScanState<'_>,
    progress: &mut dyn FnMut(u64),
) {
    // SAFETY: Dereferencing raw pointer provided by process_directory_query buffer offset.
    let entry = unsafe { &*entry_ptr };
    let name_len = (entry.file_name_length / 2) as usize;
    let file_name_ptr = std::ptr::addr_of!(entry.file_name) as *const u16;
    // SAFETY: file_name_ptr is non-null and name_len is validated from entry.file_name_length.
    let name_slice = unsafe { std::slice::from_raw_parts(file_name_ptr, name_len) };

    let name_str = String::from_utf16_lossy(name_slice);
    if name_str == "." || name_str == ".." {
        return;
    }

    let is_dir = (entry.file_attributes & 0x10) != 0;
    let is_junction = (entry.file_attributes & 0x400) != 0;

    let child_path = build_child_path(dir_path, &name_str);
    let (logical_size, alloc_size) = compute_jwalk_sizes(
        is_dir,
        entry.end_of_file,
        entry.allocation_size,
        entry.file_attributes,
        cluster_size,
    );

    let extension = if is_dir {
        String::new()
    } else {
        get_extension_from_name(&name_str)
    };

    let mtime = filetime_to_unix_secs(entry.last_write_time);
    let file_index = Some(entry.file_id as u64 & 0x0000_FFFF_FFFF_FFFF);

    let child_idx = state.temp_nodes.len();
    state.temp_nodes.push(TempNode {
        name: name_str,
        path: child_path.clone(),
        is_dir,
        size: logical_size,
        children_indices: Vec::new(),
        extension,
        mtime,
        item_count: 0,
        dir_count: 0,
        files_count: 0,
        folders_count: 0,
        allocated_size: alloc_size,
        file_index,
        is_hardlink_duplicate: false,
        is_virtual: false,
        is_junction,
        is_symlink: false,
        link_target: None,
        parent_idx,
    });

    state.temp_nodes[parent_idx]
        .children_indices
        .push(child_idx);

    if is_dir && !is_junction {
        state
            .path_to_index
            .insert(child_path.to_lowercase(), child_idx);
        state.stack.push((child_path, child_idx));
    }

    *state.count += 1;
    if *state.count % 50_000 == 0 {
        progress(*state.count);
    }
}

pub fn jwalk_scan(
    root_path: &str,
    aborted: Arc<AtomicBool>,
    progress: &mut dyn FnMut(u64),
) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
    let search_path = if root_path.ends_with('\\') {
        root_path.to_string()
    } else {
        format!("{}\\", root_path)
    };
    let root_path_lower = search_path.trim_end_matches('\\').to_lowercase();
    let cluster_size = get_cluster_size(&search_path);

    {
        let test_handle = SafeHandle(open_dir(&search_path));
        if test_handle.0 == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
            return None;
        }
    }

    let mut temp_nodes: Vec<TempNode> = Vec::with_capacity(3_500_000);
    let mut path_to_index: HashMap<String, usize> = HashMap::with_capacity(3_500_000);

    let root_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name: std::path::Path::new(&search_path)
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
    let mut buf = vec![0u8; 65536];

    while let Some((dir_path, parent_idx)) = stack.pop() {
        if aborted.load(Ordering::Relaxed) {
            return None;
        }

        let dir_handle = SafeHandle(open_dir(&dir_path));
        if dir_handle.0 == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
            continue;
        }

        #[cfg(target_os = "windows")]
        {
            let mut scan_state = JwalkScanState {
                temp_nodes: &mut temp_nodes,
                path_to_index: &mut path_to_index,
                stack: &mut stack,
                count: &mut count,
            };

            if !process_directory_query(
                dir_handle.0,
                &mut buf,
                &dir_path,
                parent_idx,
                cluster_size,
                &aborted,
                &mut scan_state,
                progress,
            ) {
                return None;
            }
        }
    }

    progress(count);
    Some((temp_nodes, path_to_index))
}

pub fn build_child_path(dir_path: &str, name: &str) -> String {
    if dir_path.ends_with('\\') {
        format!("{}{}", dir_path, name)
    } else {
        format!("{}\\{}", dir_path, name)
    }
}

pub fn compute_jwalk_sizes(
    is_dir: bool,
    end_of_file: i64,
    allocation_size: i64,
    file_attributes: u32,
    cluster_size: u64,
) -> (u64, u64) {
    if is_dir {
        (0, 0)
    } else {
        let logical_size = end_of_file as u64;
        // Cloud-Platzhalter melden AllocationSize 0 (oder nur den hydrierten Teil);
        // hier darf nicht auf die logische Größe zurückgefallen werden.
        let alloc_size = if allocation_size > 0 || is_cloud_placeholder(file_attributes) {
            allocation_size.max(0) as u64
        } else {
            logical_to_allocated(logical_size, cluster_size)
        };
        (logical_size, alloc_size)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_jwalk_backend_name() {
        let backend = JwalkBackend;
        assert_eq!(backend.name(), "Jwalk");
    }

    #[test]
    fn test_build_child_path() {
        assert_eq!(
            build_child_path("C:\\Test\\", "file.txt"),
            "C:\\Test\\file.txt"
        );
        assert_eq!(
            build_child_path("C:\\Test", "file.txt"),
            "C:\\Test\\file.txt"
        );
    }

    #[test]
    fn test_compute_jwalk_sizes() {
        let (log, alloc) = compute_jwalk_sizes(true, 500, 1000, 0x10, 4096);
        assert_eq!(log, 0);
        assert_eq!(alloc, 0);

        let (log2, alloc2) = compute_jwalk_sizes(false, 100, 4096, 0x20, 4096);
        assert_eq!(log2, 100);
        assert_eq!(alloc2, 4096);

        let (log3, alloc3) = compute_jwalk_sizes(false, 100, 0, 0x20, 4096);
        assert_eq!(log3, 100);
        assert_eq!(alloc3, 4096);

        // OneDrive "Nur online": 4 GB logisch, lokal nichts belegt
        let online_only = 0x0040_0000 | 0x400 | 0x200;
        let (log4, alloc4) = compute_jwalk_sizes(false, 4 << 30, 0, online_only, 4096);
        assert_eq!(log4, 4 << 30);
        assert_eq!(alloc4, 0);
    }
}
