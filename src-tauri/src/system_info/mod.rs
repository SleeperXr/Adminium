//! # System Info & Live Telemetry Module
//!
//! This module consolidates system telemetry and live monitoring capabilities for the
//! Adminium. It offers Tauri commands for retrieving detailed system
//! information, SMART disk data, power settings, USB device listings, and network
//! diagnostics. The implementation uses Windows APIs, PowerShell scripts, and
//! WMI queries to provide a comprehensive view of the host environment.
//!
//! The module is intentionally split into sub‑modules (`hardware`, `live_telemetry`,
//! `dialogs`, etc.) to keep concerns separated and facilitate testing. All
//! public Tauri commands are re‑exported here for the front‑end to call.
//!
//! Safety: This module does not contain any `unsafe` code; all interactions with
//! the OS are performed through safe abstractions provided by the standard library
//! or the `windows` crate.
//!
//! See the individual sub‑module documentation for more details.
//!

pub mod cache;
pub mod dialogs;
pub mod disk_telemetry;
pub mod gpu_telemetry;
pub mod hardware;
pub mod live_telemetry;
#[cfg(target_os = "windows")]
mod pdh;
pub mod power;
pub mod powershell;
pub mod security;
pub mod stress_test;
pub mod types;
pub mod usb;

pub use powershell::{
    format_typ_modell, ps_escape, ps_quote, run_powershell, sanitize_drive_letter, PS_PRELUDE,
};
pub use stress_test::CpuStressStatus;
pub use types::*;

#[tauri::command]
pub fn start_cpu_stress(
    threads: Option<u32>,
    duration_secs: Option<u64>,
) -> Result<CpuStressStatus, String> {
    stress_test::start_cpu_stress(threads, duration_secs)
}

#[tauri::command]
pub fn stop_cpu_stress() -> Result<(), String> {
    stress_test::stop_cpu_stress()
}

#[tauri::command]
pub fn get_cpu_stress_status() -> Result<CpuStressStatus, String> {
    stress_test::get_cpu_stress_status()
}

// Re-exported Tauri Commands defined directly in this module facade
#[tauri::command]
pub async fn get_system_info(force: Option<bool>) -> Result<SystemInfoResponse, String> {
    hardware::get_system_info(force).await
}

#[tauri::command]
pub async fn get_smart_details(
    drive: String,
) -> Result<std::collections::HashMap<String, String>, String> {
    hardware::get_smart_details(drive).await
}

#[tauri::command]
pub async fn get_public_ip() -> Result<String, String> {
    hardware::get_public_ip().await
}

#[tauri::command]
pub fn is_admin() -> bool {
    hardware::is_admin()
}

#[tauri::command]
pub fn restart_as_admin() -> Result<(), String> {
    hardware::restart_as_admin()
}

#[tauri::command]
pub fn open_terminal() -> Result<(), String> {
    hardware::open_terminal()
}

#[tauri::command]
pub async fn get_security_info(force: Option<bool>) -> Result<SecurityInfoResponse, String> {
    security::get_security_info(force).await
}

#[tauri::command]
pub async fn get_usb_devices(force: Option<bool>) -> Result<Vec<UsbDevice>, String> {
    usb::get_usb_devices(force).await
}

#[tauri::command]
pub async fn get_power_settings(force: Option<bool>) -> Result<PowerSettingsResponse, String> {
    power::get_power_settings(force).await
}

#[tauri::command]
pub async fn set_power_plan(guid: String) -> Result<(), String> {
    power::set_power_plan(guid).await
}

#[tauri::command]
pub async fn set_fast_start(enabled: bool) -> Result<(), String> {
    power::set_fast_start(enabled).await
}

#[tauri::command]
pub async fn set_button_action(type_key: String, value_index: i32) -> Result<(), String> {
    power::set_button_action(type_key, value_index).await
}

#[tauri::command]
pub fn open_power_control_panel() -> Result<(), String> {
    power::open_power_control_panel()
}

#[tauri::command]
pub async fn save_file_dialog(default_name: Option<String>) -> Result<String, String> {
    dialogs::save_file_dialog(default_name).await
}

#[tauri::command]
pub async fn select_folder_dialog(title: Option<String>) -> Result<String, String> {
    dialogs::select_folder_dialog(title).await
}

#[tauri::command]
pub async fn select_file_dialog(
    title: Option<String>,
    filter: Option<String>,
) -> Result<String, String> {
    dialogs::select_file_dialog(title, filter).await
}

#[tauri::command]
pub fn save_text_file(filepath: String, content: String) -> Result<(), String> {
    dialogs::save_text_file(filepath, content)
}

#[tauri::command]
pub fn get_vital_stats() -> Result<VitalStats, String> {
    live_telemetry::get_vital_stats()
}

#[tauri::command]
pub async fn get_live_monitor_data() -> Result<LiveMonitorData, String> {
    live_telemetry::get_live_monitor_data().await
}

#[tauri::command]
pub async fn export_monitor_snapshot(data: LiveMonitorData) -> Result<String, String> {
    live_telemetry::export_monitor_snapshot(data).await
}

#[tauri::command]
pub async fn export_monitor_csv(data_points: Vec<LiveMonitorData>) -> Result<String, String> {
    live_telemetry::export_monitor_csv(data_points).await
}

#[tauri::command]
pub async fn open_snapshots_folder() -> Result<(), String> {
    live_telemetry::open_snapshots_folder().await
}

pub fn get_network_io() -> Result<(u64, u64, String), String> {
    live_telemetry::get_network_io()
}

pub fn parse_nvidia_smi_output(out_str: &str) -> (String, String) {
    live_telemetry::parse_nvidia_smi_output(out_str)
}

#[cfg(test)]
pub mod system_info_tests {
    use super::*;

    #[test]
    fn debug_print_network_interfaces() {
        let res = get_network_io();
        println!("=== DEBUG PRINT NETWORK INTERFACES ===");
        println!("Network IO Result: {:?}", res);
    }

    #[test]
    fn test_get_network_io() {
        let res = get_network_io();
        println!("=== TEST GET NETWORK IO ===");
        println!("Result: {:?}", res);
        if let Ok((rx, tx, name)) = res {
            println!(
                "Parsed values -> RX: {}, TX: {}, Adapter list: '{}'",
                rx, tx, name
            );
            assert!(
                !name.is_empty(),
                "Expected a non-empty active network adapter name"
            );
            assert!(
                !name.contains("Filter"),
                "Should filter out lightweight filters"
            );
            assert!(
                !name.contains("Packet Driver"),
                "Should filter out packet drivers"
            );
            assert!(
                !name.contains("Scheduler"),
                "Should filter out QoS schedulers"
            );
        }
    }

    #[test]
    fn test_gpu_info_serialization() {
        let gpu = GpuInfo {
            name: "NVIDIA RTX 4080".to_string(),
            driver: "551.23".to_string(),
            memory: "16 GB".to_string(),
            source: "nvidia-smi".to_string(),
            usage: Some("45%".to_string()),
            temp: Some("62°C".to_string()),
            clock: Some("2200 MHz".to_string()),
        };

        let json = serde_json::to_string(&gpu).unwrap();
        assert!(json.contains("NVIDIA RTX 4080"));
        assert!(json.contains("nvidia-smi"));
    }

    #[test]
    fn test_disk_info_serialization() {
        let disk = DiskInfo {
            drive: "C:".to_string(),
            fstype: "NTFS".to_string(),
            total: "500 GB".to_string(),
            free: "250 GB".to_string(),
            used: "250 GB".to_string(),
            percent: 50.0,
            smart_ok: Some(true),
        };

        let json = serde_json::to_string(&disk).unwrap();
        assert!(json.contains("500 GB"));
        assert!(json.contains("NTFS"));
    }

    #[test]
    fn test_live_monitor_data_serialization() {
        let monitor_data = LiveMonitorData {
            cpu_usage: 12.5,
            cpu_temp: 45.0,
            ram_percent: 45.0,
            ram_used_gb: 7.2,
            ram_total_gb: 16.0,
            ram_cached_gb: 4.0,
            ram_committed_gb: 10.0,
            ram_commit_limit_gb: 20.0,
            ram_paged_pool_gb: 0.5,
            ram_nonpaged_pool_gb: 0.4,
            ram_speed: "3200 MT/s".to_string(),
            ram_slots: "2/4".to_string(),
            ram_form_factor: "DIMM".to_string(),
            gpu_usage: 30.0,
            gpu_temp: 55.0,
            gpu_vram_used_mb: 2048,
            gpu_vram_total_mb: 8192,
            gpu_name: "Test GPU".to_string(),
            gpus: vec![],
            disk_read_bytes_sec: 1024,
            disk_write_bytes_sec: 2048,
            disk_active_pct: 5.0,
            disks: vec![],
            net_send_bytes_sec: 512,
            net_recv_bytes_sec: 1024,
            net_adapter_name: "Ethernet".to_string(),
            adapters: vec![],
            timestamp_ms: 1700000000000,
        };

        let json = serde_json::to_string(&monitor_data).unwrap();
        assert!(json.contains("Test GPU"));
        assert!(json.contains("12.5"));
        assert!(json.contains("Ethernet"));
    }

    #[test]
    fn test_live_monitor_data_accepts_partial_export_payload() {
        // The snapshot/CSV export only sends back a subset of the fields.
        let data: LiveMonitorData =
            serde_json::from_str(r#"{"cpu_usage": 10.0, "gpu_name": "Intel(R) UHD Graphics"}"#)
                .unwrap();
        assert_eq!(data.gpu_name, "Intel(R) UHD Graphics");
        assert!(data.gpus.is_empty());
    }

    #[test]
    fn test_parse_nvidia_smi_output_valid() {
        let (usage, temp) = parse_nvidia_smi_output("45, 62");
        assert_eq!(usage, "45%");
        assert_eq!(temp, "62°C");
    }

    #[test]
    fn test_parse_nvidia_smi_output_malformed() {
        let (usage, temp) = parse_nvidia_smi_output("invalid output");
        assert_eq!(usage, "N/A");
        assert_eq!(temp, "N/A");
    }

    #[test]
    fn test_format_typ_modell_both() {
        let res = format_typ_modell(Some(" Dell Inc. "), Some(" Latitude 5540 "));
        assert_eq!(res, "Dell Inc. Latitude 5540");
    }

    #[test]
    fn test_format_typ_modell_partial() {
        assert_eq!(format_typ_modell(Some("HP"), None), "HP");
        assert_eq!(
            format_typ_modell(None, Some("ThinkPad T14")),
            "ThinkPad T14"
        );
        assert_eq!(format_typ_modell(None, None), "");
    }

    #[test]
    fn test_sanitize_drive_letter() {
        assert_eq!(sanitize_drive_letter("C:"), "C");
        assert_eq!(sanitize_drive_letter("D:\\"), "D");
        assert_eq!(sanitize_drive_letter(" E:/ "), "E");
        assert_eq!(sanitize_drive_letter("'; DROP TABLE--"), "DROPTABLE");
        assert_eq!(sanitize_drive_letter(""), "");
    }
}
