use serde::Deserialize;
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

// ===========================================================================
// State & Configuration
// ===========================================================================

pub struct SpeedtestState {
    pub active_processes: Arc<std::sync::Mutex<HashMap<String, std::process::Child>>>,
    pub cancel_event: Arc<AtomicBool>,
    pub is_running: Arc<AtomicBool>,
    pub iperf_running: Arc<AtomicBool>,
}

impl SpeedtestState {
    pub fn new() -> Self {
        Self {
            active_processes: Arc::new(std::sync::Mutex::new(HashMap::new())),
            cancel_event: Arc::new(AtomicBool::new(false)),
            is_running: Arc::new(AtomicBool::new(false)),
            iperf_running: Arc::new(AtomicBool::new(false)),
        }
    }
}

impl Default for SpeedtestState {
    fn default() -> Self {
        Self::new()
    }
}

// Server Config
pub struct ServerConfig {
    pub ping_host: &'static str,
    pub dl_pattern: &'static str,
    pub ul_url: &'static str,
    pub map_10m: &'static str,
    pub map_100m: &'static str,
    pub map_500m: &'static str,
    pub map_1g: &'static str,
}

pub const BELWUE_CFG: ServerConfig = ServerConfig {
    ping_host: "speedtest.belwue.net",
    dl_pattern: "http://speedtest.belwue.net/{file}",
    ul_url: "https://speed.cloudflare.com/__up",
    map_10m: "10M",
    map_100m: "100M",
    map_500m: "1G",
    map_1g: "1G",
};

pub const TELE2_CFG: ServerConfig = ServerConfig {
    ping_host: "speedtest.tele2.net",
    dl_pattern: "http://speedtest.tele2.net/{file}",
    ul_url: "http://speedtest.tele2.net/upload.php",
    map_10m: "10MB.zip",
    map_100m: "100MB.zip",
    map_500m: "1GB.zip",
    map_1g: "1GB.zip",
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ServerTargetInfo {
    pub ping_host: &'static str,
    pub is_ookla: bool,
}

pub fn resolve_server_target(
    server_key: &str,
) -> Option<(&'static ServerConfig, ServerTargetInfo)> {
    match server_key {
        "BelWü (DE)" => Some((
            &BELWUE_CFG,
            ServerTargetInfo {
                ping_host: BELWUE_CFG.ping_host,
                is_ookla: false,
            },
        )),
        "Tele2 (NL)" => Some((
            &TELE2_CFG,
            ServerTargetInfo {
                ping_host: TELE2_CFG.ping_host,
                is_ookla: false,
            },
        )),
        "Ookla Speedtest" => Some((
            &BELWUE_CFG, // Fallback dummy ref for Ookla
            ServerTargetInfo {
                ping_host: "speedtest.net",
                is_ookla: true,
            },
        )),
        _ => None,
    }
}

// ===========================================================================
// Ookla JSON Structs
// ===========================================================================

#[allow(dead_code)]
#[derive(Deserialize, Debug)]
pub struct OoklaPing {
    pub latency: f64,
    pub jitter: f64,
}

#[allow(dead_code)]
#[derive(Deserialize, Debug)]
pub struct OoklaBandwidth {
    pub bandwidth: u64,
    pub latency: Option<OoklaLatencyIqm>,
}

#[allow(dead_code)]
#[derive(Deserialize, Debug)]
pub struct OoklaLatencyIqm {
    pub iqm: f64,
}

#[allow(dead_code)]
#[derive(Deserialize, Debug)]
pub struct OoklaProgress {
    #[serde(rename = "type")]
    pub msg_type: String,
    pub progress: Option<f64>,
    pub download: Option<OoklaBandwidth>,
    pub upload: Option<OoklaBandwidth>,
    pub ping: Option<OoklaPing>,
}

pub struct SpeedtestSizeConfig {
    pub file_key: &'static str,
    pub target_bytes: u64,
    pub max_duration: u64,
    pub upload_mb: u64,
}

pub fn get_speedtest_size_config(
    srv: &'static ServerConfig,
    size_label: &str,
) -> SpeedtestSizeConfig {
    match size_label {
        "10 MB" => SpeedtestSizeConfig {
            file_key: srv.map_10m,
            target_bytes: 10 * 1024 * 1024,
            max_duration: 10,
            upload_mb: 10,
        },
        "500 MB" => SpeedtestSizeConfig {
            file_key: srv.map_500m,
            target_bytes: 500 * 1024 * 1024,
            max_duration: 25,
            upload_mb: 35,
        },
        "1 GB" => SpeedtestSizeConfig {
            file_key: srv.map_1g,
            target_bytes: 1000 * 1024 * 1024,
            max_duration: 30,
            upload_mb: 50,
        },
        _ => SpeedtestSizeConfig {
            file_key: srv.map_100m,
            target_bytes: 100 * 1024 * 1024,
            max_duration: 15,
            upload_mb: 20,
        },
    }
}

pub struct PingStats {
    pub ping_ms: f64,
    pub jitter_ms: f64,
    pub loss_pct: f64,
}

#[derive(Deserialize, serde::Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct IperfParams {
    pub mode: String,
    pub host: String,
    pub port: String,
    pub protocol: String,
    pub duration: String,
    pub parallel: String,
    pub buffer: String,
    pub bandwidth: String,
    pub reverse: bool,
    pub bidir: bool,
    pub json_out: bool,
    pub omit: String,
    pub version: String,
}
