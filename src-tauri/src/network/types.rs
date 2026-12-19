use super::ip_input::{optional_ipv4, optional_prefix, PrefixLength};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::Arc;
use tokio::sync::Mutex;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct HostInfo {
    pub ip: String,
    /// Best name for the table: NetBIOS, else DNS, else mDNS (see `names`).
    pub hostname: String,
    pub mac: String,
    pub status: String,
    pub ports: Vec<String>,
    pub vendor: String,
    /// Every name source on its own, so the table can show the DNS name next
    /// to a NetBIOS name that differs from it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub netbios_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dns_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mdns_name: Option<String>,
    /// Workgroup or domain the host announces via NetBIOS.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workgroup: Option<String>,
    /// Round-trip time of the ICMP echo, when the host answered one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rtt_ms: Option<u32>,
}

/// A secondary address on the same adapter; rows without an address are skipped.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ExtraIp {
    #[serde(with = "optional_ipv4")]
    #[cfg_attr(test, ts(type = "string"))]
    pub ip: Option<Ipv4Addr>,
    #[serde(with = "optional_prefix")]
    #[cfg_attr(test, ts(type = "string"))]
    pub mask: Option<PrefixLength>,
}

/// An IP profile as sent by the IP profile manager.
///
/// Address fields travel as strings (`""` = not set) and are parsed while
/// deserializing, see [`super::ip_input`].
#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct IpProfile {
    pub name: Option<String>,
    pub dhcp: bool,
    #[serde(default)]
    pub alias_only: bool,
    #[serde(with = "optional_ipv4")]
    #[cfg_attr(test, ts(type = "string"))]
    pub ip: Option<Ipv4Addr>,
    #[serde(with = "optional_prefix")]
    #[cfg_attr(test, ts(type = "string"))]
    pub subnetmask: Option<PrefixLength>,
    #[serde(with = "optional_ipv4")]
    #[cfg_attr(test, ts(type = "string"))]
    pub gateway: Option<Ipv4Addr>,
    #[serde(with = "optional_ipv4")]
    #[cfg_attr(test, ts(type = "string"))]
    pub dns1: Option<Ipv4Addr>,
    #[serde(with = "optional_ipv4")]
    #[cfg_attr(test, ts(type = "string"))]
    pub dns2: Option<Ipv4Addr>,
    #[serde(default)]
    pub extra_ips: Vec<ExtraIp>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DnsSecurityCheckResponse {
    pub valid: bool,
    pub record: Option<String>,
    pub error: Option<String>,
    pub warnings: Vec<String>,
    pub server: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DnsSecurityReport {
    pub spf: DnsSecurityCheckResponse,
    pub dmarc: DnsSecurityCheckResponse,
    pub dkim: DnsSecurityCheckResponse,
}

/// Global state for network operations
pub struct NetworkState {
    pub is_scanning: Arc<AtomicBool>,
    pub stop_scan: Arc<AtomicBool>,
    pub original_interface_states: Mutex<HashMap<String, serde_json::Value>>,
    pub session_profile_active: Arc<AtomicBool>,
    pub active_processes: Mutex<HashMap<String, std::process::Child>>,
    pub is_mtr_running: Arc<AtomicBool>,
    pub mtr_stop_signal: Arc<AtomicBool>,
    pub mtr_session_id: Arc<AtomicU64>,
}

impl NetworkState {
    pub fn new() -> Self {
        Self {
            is_scanning: Arc::new(AtomicBool::new(false)),
            stop_scan: Arc::new(AtomicBool::new(false)),
            original_interface_states: Mutex::new(HashMap::new()),
            session_profile_active: Arc::new(AtomicBool::new(false)),
            active_processes: Mutex::new(HashMap::new()),
            is_mtr_running: Arc::new(AtomicBool::new(false)),
            mtr_stop_signal: Arc::new(AtomicBool::new(false)),
            mtr_session_id: Arc::new(AtomicU64::new(0)),
        }
    }
}

impl Default for NetworkState {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PingParams {
    pub host: String,
    pub count: Option<String>,
    pub buffer_size: Option<String>,
    pub ttl: Option<String>,
    pub interval: Option<String>,
    pub dont_fragment: Option<bool>,
    pub timeout: Option<String>,
    #[serde(rename = "resolveNames")]
    pub resolve_names: Option<bool>,
    pub continuous: Option<bool>,
    pub ipv4: Option<bool>,
    pub ipv6: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TracerouteParams {
    pub host: String,
    #[serde(rename = "maxHops")]
    pub max_hops: Option<String>,
    pub timeout: Option<String>,
    #[serde(rename = "resolveNames")]
    pub resolve_names: Option<bool>,
    pub ipv4: Option<bool>,
    pub ipv6: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct MtrHopState {
    pub hop: u8,
    pub host: String,
    pub ip: String,
    pub loss_pct: f32,
    pub sent: u32,
    pub recv: u32,
    pub best_ms: f32,
    pub avrg_ms: f32,
    pub worst_ms: f32,
    pub last_ms: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MtrParams {
    pub host: String,
    #[serde(rename = "intervalMs")]
    pub interval_ms: Option<u64>,
    #[serde(rename = "maxHops")]
    pub max_hops: Option<u32>,
    #[serde(rename = "resolveNames")]
    pub resolve_names: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SmbTestParams {
    #[serde(rename = "uncPath")]
    pub unc_path: String,
    pub username: Option<String>,
    pub password: Option<String>,
    pub domain: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SmbTestResult {
    pub success: bool,
    pub server: String,
    pub share: String,
    pub port_445_open: bool,
    #[cfg_attr(test, ts(type = "number | null"))]
    pub port_445_latency_ms: Option<u64>,
    pub port_139_open: bool,
    pub auth_success: bool,
    pub read_success: bool,
    pub write_success: bool,
    pub message: String,
    pub error_code: Option<String>,
    pub troubleshooting: Vec<String>,
    #[cfg_attr(test, ts(type = "number"))]
    pub duration_ms: u128,
}

#[derive(Clone, Debug)]
pub struct NetworkScanTask {
    pub target: String,
    pub scan_ports: bool,
    pub ports: Vec<u16>,
    pub fast_mode: bool,
    pub custom_timeout_ms: Option<u64>,
}
