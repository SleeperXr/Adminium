//! # System Info DTOs & Types
//!
//! Data transfer structures for system hardware, network, security, power, and disk telemetry.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct GpuInfo {
    pub name: String,
    pub driver: String,
    pub memory: String,
    pub source: String,
    pub usage: Option<String>,
    pub temp: Option<String>,
    pub clock: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct DiskInfo {
    pub drive: String,
    pub fstype: String,
    pub total: String,
    pub free: String,
    pub used: String,
    pub percent: f64,
    /// `None` when the disk reports no health state.
    pub smart_ok: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AdapterInfo {
    pub name: String,
    pub description: Option<String>,
    pub ipv4: Option<String>,
    pub netmask: Option<String>,
    pub ipv6: Option<String>,
    pub mac: Option<String>,
    pub speed: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SystemInfoResponse {
    pub hostname: String,
    pub username: String,
    pub os_name: String,
    pub os_version: String,
    pub os_build: String,
    pub bios_serial: Option<String>,
    pub domain: Option<String>,
    pub boot_mode: String,
    pub uptime: String,
    pub cpu_name: String,
    pub physical_cores: u32,
    pub logical_cores: u32,
    pub ram_total: String,
    pub ram_available: String,
    pub ram_usage_pct: f64,
    pub gpus: Vec<GpuInfo>,
    pub disks: Vec<DiskInfo>,
    pub adapters: Vec<AdapterInfo>,
    pub main_ip: String,
    pub gateway: String,
    pub dns_server: String,
    pub dns_suffix: Option<String>,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AvProduct {
    pub name: String,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct TpmInfo {
    pub present: bool,
    pub ready: bool,
    pub version: String,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct UpdatesInfo {
    pub last: String,
    pub reboot: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SecurityInfoResponse {
    pub antivirus: Vec<AvProduct>,
    pub firewall: String,
    pub bitlocker: String,
    pub tpm: TpmInfo,
    pub updates: UpdatesInfo,
    pub secureboot: bool,
    pub blacklotus: String,
    pub entra: String,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct DiskDeviceLive {
    pub index: u32,
    pub drive_letter: String,
    pub name: String,
    pub read_bytes_sec: u64,
    pub write_bytes_sec: u64,
    pub active_pct: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct NetDeviceLive {
    pub name: String,
    pub alias: Option<String>,
    pub send_bytes_sec: u64,
    pub recv_bytes_sec: u64,
    pub link_speed_mbps: u64,
    pub is_active: bool,
}

/// Live readings of one hardware GPU, whatever the vendor.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct GpuDeviceLive {
    pub name: String,
    pub vendor: String,
    pub usage: f64,
    /// 0 when the driver reports no temperature (most integrated GPUs).
    pub temp: f64,
    pub vram_used_mb: u64,
    pub vram_total_mb: u64,
    /// Integrated GPUs draw on shared system memory, so their VRAM figures include it.
    pub integrated: bool,
}

// The snapshot/CSV export sends back only part of the fields, so missing ones default.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct LiveMonitorData {
    pub cpu_usage: f64,
    pub cpu_temp: f64,
    pub ram_percent: f64,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub ram_cached_gb: f64,
    pub ram_committed_gb: f64,
    pub ram_commit_limit_gb: f64,
    pub ram_paged_pool_gb: f64,
    pub ram_nonpaged_pool_gb: f64,
    pub ram_speed: String,
    pub ram_slots: String,
    pub ram_form_factor: String,
    pub gpu_usage: f64,
    pub gpu_temp: f64,
    pub gpu_vram_used_mb: u64,
    pub gpu_vram_total_mb: u64,
    pub gpu_name: String,
    /// Every hardware GPU; the `gpu_*` fields above mirror the primary one.
    pub gpus: Vec<GpuDeviceLive>,
    pub disk_read_bytes_sec: u64,
    pub disk_write_bytes_sec: u64,
    pub disk_active_pct: f64,
    pub disks: Vec<DiskDeviceLive>,
    pub net_send_bytes_sec: u64,
    pub net_recv_bytes_sec: u64,
    pub net_adapter_name: String,
    pub adapters: Vec<NetDeviceLive>,
    pub timestamp_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct PowerPlan {
    pub guid: String,
    pub name: String,
    pub active: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct PowerSettingsResponse {
    pub button: String,
    pub lid: String,
    #[serde(rename = "fastStart")]
    pub fast_start: bool,
    pub plans: Vec<PowerPlan>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct UsbDevice {
    pub name: String,
    pub category: String,
    pub r#type: String,
    pub manufacturer: String,
    pub speed: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct VitalStats {
    pub cpu_usage: f64,
    pub ram_percent: f64,
    pub gpu_usage: String,
    pub gpu_temp: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct RamMetrics {
    pub percent: f64,
    pub used_gb: f64,
    pub total_gb: f64,
    pub cached_gb: f64,
    pub committed_gb: f64,
    pub commit_limit_gb: f64,
    pub paged_pool_gb: f64,
    pub nonpaged_pool_gb: f64,
    pub speed: String,
    pub slots: String,
    pub form_factor: String,
}
