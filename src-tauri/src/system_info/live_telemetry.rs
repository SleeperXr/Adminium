//! # High-Frequency Live Telemetry Engine
//!
//! Provides Win32 64-bit NDIS 6+ Network I/O (`GetIfTable2`), CPU utilization sampling,
//! disk load (see `disk_telemetry`) and vendor-neutral GPU readings (see `gpu_telemetry`).

#![allow(non_camel_case_types, clippy::upper_case_acronyms)]

use super::types::{GpuDeviceLive, LiveMonitorData, NetDeviceLive, RamMetrics, VitalStats};
use super::{disk_telemetry, gpu_telemetry};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;

static LAST_CPU_TIME: AtomicU64 = AtomicU64::new(0);
static LAST_IDLE_TIME: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "windows")]
extern "system" {
    fn GetSystemTimes(
        lp_idle_time: *mut u64,
        lp_kernel_time: *mut u64,
        lp_user_time: *mut u64,
    ) -> i32;
}

pub fn calculate_cpu_pct() -> f64 {
    #[cfg(target_os = "windows")]
    {
        let mut idle_time: u64 = 0;
        let mut kernel_time: u64 = 0;
        let mut user_time: u64 = 0;

        let ok = unsafe { GetSystemTimes(&mut idle_time, &mut kernel_time, &mut user_time) };

        if ok == 0 {
            return 0.0;
        }

        let total_time = kernel_time + user_time;
        let prev_total = LAST_CPU_TIME.swap(total_time, Ordering::SeqCst);
        let prev_idle = LAST_IDLE_TIME.swap(idle_time, Ordering::SeqCst);

        if prev_total == 0 || total_time <= prev_total {
            return 0.0;
        }

        let total_diff = total_time - prev_total;
        let idle_diff = idle_time.saturating_sub(prev_idle);

        if total_diff == 0 {
            return 0.0;
        }

        let busy_diff = total_diff.saturating_sub(idle_diff);
        let pct = (busy_diff as f64 / total_diff as f64) * 100.0;
        pct.clamp(0.0, 100.0)
    }
    #[cfg(not(target_os = "windows"))]
    {
        0.0
    }
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct MEMORYSTATUSEX {
    dw_length: u32,
    dw_memory_load: u32,
    ull_total_phys: u64,
    ull_avail_phys: u64,
    ull_total_page_file: u64,
    ull_avail_page_file: u64,
    ull_total_virtual: u64,
    ull_avail_virtual: u64,
    ull_avail_extended_virtual: u64,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct PERFORMANCE_INFORMATION {
    cb: u32,
    commit_total: usize,
    commit_limit: usize,
    commit_peak: usize,
    physical_total: usize,
    physical_available: usize,
    system_cache: usize,
    kernel_total: usize,
    kernel_paged: usize,
    kernel_nonpaged: usize,
    page_size: usize,
    handle_count: u32,
    process_count: u32,
    thread_count: u32,
}

/// Shown for values the firmware does not report.
const UNKNOWN: &str = "Unbekannt";

#[derive(Clone, Debug)]
pub struct RamHardwareDetails {
    pub speed: String,
    pub slots: String,
    pub form_factor: String,
}

static RAM_HW_CACHE: std::sync::OnceLock<RamHardwareDetails> = std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
extern "system" {
    fn GlobalMemoryStatusEx(lp_buffer: *mut MEMORYSTATUSEX) -> i32;
    fn GetPerformanceInfo(p_performance_information: *mut PERFORMANCE_INFORMATION, cb: u32) -> i32;
    fn GetSystemFirmwareTable(
        firmware_table_provider_signature: u32,
        firmware_table_id: u32,
        firmware_table_buffer: *mut u8,
        buffer_size: u32,
    ) -> u32;
}

#[cfg(target_os = "windows")]
fn find_smbios_next_structure(table_data: &[u8], cursor: usize, struct_len: usize) -> usize {
    let mut string_cursor = cursor + struct_len;
    while string_cursor + 1 < table_data.len() {
        if table_data[string_cursor] == 0 && table_data[string_cursor + 1] == 0 {
            return string_cursor + 2;
        }
        string_cursor += 1;
    }
    string_cursor
}

#[cfg(target_os = "windows")]
fn parse_smbios_type_16(formatted: &[u8], total_slots: &mut u32) {
    if formatted.len() >= 15 {
        let num_devices = u16::from_le_bytes([formatted[13], formatted[14]]) as u32;
        if num_devices > 0 {
            *total_slots = (*total_slots).max(num_devices);
        }
    }
}

#[cfg(target_os = "windows")]
#[derive(Default)]
struct SmbiosRamMetrics {
    total_slots: u32,
    memory_devices: u32,
    installed_sticks: u32,
    detected_form_factor: String,
    max_speed: u32,
}

#[cfg(target_os = "windows")]
fn extract_memory_device_speed(formatted: &[u8]) -> u32 {
    let conf_speed = formatted
        .get(21..23)
        .map(|b| u16::from_le_bytes([b[0], b[1]]) as u32)
        .unwrap_or(0);

    if conf_speed > 0 && conf_speed != 0xFFFF {
        return conf_speed;
    }

    if conf_speed == 0xFFFF {
        if let Some(b) = formatted.get(36..40) {
            let ext_speed = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
            if ext_speed > 0 {
                return ext_speed;
            }
        }
    }

    formatted
        .get(19..21)
        .map(|b| u16::from_le_bytes([b[0], b[1]]) as u32)
        .filter(|&s| s > 0 && s != 0xFFFF)
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn parse_smbios_type_17(formatted: &[u8], metrics: &mut SmbiosRamMetrics) {
    metrics.memory_devices += 1;
    let size_field = formatted
        .get(12..14)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
        .unwrap_or(0);

    if size_field == 0 || size_field == 0xFFFF {
        return;
    }

    metrics.installed_sticks += 1;

    if formatted.len() >= 15 && metrics.detected_form_factor.is_empty() {
        metrics.detected_form_factor = match formatted[14] {
            0x09 => "DIMM".to_string(),
            0x0B => "Verlötet".to_string(),
            0x0C => "RIMM".to_string(),
            0x0D => "SODIMM".to_string(),
            0x0E => "SRIMM".to_string(),
            0x0F => "FB-DIMM".to_string(),
            0x10 => "Die".to_string(),
            _ => UNKNOWN.to_string(),
        };
    }

    let speed = extract_memory_device_speed(formatted);
    if speed > 0 {
        metrics.max_speed = metrics.max_speed.max(speed);
    }
}

#[cfg(target_os = "windows")]
fn scan_smbios_tables(table_data: &[u8], metrics: &mut SmbiosRamMetrics) {
    let mut cursor = 0;
    while cursor + 4 <= table_data.len() {
        let struct_type = table_data[cursor];
        let struct_len = table_data[cursor + 1] as usize;
        if struct_len < 4 || cursor + struct_len > table_data.len() {
            break;
        }

        let formatted = &table_data[cursor..cursor + struct_len];
        match struct_type {
            16 => parse_smbios_type_16(formatted, &mut metrics.total_slots),
            17 => parse_smbios_type_17(formatted, metrics),
            _ => {}
        }

        cursor = find_smbios_next_structure(table_data, cursor, struct_len);
    }
}

#[cfg(target_os = "windows")]
fn read_smbios_ram_info() -> Option<RamHardwareDetails> {
    const RSMB: u32 = u32::from_be_bytes(*b"RSMB");
    let size = unsafe { GetSystemFirmwareTable(RSMB, 0, std::ptr::null_mut(), 0) };
    if size == 0 {
        return None;
    }

    let mut buf = vec![0u8; size as usize];
    let read = unsafe { GetSystemFirmwareTable(RSMB, 0, buf.as_mut_ptr(), size) };
    if read == 0 || read > size || buf.len() < 8 {
        return None;
    }

    let table_len = u32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
    let table_data = if buf.len() >= 8 + table_len {
        &buf[8..8 + table_len]
    } else {
        &buf[8..]
    };

    let mut metrics = SmbiosRamMetrics::default();
    scan_smbios_tables(table_data, &mut metrics);

    if metrics.installed_sticks == 0 && metrics.max_speed == 0 {
        return None;
    }

    let speed_str = if metrics.max_speed > 0 {
        format!("{} MT/s", metrics.max_speed)
    } else {
        UNKNOWN.to_string()
    };

    // Every slot has its own type 17 entry, also when it is empty.
    let total_slots = metrics.total_slots.max(metrics.memory_devices);
    let slots_str = format!("{} von {}", metrics.installed_sticks, total_slots);
    let form_factor_str = if !metrics.detected_form_factor.is_empty() {
        metrics.detected_form_factor
    } else {
        UNKNOWN.to_string()
    };

    Some(RamHardwareDetails {
        speed: speed_str,
        slots: slots_str,
        form_factor: form_factor_str,
    })
}

pub fn get_ram_hardware_details() -> RamHardwareDetails {
    RAM_HW_CACHE
        .get_or_init(|| {
            #[cfg(target_os = "windows")]
            {
                if let Some(details) = read_smbios_ram_info() {
                    return details;
                }
            }
            RamHardwareDetails {
                speed: UNKNOWN.to_string(),
                slots: UNKNOWN.to_string(),
                form_factor: UNKNOWN.to_string(),
            }
        })
        .clone()
}

#[cfg(target_os = "windows")]
fn compute_ram_pool_stats(perf: &PERFORMANCE_INFORMATION) -> (f64, f64, f64, f64, f64) {
    let page_size_kb = if perf.page_size > 0 {
        perf.page_size as f64 / 1024.0
    } else {
        4.0
    };
    let denom = 1024.0 * 1024.0;
    (
        (perf.system_cache as f64 * page_size_kb) / denom,
        (perf.commit_total as f64 * page_size_kb) / denom,
        (perf.commit_limit as f64 * page_size_kb) / denom,
        (perf.kernel_paged as f64 * page_size_kb) / denom,
        (perf.kernel_nonpaged as f64 * page_size_kb) / denom,
    )
}

pub fn get_ram_live_metrics() -> RamMetrics {
    let hw = get_ram_hardware_details();

    #[cfg(target_os = "windows")]
    {
        let mut status = MEMORYSTATUSEX {
            dw_length: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        let ok = unsafe { GlobalMemoryStatusEx(&mut status) };

        let mut perf = PERFORMANCE_INFORMATION {
            cb: std::mem::size_of::<PERFORMANCE_INFORMATION>() as u32,
            ..Default::default()
        };
        let _ = unsafe {
            GetPerformanceInfo(
                &mut perf,
                std::mem::size_of::<PERFORMANCE_INFORMATION>() as u32,
            )
        };

        if ok != 0 {
            let total_gb = status.ull_total_phys as f64 / (1024.0 * 1024.0 * 1024.0);
            let avail_gb = status.ull_avail_phys as f64 / (1024.0 * 1024.0 * 1024.0);
            let used_gb = (total_gb - avail_gb).max(0.0);
            let percent = status.dw_memory_load as f64;

            let (cached_gb, committed_gb, commit_limit_gb, paged_pool_gb, nonpaged_pool_gb) =
                compute_ram_pool_stats(&perf);

            return RamMetrics {
                percent,
                used_gb,
                total_gb,
                cached_gb,
                committed_gb,
                commit_limit_gb,
                paged_pool_gb,
                nonpaged_pool_gb,
                speed: hw.speed,
                slots: hw.slots,
                form_factor: hw.form_factor,
            };
        }
    }
    RamMetrics {
        percent: 0.0,
        used_gb: 0.0,
        total_gb: 0.0,
        cached_gb: 0.0,
        committed_gb: 0.0,
        commit_limit_gb: 0.0,
        paged_pool_gb: 0.0,
        nonpaged_pool_gb: 0.0,
        speed: hw.speed,
        slots: hw.slots,
        form_factor: hw.form_factor,
    }
}

pub struct GpuLiveMetrics {
    pub usage: f64,
    pub temp: f64,
    pub vram_used_mb: u64,
    pub vram_total_mb: u64,
    pub name: String,
    /// False when no GPU could be read at all.
    pub detected: bool,
    pub devices: Vec<GpuDeviceLive>,
}

/// Primary GPU (discrete before integrated) plus every adapter, for any vendor.
pub fn get_gpu_live_metrics() -> GpuLiveMetrics {
    let devices = gpu_telemetry::sample_gpus();
    if let Some(primary) = devices.first() {
        return GpuLiveMetrics {
            usage: primary.usage,
            temp: primary.temp,
            vram_used_mb: primary.vram_used_mb,
            vram_total_mb: primary.vram_total_mb,
            name: primary.name.clone(),
            detected: true,
            devices,
        };
    }
    nvidia_smi_live_metrics()
}

/// Fallback for systems without DXGI adapters or GPU performance counters.
fn nvidia_smi_live_metrics() -> GpuLiveMetrics {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let output = std::process::Command::new("nvidia-smi")
            .args([
                "--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total,name",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        if let Ok(out) = output {
            if out.status.success() {
                let stdout = String::from_utf8_lossy(&out.stdout);
                let first_line = stdout.lines().next().unwrap_or("");
                let parts: Vec<&str> = first_line.split(',').map(|s| s.trim()).collect();
                if parts.len() >= 5 {
                    let usage = parts[0].parse::<f64>().unwrap_or(0.0);
                    let temp = parts[1].parse::<f64>().unwrap_or(0.0);
                    let vram_used_mb = parts[2].parse::<u64>().unwrap_or(0);
                    let vram_total_mb = parts[3].parse::<u64>().unwrap_or(0);
                    let name = parts[4].to_string();

                    return GpuLiveMetrics {
                        usage,
                        temp,
                        vram_used_mb,
                        vram_total_mb,
                        name,
                        detected: true,
                        devices: Vec::new(),
                    };
                }
            }
        }
    }
    GpuLiveMetrics {
        usage: 0.0,
        temp: 0.0,
        vram_used_mb: 0,
        vram_total_mb: 0,
        name: "Grafikkarte".to_string(),
        detected: false,
        devices: Vec::new(),
    }
}

/// Byte counters of one network interface since it came up.
#[derive(Clone, Debug)]
struct NetCounters {
    luid: u64,
    name: String,
    alias: Option<String>,
    link_speed_mbps: u64,
    is_up: bool,
    /// Physical adapter, as opposed to VPN, Hyper-V switch or tunnel interfaces.
    is_hardware: bool,
    rx_bytes: u64,
    tx_bytes: u64,
}

struct NetSample {
    taken: Instant,
    bytes_by_luid: HashMap<u64, (u64, u64)>,
}

static LAST_NET_SAMPLE: Mutex<Option<NetSample>> = Mutex::new(None);

struct NetRates {
    tx_bytes_sec: u64,
    rx_bytes_sec: u64,
    adapter_name: String,
    adapters: Vec<NetDeviceLive>,
}

/// Turns two counter readings into rates. The totals only add up physical
/// adapters, because VPN and vSwitch traffic passes through them a second time.
fn network_rates(
    previous: &HashMap<u64, (u64, u64)>,
    current: &[NetCounters],
    elapsed_secs: f64,
) -> NetRates {
    let per_second = |now: u64, before: u64| -> u64 {
        if elapsed_secs <= 0.0 {
            return 0;
        }
        (now.saturating_sub(before) as f64 / elapsed_secs).round() as u64
    };
    let has_hardware = current.iter().any(|c| c.is_hardware && c.is_up);

    let mut rates = NetRates {
        tx_bytes_sec: 0,
        rx_bytes_sec: 0,
        adapter_name: String::new(),
        adapters: Vec::with_capacity(current.len()),
    };
    let mut busiest = None;
    for counters in current {
        // An interface seen for the first time has no rate yet.
        let (rx, tx) = previous
            .get(&counters.luid)
            .map(|&(rx, tx)| {
                (
                    per_second(counters.rx_bytes, rx),
                    per_second(counters.tx_bytes, tx),
                )
            })
            .unwrap_or((0, 0));

        if counters.is_up && (counters.is_hardware || !has_hardware) {
            rates.rx_bytes_sec += rx;
            rates.tx_bytes_sec += tx;
            if busiest.map_or(true, |most| rx + tx > most) {
                busiest = Some(rx + tx);
                rates.adapter_name = counters.name.clone();
            }
        }
        rates.adapters.push(NetDeviceLive {
            name: counters.name.clone(),
            alias: counters.alias.clone(),
            send_bytes_sec: tx,
            recv_bytes_sec: rx,
            link_speed_mbps: counters.link_speed_mbps,
            is_active: counters.is_up,
        });
    }
    if rates.adapter_name.is_empty() {
        rates.adapter_name = "Kein Netzwerk".to_string();
    }
    rates
}

#[cfg(target_os = "windows")]
fn read_network_counters() -> Vec<NetCounters> {
    use windows::Win32::NetworkManagement::IpHelper::{
        FreeMibTable, GetIfTable2, MIB_IF_ROW2, MIB_IF_TABLE2,
    };
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;

    /// Ethernet, WLAN, virtual (WireGuard, TAP) and PPP (mobile, VPN).
    const SUPPORTED_IF_TYPES: [u32; 4] = [6, 71, 53, 23];
    const FLAG_HARDWARE: u8 = 0b01;
    const FLAG_FILTER: u8 = 0b10;

    fn wide_to_string(text: &[u16]) -> String {
        let len = text.iter().position(|&c| c == 0).unwrap_or(text.len());
        String::from_utf16_lossy(&text[..len]).trim().to_string()
    }

    fn counters_from_row(row: &MIB_IF_ROW2) -> Option<NetCounters> {
        let flags = row.InterfaceAndOperStatusFlags._bitfield;
        if !SUPPORTED_IF_TYPES.contains(&row.Type) || flags & FLAG_FILTER != 0 {
            return None;
        }
        let alias = Some(wide_to_string(&row.Alias)).filter(|alias| !alias.is_empty());
        // Disconnected adapters report u64::MAX as their speed.
        let bits_per_sec = Some(row.ReceiveLinkSpeed)
            .filter(|&speed| speed != u64::MAX)
            .unwrap_or(0);
        Some(NetCounters {
            // SAFETY: both members of the union cover the same 64 bits.
            luid: unsafe { row.InterfaceLuid.Value },
            name: alias
                .clone()
                .unwrap_or_else(|| wide_to_string(&row.Description)),
            alias,
            link_speed_mbps: bits_per_sec / 1_000_000,
            is_up: row.OperStatus == IfOperStatusUp,
            is_hardware: flags & FLAG_HARDWARE != 0,
            rx_bytes: row.InOctets,
            tx_bytes: row.OutOctets,
        })
    }

    let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    // SAFETY: GetIfTable2 allocates the table; it is only read before FreeMibTable
    // and holds `NumEntries` rows behind the one-element array.
    unsafe {
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return Vec::new();
        }
        let first_row = std::ptr::addr_of!((*table).Table).cast::<MIB_IF_ROW2>();
        let rows = std::slice::from_raw_parts(first_row, (*table).NumEntries as usize);
        let counters = rows.iter().filter_map(counters_from_row).collect();
        FreeMibTable(table.cast());
        counters
    }
}

#[cfg(not(target_os = "windows"))]
fn read_network_counters() -> Vec<NetCounters> {
    Vec::new()
}

/// Network rates since the previous call; the first call has none and returns 0.
fn sample_network() -> NetRates {
    let current = read_network_counters();
    let sample = NetSample {
        taken: Instant::now(),
        bytes_by_luid: current
            .iter()
            .map(|c| (c.luid, (c.rx_bytes, c.tx_bytes)))
            .collect(),
    };
    let taken = sample.taken;
    let previous = LAST_NET_SAMPLE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .replace(sample);
    match previous {
        Some(previous) => network_rates(
            &previous.bytes_by_luid,
            &current,
            taken.duration_since(previous.taken).as_secs_f64(),
        ),
        None => network_rates(&HashMap::new(), &current, 0.0),
    }
}

pub fn get_network_io() -> Result<(u64, u64, String), String> {
    let rates = sample_network();
    Ok((rates.rx_bytes_sec, rates.tx_bytes_sec, rates.adapter_name))
}

pub fn parse_nvidia_smi_output(out_str: &str) -> (String, String) {
    let parts: Vec<&str> = out_str.split(',').collect();
    if parts.len() >= 2 {
        let usage_str = parts[0].trim();
        let temp_str = parts[1].trim();
        if !usage_str.is_empty() && !temp_str.is_empty() {
            let usage = if usage_str.ends_with('%') {
                usage_str.to_string()
            } else {
                format!("{}%", usage_str)
            };
            let temp = if temp_str.ends_with("°C") {
                temp_str.to_string()
            } else {
                format!("{}°C", temp_str)
            };
            return (usage, temp);
        }
    }
    ("N/A".to_string(), "N/A".to_string())
}

pub fn get_vital_stats() -> Result<VitalStats, String> {
    let cpu_usage = calculate_cpu_pct();
    let ram = get_ram_live_metrics();
    let gpu = get_gpu_live_metrics();

    let gpu_usage = if gpu.detected {
        format!("{}%", gpu.usage.round())
    } else {
        "N/A".to_string()
    };
    let gpu_temp = if gpu.temp > 0.0 {
        format!("{} °C", gpu.temp)
    } else {
        "N/A".to_string()
    };

    Ok(VitalStats {
        cpu_usage,
        ram_percent: ram.percent,
        gpu_usage,
        gpu_temp,
    })
}

/// Returns the CPU temperature in degrees Celsius if available from hardware thermal zones,
/// or 0.0 when no sensor is accessible without kernel-mode drivers (formatted as "N/A" in UI).
///
/// # Architectural Rationale: User Mode vs. Kernel Mode (Ring 0)
/// CPU core thermal diodes (Intel DTS, AMD Ryzen Tctl/Tdie via SMU) sit directly on the CPU silicon
/// and can only be read via Model-Specific Registers (e.g. `RDMSR 0x19C`) or PCI configuration space.
/// Executing `RDMSR` in user space (Ring 3) triggers an immediate General Protection Fault (`#GP`).
/// Windows provides no native user-mode API for CPU core diodes.
///
/// Third-party utilities (HWiNFO, Core Temp, LibreHardwareMonitor) install and run proprietary
/// kernel-mode drivers (`.sys`). Adminium strictly adheres to the "Zero-Footprint / No-Trace"
/// principle: no kernel drivers are deployed on customer systems to eliminate BSOD
/// risks, Windows 11 HVCI / driver blocklist collisions, and EDR/antivirus alert escalations.
fn sample_cpu_temperature() -> f64 {
    0.0
}

pub async fn get_live_monitor_data() -> Result<LiveMonitorData, String> {
    let cpu_pct = calculate_cpu_pct();
    let ram = get_ram_live_metrics();
    let gpu = get_gpu_live_metrics();
    let disk = disk_telemetry::sample_disks();
    let network = sample_network();

    let cpu_temp = sample_cpu_temperature();
    let timestamp_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    Ok(LiveMonitorData {
        cpu_usage: cpu_pct,
        cpu_temp,
        ram_percent: ram.percent,
        ram_used_gb: ram.used_gb,
        ram_total_gb: ram.total_gb,
        ram_cached_gb: ram.cached_gb,
        ram_committed_gb: ram.committed_gb,
        ram_commit_limit_gb: ram.commit_limit_gb,
        ram_paged_pool_gb: ram.paged_pool_gb,
        ram_nonpaged_pool_gb: ram.nonpaged_pool_gb,
        ram_speed: ram.speed,
        ram_slots: ram.slots,
        ram_form_factor: ram.form_factor,
        gpu_usage: gpu.usage,
        gpu_temp: gpu.temp,
        gpu_vram_used_mb: gpu.vram_used_mb,
        gpu_vram_total_mb: gpu.vram_total_mb,
        gpu_name: gpu.name,
        gpus: gpu.devices,
        disk_read_bytes_sec: disk.read_bytes_sec,
        disk_write_bytes_sec: disk.write_bytes_sec,
        disk_active_pct: disk.active_pct,
        disks: disk.disks,
        net_send_bytes_sec: network.tx_bytes_sec,
        net_recv_bytes_sec: network.rx_bytes_sec,
        net_adapter_name: network.adapter_name,
        adapters: network.adapters,
        timestamp_ms,
    })
}

async fn get_or_create_snapshots_dir() -> Result<std::path::PathBuf, String> {
    let local_app_data = std::env::var("LOCALAPPDATA").map_err(|e| e.to_string())?;
    let folder_path = std::path::Path::new(&local_app_data)
        .join("Adminium")
        .join("snapshots");
    tokio::fs::create_dir_all(&folder_path)
        .await
        .map_err(|e| e.to_string())?;
    Ok(folder_path)
}

pub async fn export_monitor_snapshot(data: LiveMonitorData) -> Result<String, String> {
    let folder_path = get_or_create_snapshots_dir().await?;
    let file_name = format!("snapshot_{}.json", data.timestamp_ms);
    let file_path = folder_path.join(file_name);
    let file_path_str = file_path.to_string_lossy().to_string();

    let json_content = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    tokio::fs::write(&file_path, json_content.as_bytes())
        .await
        .map_err(|e| e.to_string())?;

    Ok(file_path_str)
}

pub async fn export_monitor_csv(data_points: Vec<LiveMonitorData>) -> Result<String, String> {
    let folder_path = get_or_create_snapshots_dir().await?;
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let file_name = format!("monitor_export_{}.csv", timestamp);
    let file_path = folder_path.join(file_name);
    let file_path_str = file_path.to_string_lossy().to_string();

    let mut csv_buf = Vec::new();
    csv_buf.extend_from_slice(&[0xEF, 0xBB, 0xBF]);

    {
        let mut writer = csv::WriterBuilder::new()
            .delimiter(b';')
            .has_headers(true)
            .from_writer(&mut csv_buf);

        writer
            .write_record([
                "Zeitstempel (ms)",
                "CPU Auslastung (%)",
                "CPU Temp (°C)",
                "RAM Auslastung (%)",
                "RAM Verwendet (GB)",
                "RAM Gesamt (GB)",
                "GPU Auslastung (%)",
                "GPU Temp (°C)",
                "VRAM Verwendet (MB)",
                "VRAM Gesamt (MB)",
                "Disk Lesen (B/s)",
                "Disk Schreiben (B/s)",
                "Disk Aktivitaet (%)",
                "Net Senden (B/s)",
                "Net Empfangen (B/s)",
                "Net Adapter",
            ])
            .map_err(|e| e.to_string())?;

        for dp in data_points {
            writer
                .write_record([
                    dp.timestamp_ms.to_string(),
                    dp.cpu_usage.to_string(),
                    dp.cpu_temp.to_string(),
                    dp.ram_percent.to_string(),
                    dp.ram_used_gb.to_string(),
                    dp.ram_total_gb.to_string(),
                    dp.gpu_usage.to_string(),
                    dp.gpu_temp.to_string(),
                    dp.gpu_vram_used_mb.to_string(),
                    dp.gpu_vram_total_mb.to_string(),
                    dp.disk_read_bytes_sec.to_string(),
                    dp.disk_write_bytes_sec.to_string(),
                    dp.disk_active_pct.to_string(),
                    dp.net_send_bytes_sec.to_string(),
                    dp.net_recv_bytes_sec.to_string(),
                    dp.net_adapter_name.clone(),
                ])
                .map_err(|e| e.to_string())?;
        }

        writer.flush().map_err(|e| e.to_string())?;
    }

    tokio::fs::write(&file_path, &csv_buf)
        .await
        .map_err(|e| e.to_string())?;

    Ok(file_path_str)
}

pub async fn open_snapshots_folder() -> Result<(), String> {
    use std::process::Command;
    let folder_path = get_or_create_snapshots_dir().await?;

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(folder_path.to_string_lossy().to_string())
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counters(luid: u64, name: &str, is_hardware: bool, rx: u64, tx: u64) -> NetCounters {
        NetCounters {
            luid,
            name: name.to_string(),
            alias: Some(name.to_string()),
            link_speed_mbps: 1000,
            is_up: true,
            is_hardware,
            rx_bytes: rx,
            tx_bytes: tx,
        }
    }

    #[test]
    fn network_rates_use_the_difference_between_two_samples() {
        let previous = HashMap::from([(1, (1_000, 500)), (2, (10_000, 0)), (3, (0, 0))]);
        let current = [
            counters(1, "Ethernet", true, 3_000, 1_500),
            counters(2, "WLAN", true, 10_000, 0),
            counters(3, "VPN", false, 2_000, 1_000),
            // Not in the previous sample, so its total is no rate.
            counters(4, "USB", true, 9_999_999, 9_999_999),
        ];
        let rates = network_rates(&previous, &current, 2.0);
        assert_eq!((rates.rx_bytes_sec, rates.tx_bytes_sec), (1_000, 500));
        assert_eq!(rates.adapter_name, "Ethernet");
        assert_eq!(rates.adapters.len(), 4);
        assert_eq!(rates.adapters[2].recv_bytes_sec, 1_000);
        assert_eq!(rates.adapters[3].recv_bytes_sec, 0);
    }

    #[test]
    fn network_rates_survive_counter_resets_and_missing_adapters() {
        let previous = HashMap::from([(1, (5_000, 5_000))]);
        let rates = network_rates(&previous, &[counters(1, "Ethernet", true, 10, 10)], 1.0);
        assert_eq!((rates.rx_bytes_sec, rates.tx_bytes_sec), (0, 0));
        assert_eq!(
            network_rates(&previous, &[], 1.0).adapter_name,
            "Kein Netzwerk"
        );
    }

    #[test]
    fn test_ram_hardware_details_query() {
        let details = get_ram_hardware_details();
        println!("Detected RAM HW Details: {:?}", details);
        assert!(!details.speed.is_empty());
        assert!(!details.slots.is_empty());
        assert!(!details.form_factor.is_empty());
    }
}
