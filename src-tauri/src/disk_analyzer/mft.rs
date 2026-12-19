use super::types::{MftRun, NtfsBootParams, RawRecord, ScanBackend, TempNode};
use super::utils::{aggregate_sizes, logical_to_allocated, parse_runlist};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub struct MftBackend;

impl ScanBackend for MftBackend {
    fn name(&self) -> &str {
        "Mft"
    }

    fn scan(
        &self,
        root_path: &str,
        aborted: Arc<AtomicBool>,
        progress: &mut dyn FnMut(u64),
    ) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
        #[cfg(target_os = "windows")]
        {
            mft_scan(root_path, aborted, progress)
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = root_path;
            let _ = aborted;
            let _ = progress;
            None
        }
    }
}

#[cfg(target_os = "windows")]
pub fn mft_scan(
    root_path: &str,
    aborted: Arc<AtomicBool>,
    progress: &mut dyn FnMut(u64),
) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
    if !enable_backup_privilege() {
        return None;
    }

    let search_path = if root_path.ends_with('\\') {
        root_path.to_string()
    } else {
        format!("{}\\", root_path)
    };
    let root_path_lower = search_path.trim_end_matches('\\').to_lowercase();

    let drive_letter = extract_drive_letter(root_path)?;
    let volume_file = open_ntfs_volume(&drive_letter)?;
    let (params, runs) = read_mft_runlist(&volume_file)?;
    let cluster_size = params.cluster_size;
    let record_size = params.record_size;

    use std::time::Instant;
    let t0 = Instant::now();

    let (records, parent_to_children) =
        parse_mft_records(&volume_file, &runs, cluster_size, record_size, &aborted)?;

    build_mft_tree(
        &search_path,
        &root_path_lower,
        &records,
        &parent_to_children,
        &aborted,
        t0,
        progress,
    )
}

fn extract_path_normal_components(path: &std::path::Path) -> Vec<String> {
    path.components()
        .filter_map(|comp| match comp {
            std::path::Component::Normal(os_str) => os_str.to_str().map(|s| s.to_lowercase()),
            _ => None,
        })
        .collect()
}

fn find_child_dir_frn(
    children: &[u64],
    records: &HashMap<u64, RawRecord>,
    target_name_lower: &str,
) -> Option<u64> {
    children.iter().find_map(|&child_frn| {
        let record = records.get(&child_frn)?;
        if record.is_dir && record.name.to_lowercase() == target_name_lower {
            Some(child_frn)
        } else {
            None
        }
    })
}

pub fn find_frn_for_path(
    root_path: &str,
    parent_to_children: &HashMap<u64, Vec<u64>>,
    records: &HashMap<u64, RawRecord>,
) -> Option<u64> {
    let clean_path = root_path.trim_end_matches('\\');
    let path_buf = std::path::Path::new(clean_path);
    let components = extract_path_normal_components(path_buf);

    if components.is_empty() {
        return Some(5);
    }

    let mut current_frn = 5;
    for comp_name in &components {
        let children = parent_to_children.get(&current_frn)?;
        current_frn = find_child_dir_frn(children, records, comp_name)?;
    }
    Some(current_frn)
}

pub fn extract_drive_letter(root_path: &str) -> Option<String> {
    let search_path = if root_path.ends_with('\\') {
        root_path.to_string()
    } else {
        format!("{}\\", root_path)
    };

    let path_buf = std::path::Path::new(&search_path);
    if let Some(std::path::Component::Prefix(prefix)) = path_buf.components().next() {
        let prefix_str = prefix.as_os_str().to_string_lossy();
        let drive = prefix_str
            .trim_start_matches(r"\\?\")
            .trim_start_matches(r"\\.\");
        if drive.len() >= 2 && &drive[1..2] == ":" {
            return Some(drive[..2].to_uppercase());
        }
    }
    None
}

pub fn parse_ntfs_boot_params(
    boot_sector: &[u8; 512],
    volume_bytes_per_cluster: u32,
    volume_bytes_per_record: u32,
) -> Option<NtfsBootParams> {
    if u16::from_le_bytes([boot_sector[510], boot_sector[511]]) != 0xAA55 {
        return None;
    }

    let bytes_per_sector = u16::from_le_bytes([boot_sector[0x0B], boot_sector[0x0C]]) as u64;
    let sectors_per_cluster = boot_sector[0x0D] as u64;
    let mft_start_lcn = u64::from_le_bytes([
        boot_sector[0x30],
        boot_sector[0x31],
        boot_sector[0x32],
        boot_sector[0x33],
        boot_sector[0x34],
        boot_sector[0x35],
        boot_sector[0x36],
        boot_sector[0x37],
    ]);

    let cluster_size = if volume_bytes_per_cluster > 0 {
        volume_bytes_per_cluster as u64
    } else {
        bytes_per_sector * sectors_per_cluster
    };
    let cluster_size = if cluster_size > 0 { cluster_size } else { 4096 };

    let record_size = if volume_bytes_per_record > 0 {
        volume_bytes_per_record as usize
    } else {
        let clusters_per_record = boot_sector[0x40] as i8;
        if clusters_per_record > 0 {
            (clusters_per_record as u64 * cluster_size) as usize
        } else if clusters_per_record < 0 {
            1u64.checked_shl((-clusters_per_record) as u32)
                .unwrap_or(1024) as usize
        } else {
            1024
        }
    };
    let record_size = if record_size > 0 { record_size } else { 1024 };

    Some(NtfsBootParams {
        bytes_per_sector,
        sectors_per_cluster,
        mft_start_lcn: mft_start_lcn as i64,
        cluster_size,
        record_size,
    })
}

#[cfg(target_os = "windows")]
fn enable_backup_privilege() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LUID};
    use windows_sys::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    const ERROR_NOT_ALL_ASSIGNED: u32 = 1300;

    unsafe {
        let mut token_handle: windows_sys::Win32::Foundation::HANDLE = std::ptr::null_mut();
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token_handle,
        ) == 0
        {
            return false;
        }

        let privilege_name: Vec<u16> = "SeBackupPrivilege"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut luid = LUID {
            LowPart: 0,
            HighPart: 0,
        };
        if LookupPrivilegeValueW(std::ptr::null(), privilege_name.as_ptr(), &mut luid) == 0 {
            CloseHandle(token_handle);
            return false;
        }

        let tp = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: SE_PRIVILEGE_ENABLED,
            }],
        };
        if AdjustTokenPrivileges(
            token_handle,
            0,
            &tp,
            std::mem::size_of::<TOKEN_PRIVILEGES>() as u32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        ) == 0
        {
            CloseHandle(token_handle);
            return false;
        }

        let err = GetLastError();
        if err == ERROR_NOT_ALL_ASSIGNED {
            CloseHandle(token_handle);
            return false;
        }

        CloseHandle(token_handle);
        true
    }
}

#[cfg(target_os = "windows")]
fn open_ntfs_volume(drive_letter: &str) -> Option<std::fs::File> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::FromRawHandle;
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };

    let volume_path = format!("\\\\.\\{}", drive_letter);
    let wide_volume_path: Vec<u16> = OsStr::new(&volume_path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let volume_handle = unsafe {
        CreateFileW(
            wide_volume_path.as_ptr(),
            0x80000000 | 0x00100000,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            0 as _,
        )
    };

    if volume_handle == INVALID_HANDLE_VALUE {
        return None;
    }

    unsafe { std::fs::File::from_raw_handle(volume_handle as std::os::windows::io::RawHandle) }
        .into()
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct NtfsVolumeDataBuffer {
    volume_serial_number: i64,
    number_sectors: i64,
    total_clusters: i64,
    free_clusters: i64,
    total_reserved: i64,
    bytes_per_sector: u32,
    bytes_per_cluster: u32,
    bytes_per_file_record_segment: u32,
    clusters_per_file_record_segment: u32,
    mft_valid_data_length: i64,
    mft_start_lcn: i64,
    mft2_start_lcn: i64,
    mft_zone_start: i64,
    mft_zone_end: i64,
}

#[cfg(target_os = "windows")]
extern "system" {
    fn DeviceIoControl(
        hdevice: windows_sys::Win32::Foundation::HANDLE,
        dwiocontrolcode: u32,
        lpinbuffer: *const std::ffi::c_void,
        ninbuffersize: u32,
        lpoutbuffer: *mut std::ffi::c_void,
        noutbuffersize: u32,
        lpbytesreturned: *mut u32,
        lpoverlapped: *mut std::ffi::c_void,
    ) -> i32;
}

#[cfg(target_os = "windows")]
fn read_mft_runlist(volume_file: &std::fs::File) -> Option<(NtfsBootParams, Vec<MftRun>)> {
    use std::os::windows::fs::FileExt;

    let (v_cluster, v_record) = query_ntfs_volume_data(volume_file);

    let mut boot_sector = [0u8; 512];
    if volume_file.seek_read(&mut boot_sector, 0).is_err() {
        return None;
    }

    let params = parse_ntfs_boot_params(&boot_sector, v_cluster, v_record)?;
    let cluster_size = params.cluster_size;
    let record_size = params.record_size;
    let mft_start_lcn = params.mft_start_lcn;

    let mft_start_offset = mft_start_lcn as u64 * cluster_size;
    let mut mft_record_0 = vec![0u8; record_size];
    if volume_file
        .seek_read(&mut mft_record_0, mft_start_offset)
        .is_err()
    {
        return None;
    }

    if !apply_fixups(&mut mft_record_0) || &mft_record_0[0..4] != b"FILE" {
        return None;
    }

    let runlist_offset = find_data_runlist_offset(&mft_record_0, record_size)?;
    let runs = parse_runlist(&mft_record_0[runlist_offset..]);
    if runs.is_empty() {
        return None;
    }

    Some((params, runs))
}

#[cfg(target_os = "windows")]
fn query_ntfs_volume_data(volume_file: &std::fs::File) -> (u32, u32) {
    use std::os::windows::io::AsRawHandle;

    let mut volume_data = NtfsVolumeDataBuffer {
        volume_serial_number: 0,
        number_sectors: 0,
        total_clusters: 0,
        free_clusters: 0,
        total_reserved: 0,
        bytes_per_sector: 0,
        bytes_per_cluster: 0,
        bytes_per_file_record_segment: 0,
        clusters_per_file_record_segment: 0,
        mft_valid_data_length: 0,
        mft_start_lcn: 0,
        mft2_start_lcn: 0,
        mft_zone_start: 0,
        mft_zone_end: 0,
    };
    let mut bytes_returned = 0u32;
    let success = unsafe {
        DeviceIoControl(
            volume_file.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE,
            0x00090064,
            std::ptr::null(),
            0,
            &mut volume_data as *mut _ as *mut _,
            std::mem::size_of::<NtfsVolumeDataBuffer>() as u32,
            &mut bytes_returned,
            std::ptr::null_mut(),
        )
    };

    if success != 0 {
        (
            volume_data.bytes_per_cluster,
            volume_data.bytes_per_file_record_segment,
        )
    } else {
        (0, 0)
    }
}

#[cfg(target_os = "windows")]
fn extract_data_runlist_offset_field(record: &[u8], a: usize, record_size: usize) -> Option<usize> {
    let runlist_offset_field = u16::from_le_bytes([record[a + 32], record[a + 33]]) as usize;
    if a + runlist_offset_field < record_size {
        Some(a + runlist_offset_field)
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn find_data_runlist_offset(record: &[u8], record_size: usize) -> Option<usize> {
    let attr_offset = u16::from_le_bytes([record[20], record[21]]) as usize;
    if attr_offset >= record_size {
        return None;
    }

    let mut a = attr_offset;
    while a + 8 <= record_size {
        let attr_type =
            u32::from_le_bytes([record[a], record[a + 1], record[a + 2], record[a + 3]]);
        if attr_type == 0xFFFF_FFFF {
            break;
        }
        let attr_len =
            u32::from_le_bytes([record[a + 4], record[a + 5], record[a + 6], record[a + 7]])
                as usize;
        if attr_len == 0 || a + attr_len > record_size {
            break;
        }

        let non_resident = record[a + 8];

        if attr_type == 0x80 && non_resident == 1 {
            return extract_data_runlist_offset_field(record, a, record_size);
        }
        a += attr_len;
    }
    None
}

#[cfg(target_os = "windows")]
struct MftRecordAttrs {
    parent_frn: u64,
    name: Box<str>,
    is_reparse: bool,
    mtime: f64,
    logical_size: u64,
    alloc_size: u64,
}

#[cfg(target_os = "windows")]
fn parse_standard_info_mtime(
    rec: &[u8],
    attr_start: usize,
    non_resident: u8,
    record_size: usize,
) -> Option<f64> {
    if non_resident != 0 {
        return None;
    }
    let content_offset = u16::from_le_bytes([rec[attr_start + 20], rec[attr_start + 21]]) as usize;
    let content_start = attr_start + content_offset;
    if content_start + 16 > record_size {
        return None;
    }
    let raw = u64::from_le_bytes(
        rec[content_start + 8..content_start + 16]
            .try_into()
            .unwrap_or([0u8; 8]),
    );
    Some((raw as f64) / 10_000_000.0 - 11_644_473_600.0)
}

#[cfg(target_os = "windows")]
#[derive(Default)]
struct RecordAttrAccumulator {
    mtime: f64,
    found_name: Option<(Box<str>, u64, bool)>,
    logical_size: u64,
    alloc_size: u64,
    found_data: bool,
}

#[cfg(target_os = "windows")]
fn apply_record_attribute(
    rec: &[u8],
    a: usize,
    attr_type: u32,
    non_resident: u8,
    record_size: usize,
    cluster_size: u64,
    acc: &mut RecordAttrAccumulator,
) {
    match attr_type {
        0x10 => {
            if let Some(t) = parse_standard_info_mtime(rec, a, non_resident, record_size) {
                acc.mtime = t;
            }
        }
        0x30 if acc.found_name.is_none() => {
            acc.found_name = parse_file_name_attr(rec, a, non_resident, record_size);
        }
        0x80 if !acc.found_data => {
            if let Some((l, al)) = parse_data_attr(rec, a, non_resident, record_size, cluster_size)
            {
                acc.logical_size = l;
                acc.alloc_size = al;
                acc.found_data = true;
            }
        }
        _ => {}
    }
}

#[cfg(target_os = "windows")]
fn parse_mft_record_attrs(
    rec: &[u8],
    record_size: usize,
    cluster_size: u64,
) -> Option<MftRecordAttrs> {
    let attr_offset = u16::from_le_bytes([rec[20], rec[21]]) as usize;
    if attr_offset >= record_size {
        return None;
    }

    let mut acc = RecordAttrAccumulator::default();

    let mut a = attr_offset;
    while a + 8 <= record_size {
        let attr_type = u32::from_le_bytes([rec[a], rec[a + 1], rec[a + 2], rec[a + 3]]);
        if attr_type == 0xFFFF_FFFF {
            break;
        }
        let attr_len =
            u32::from_le_bytes([rec[a + 4], rec[a + 5], rec[a + 6], rec[a + 7]]) as usize;
        if attr_len == 0 || a + attr_len > record_size {
            break;
        }
        let non_resident = rec[a + 8];

        apply_record_attribute(
            rec,
            a,
            attr_type,
            non_resident,
            record_size,
            cluster_size,
            &mut acc,
        );
        a += attr_len;
    }

    let (name, parent_frn, is_reparse) = acc.found_name?;
    Some(MftRecordAttrs {
        parent_frn,
        name,
        is_reparse,
        mtime: acc.mtime,
        logical_size: acc.logical_size,
        alloc_size: acc.alloc_size,
    })
}

#[cfg(target_os = "windows")]
fn parse_file_name_attr(
    rec: &[u8],
    attr_start: usize,
    non_resident: u8,
    record_size: usize,
) -> Option<(Box<str>, u64, bool)> {
    if non_resident != 0 {
        return None;
    }
    let content_offset = u16::from_le_bytes([rec[attr_start + 20], rec[attr_start + 21]]) as usize;
    let content_start = attr_start + content_offset;
    if content_start + 66 > record_size {
        return None;
    }

    let namespace = rec[content_start + 65];
    if namespace == 2 {
        return None;
    }

    let name_len_chars = rec[content_start + 64] as usize;
    if content_start + 66 + name_len_chars * 2 > record_size {
        return None;
    }

    let name_utf16: Vec<u16> = (0..name_len_chars)
        .map(|i| {
            let idx = content_start + 66 + i * 2;
            u16::from_le_bytes([rec[idx], rec[idx + 1]])
        })
        .collect();
    let name = String::from_utf16_lossy(&name_utf16).into_boxed_str();

    let parent_frn = u64::from_le_bytes(
        rec[content_start..content_start + 8]
            .try_into()
            .unwrap_or([0u8; 8]),
    ) & 0x0000_FFFF_FFFF_FFFF;

    let file_attrs = u32::from_le_bytes(
        rec[content_start + 56..content_start + 60]
            .try_into()
            .unwrap_or([0u8; 4]),
    );
    let is_reparse = (file_attrs & 0x400) != 0;

    Some((name, parent_frn, is_reparse))
}

#[cfg(target_os = "windows")]
fn parse_data_attr(
    rec: &[u8],
    attr_start: usize,
    non_resident: u8,
    record_size: usize,
    cluster_size: u64,
) -> Option<(u64, u64)> {
    if rec[attr_start + 9] != 0 {
        return None;
    }

    if non_resident == 0 {
        if attr_start + 20 > record_size {
            return None;
        }
        let logical = u32::from_le_bytes([
            rec[attr_start + 16],
            rec[attr_start + 17],
            rec[attr_start + 18],
            rec[attr_start + 19],
        ]) as u64;
        Some((logical, logical_to_allocated(logical, cluster_size)))
    } else {
        nonresident_data_sizes(&rec[attr_start..record_size])
    }
}

/// Liest (logische Größe, belegte Größe) aus dem Header eines nicht-residenten
/// $DATA-Attributs.
///
/// Bei sparse/komprimierten Attributen (z.B. OneDrive-Platzhalter "Nur online
/// verfügbar") enthält das Feld "Allocated Size" (Offset 40) auch die
/// nicht belegten Sparse-Bereiche. Die tatsächlich belegten Cluster stehen dann
/// im Feld "Total Allocated" (Offset 64).
pub(crate) fn nonresident_data_sizes(attr: &[u8]) -> Option<(u64, u64)> {
    const ATTR_FLAG_COMPRESSION_MASK: u16 = 0x00FF;
    const ATTR_FLAG_SPARSE: u16 = 0x8000;

    let read_u64 = |off: usize| -> Option<u64> {
        Some(u64::from_le_bytes(attr.get(off..off + 8)?.try_into().ok()?))
    };

    let alloc = read_u64(40)?;
    let logical = read_u64(48)?;

    let flags = u16::from_le_bytes([*attr.get(12)?, *attr.get(13)?]);
    let is_sparse_or_compressed = (flags & (ATTR_FLAG_SPARSE | ATTR_FLAG_COMPRESSION_MASK)) != 0;
    if is_sparse_or_compressed {
        if let Some(total_alloc) = read_u64(64) {
            return Some((logical, total_alloc));
        }
    }
    Some((logical, alloc))
}

type MftRecordMaps = (HashMap<u64, RawRecord>, HashMap<u64, Vec<u64>>);

#[cfg(target_os = "windows")]
fn parse_mft_records(
    volume_file: &std::fs::File,
    runs: &[MftRun],
    cluster_size: u64,
    record_size: usize,
    aborted: &Arc<AtomicBool>,
) -> Option<MftRecordMaps> {
    let mut records: HashMap<u64, RawRecord> = HashMap::with_capacity(4_000_000);
    let mut parent_to_children: HashMap<u64, Vec<u64>> = HashMap::with_capacity(4_000_000);

    let mut frn_counter: u64 = 0;
    let chunk_size = 64 * 1024 * 1024;
    let aligned_buf = AlignedBuffer::new(chunk_size, 4096)?;
    let buf_slice = unsafe { std::slice::from_raw_parts_mut(aligned_buf.ptr, chunk_size) };

    for run in runs {
        if aborted.load(Ordering::Relaxed) {
            return None;
        }

        let run_len_bytes = run.length * cluster_size;
        let run_records = run_len_bytes / record_size as u64;

        if run.lcn == -1 {
            frn_counter += run_records;
            continue;
        }

        let mut run_offset_bytes = 0u64;
        while run_offset_bytes < run_len_bytes {
            if aborted.load(Ordering::Relaxed) {
                return None;
            }

            let bytes_to_read = (run_len_bytes - run_offset_bytes).min(chunk_size as u64) as usize;
            let read_offset = run.lcn as u64 * cluster_size + run_offset_bytes;

            let total_read = read_mft_chunk(volume_file, buf_slice, bytes_to_read, read_offset);
            if total_read == 0 {
                break;
            }

            process_mft_chunk(
                &mut buf_slice[..total_read],
                record_size,
                cluster_size,
                &mut frn_counter,
                &mut records,
                &mut parent_to_children,
            );

            run_offset_bytes += total_read as u64;
        }
    }

    Some((records, parent_to_children))
}

#[cfg(target_os = "windows")]
fn read_mft_chunk(
    volume_file: &std::fs::File,
    buf: &mut [u8],
    bytes_to_read: usize,
    read_offset: u64,
) -> usize {
    use std::os::windows::fs::FileExt;
    let mut total_read = 0;
    while total_read < bytes_to_read {
        match volume_file.seek_read(
            &mut buf[total_read..bytes_to_read],
            read_offset + total_read as u64,
        ) {
            Ok(0) => break,
            Ok(n) => total_read += n,
            Err(_) => break,
        }
    }
    total_read
}

#[cfg(target_os = "windows")]
fn process_mft_chunk(
    chunk: &mut [u8],
    record_size: usize,
    cluster_size: u64,
    frn_counter: &mut u64,
    records: &mut HashMap<u64, RawRecord>,
    parent_to_children: &mut HashMap<u64, Vec<u64>>,
) {
    let total_read = chunk.len();
    let mut pos = 0usize;

    while pos + record_size <= total_read {
        let rec = &mut chunk[pos..pos + record_size];
        let frn = *frn_counter;
        *frn_counter += 1;
        pos += record_size;

        if !apply_fixups(rec) || &rec[0..4] != b"FILE" {
            continue;
        }

        let record_flags = u16::from_le_bytes([rec[22], rec[23]]);
        let in_use = (record_flags & 0x01) != 0;
        let is_dir = (record_flags & 0x02) != 0;

        if !in_use {
            continue;
        }

        let masked_frn = frn & 0x0000_FFFF_FFFF_FFFF;
        if masked_frn < 24 {
            continue;
        }

        let Some(attrs) = parse_mft_record_attrs(rec, record_size, cluster_size) else {
            continue;
        };

        records.insert(
            masked_frn,
            RawRecord {
                name: attrs.name.to_string(),
                is_dir,
                is_reparse: attrs.is_reparse,
                mtime: attrs.mtime,
                size: if is_dir { 0 } else { attrs.logical_size },
                allocated_size: if is_dir { 0 } else { attrs.alloc_size },
            },
        );

        if attrs.parent_frn != 0 {
            parent_to_children
                .entry(attrs.parent_frn)
                .or_default()
                .push(masked_frn);
        }
    }
}

#[cfg(target_os = "windows")]
struct AlignedBuffer {
    ptr: *mut u8,
    layout: std::alloc::Layout,
}

#[cfg(target_os = "windows")]
impl AlignedBuffer {
    fn new(size: usize, align: usize) -> Option<Self> {
        let layout = std::alloc::Layout::from_size_align(size, align).ok()?;
        let ptr = unsafe { std::alloc::alloc(layout) };
        if ptr.is_null() {
            return None;
        }
        Some(Self { ptr, layout })
    }
}

#[cfg(target_os = "windows")]
impl Drop for AlignedBuffer {
    fn drop(&mut self) {
        unsafe {
            std::alloc::dealloc(self.ptr, self.layout);
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_fixups(rec: &mut [u8]) -> bool {
    if rec.len() < 48 {
        return false;
    }
    let update_seq_offset = u16::from_le_bytes([rec[4], rec[5]]) as usize;
    let update_seq_size = u16::from_le_bytes([rec[6], rec[7]]) as usize;

    if update_seq_offset + update_seq_size * 2 > rec.len() || update_seq_size == 0 {
        return update_seq_size == 0;
    }

    let signature = [rec[update_seq_offset], rec[update_seq_offset + 1]];
    for i in 1..update_seq_size {
        let sector_end = i * 512 - 2;
        if sector_end + 2 > rec.len() {
            break;
        }
        if rec[sector_end] != signature[0] || rec[sector_end + 1] != signature[1] {
            return false;
        }
        let original_offset = update_seq_offset + i * 2;
        rec[sector_end] = rec[original_offset];
        rec[sector_end + 1] = rec[original_offset + 1];
    }
    true
}

fn process_mft_node(
    frn: u64,
    parent_temp_idx: usize,
    raw_record: &RawRecord,
    temp_nodes: &mut Vec<TempNode>,
    path_to_index: &mut HashMap<String, usize>,
    parent_to_children: &HashMap<u64, Vec<u64>>,
    stack: &mut Vec<(u64, usize)>,
) {
    let parent_path = &temp_nodes[parent_temp_idx].path;
    let path = if parent_path.ends_with('\\') {
        format!("{}{}", parent_path, raw_record.name)
    } else {
        format!("{}\\{}", parent_path, raw_record.name)
    };

    let (is_junction, is_symlink) = if raw_record.is_reparse {
        (raw_record.is_dir, !raw_record.is_dir)
    } else {
        (false, false)
    };

    let child_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name: raw_record.name.to_string(),
        path: path.clone(),
        is_dir: raw_record.is_dir,
        size: if raw_record.is_dir {
            0
        } else {
            raw_record.size
        },
        children_indices: Vec::new(),
        extension: if raw_record.is_dir {
            String::new()
        } else {
            super::utils::get_extension_from_name(&raw_record.name)
        },
        mtime: raw_record.mtime,
        item_count: 0,
        dir_count: 0,
        files_count: 0,
        folders_count: 0,
        allocated_size: if raw_record.is_dir {
            0
        } else {
            raw_record.allocated_size
        },
        file_index: Some(frn),
        is_hardlink_duplicate: false,
        is_virtual: false,
        is_junction,
        is_symlink,
        link_target: None,
        parent_idx: parent_temp_idx,
    });

    temp_nodes[parent_temp_idx].children_indices.push(child_idx);

    if raw_record.is_dir {
        let clean_path = path.trim_end_matches('\\').to_lowercase();
        path_to_index.insert(clean_path, child_idx);

        if let Some(children) = parent_to_children.get(&frn) {
            for &child_frn in children {
                stack.push((child_frn, child_idx));
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn build_mft_tree(
    search_path: &str,
    root_path_lower: &str,
    records: &HashMap<u64, RawRecord>,
    parent_to_children: &HashMap<u64, Vec<u64>>,
    aborted: &Arc<AtomicBool>,
    t0: std::time::Instant,
    progress: &mut dyn FnMut(u64),
) -> Option<(Vec<TempNode>, HashMap<String, usize>)> {
    let start_frn = find_frn_for_path(search_path, parent_to_children, records)?;

    let mut temp_nodes = Vec::with_capacity(records.len() + 1);
    let mut path_to_index = HashMap::with_capacity(records.len() + 1);

    let root_idx = temp_nodes.len();
    temp_nodes.push(TempNode {
        name: std::path::Path::new(search_path)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| search_path.to_string()),
        path: search_path.to_string(),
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
        file_index: Some(start_frn),
        is_hardlink_duplicate: false,
        is_virtual: false,
        is_junction: false,
        is_symlink: false,
        link_target: None,
        parent_idx: root_idx,
    });
    path_to_index.insert(root_path_lower.to_string(), root_idx);

    let mut stack = Vec::with_capacity(1024);
    if let Some(children) = parent_to_children.get(&start_frn) {
        for &child_frn in children {
            stack.push((child_frn, root_idx));
        }
    }

    let mut count: u64 = 0;
    while let Some((frn, parent_temp_idx)) = stack.pop() {
        if aborted.load(Ordering::Relaxed) {
            return None;
        }

        let Some(raw_record) = records.get(&frn) else {
            continue;
        };

        process_mft_node(
            frn,
            parent_temp_idx,
            raw_record,
            &mut temp_nodes,
            &mut path_to_index,
            parent_to_children,
            &mut stack,
        );

        count += 1;
        if count % 50_000 == 0 {
            progress(count);
        }
    }

    if aborted.load(Ordering::Relaxed) {
        return None;
    }

    aggregate_sizes(&mut temp_nodes);
    println!(
        "[TIMING] TOTAL mft_scan: {:.3}s",
        t0.elapsed().as_secs_f64()
    );
    progress(count);

    Some((temp_nodes, path_to_index))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nonresident_header(flags: u16, alloc: u64, logical: u64, total_alloc: u64) -> Vec<u8> {
        let mut h = vec![0u8; 72];
        h[0..4].copy_from_slice(&0x80u32.to_le_bytes());
        h[8] = 1;
        h[12..14].copy_from_slice(&flags.to_le_bytes());
        h[40..48].copy_from_slice(&alloc.to_le_bytes());
        h[48..56].copy_from_slice(&logical.to_le_bytes());
        h[64..72].copy_from_slice(&total_alloc.to_le_bytes());
        h
    }

    #[test]
    fn test_nonresident_data_sizes_regular() {
        let h = nonresident_header(0, 8192, 5000, 0);
        assert_eq!(nonresident_data_sizes(&h), Some((5000, 8192)));
    }

    #[test]
    fn test_nonresident_data_sizes_sparse_cloud_placeholder() {
        // OneDrive "Nur online": 4 GB logisch, keine belegten Cluster
        let four_gb = 4u64 << 30;
        let h = nonresident_header(0x8000, four_gb, four_gb, 0);
        assert_eq!(nonresident_data_sizes(&h), Some((four_gb, 0)));
    }

    #[test]
    fn test_nonresident_data_sizes_compressed() {
        let h = nonresident_header(0x0001, 65536, 60000, 16384);
        assert_eq!(nonresident_data_sizes(&h), Some((60000, 16384)));
    }

    #[test]
    fn test_nonresident_data_sizes_truncated() {
        assert_eq!(nonresident_data_sizes(&[0u8; 50]), None);
        // Sparse-Flag ohne Total-Allocated-Feld -> Fallback auf Allocated Size
        let h = nonresident_header(0x8000, 4096, 100, 0);
        assert_eq!(nonresident_data_sizes(&h[..56]), Some((100, 4096)));
    }

    #[test]
    fn test_extract_drive_letter() {
        assert_eq!(extract_drive_letter("C:\\Windows"), Some("C:".to_string()));
        assert_eq!(
            extract_drive_letter("d:\\data\\files"),
            Some("D:".to_string())
        );
        assert_eq!(extract_drive_letter(r"\\?\E:\path"), Some("E:".to_string()));
        assert_eq!(extract_drive_letter("relative/path"), None);
    }

    #[test]
    fn test_extract_path_normal_components() {
        let path = std::path::Path::new("C:\\Users\\Admin\\Documents");
        let comps = extract_path_normal_components(path);
        assert_eq!(comps, vec!["users", "admin", "documents"]);
    }

    #[test]
    fn test_find_frn_for_path_root() {
        let parent_to_children = HashMap::new();
        let records = HashMap::new();
        assert_eq!(
            find_frn_for_path("C:\\", &parent_to_children, &records),
            Some(5)
        );
    }

    #[test]
    fn test_find_frn_for_path_nested() {
        let mut parent_to_children = HashMap::new();
        let mut records = HashMap::new();

        parent_to_children.insert(5, vec![100]);
        records.insert(
            100,
            RawRecord {
                name: "folder".into(),
                is_dir: true,
                is_reparse: false,
                mtime: 0.0,
                size: 0,
                allocated_size: 0,
            },
        );

        assert_eq!(
            find_frn_for_path("C:\\folder", &parent_to_children, &records),
            Some(100)
        );
        assert_eq!(
            find_frn_for_path("C:\\nonexistent", &parent_to_children, &records),
            None
        );
    }
}
