//! # Adminium Application Library Entrypoint
//!
//! Provides the core Tauri backend runtime initialization, shared state management,
//! IPC handler registration, system tray integration, and crash reporting hooks.

mod app_commands;
mod app_updates;
/// The release manifest renderer belongs to build.rs, whose code `cargo test`
/// never compiles in test mode; including it here runs its escaping tests.
#[cfg(test)]
#[path = "../build_support/manifest_json.rs"]
mod build_manifest_json;
mod command_catalog;
mod crash_handler;
mod disk_analyzer;
mod error;
mod filesystem_helper;
mod html;
mod jwalk_helper;
mod maintenance;
mod network;
mod optimizer;
mod portable;
mod secureboot;
mod settings;
mod software;
mod speedtest;
mod ssh_console;
mod state;
pub mod system_info;
mod tools;
mod tray;
mod unifi;
mod updater_core;
mod updates;

pub use state::{AppState, DriveInfo};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First: may restart the process under its fixed name right after an update.
    app_updates::adopt_canonical_name_after_update();
    portable::setup_webview_environment();
    crash_handler::handle_cleanup_old_exe_arg();
    crash_handler::setup_panic_hook();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .manage(network::NetworkState::new())
        .manage(speedtest::SpeedtestState::new())
        .manage(ssh_console::SshConsoleState::new())
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => {
                portable::cleanup_temp_tools_dir();
                app.exit(0);
            }
            "toggle" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            _ => {}
        })
        .setup(|app| {
            tray::setup_app_tray(app)?;
            // Older versions left a `cache` folder next to the EXE.
            std::thread::spawn(network::vendor::remove_legacy_cache_dir);

            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("Adminium");
                if std::env::args().any(|arg| arg == settings::MINIMIZED_ARG) {
                    let _ = window.minimize();
                }
                let app_handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { .. } = event {
                        portable::cleanup_temp_tools_dir();
                        app_handle.exit(0);
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(generate_app_invoke_handler());
    if let Err(err) = app.run(tauri::generate_context!()) {
        eprintln!("error while running tauri application: {err}");
    }
}

fn generate_app_invoke_handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        // System Info
        app_commands::log_perf,
        system_info::get_system_info,
        system_info::get_security_info,
        system_info::get_usb_devices,
        system_info::get_power_settings,
        system_info::get_vital_stats,
        system_info::get_smart_details,
        system_info::get_public_ip,
        system_info::is_admin,
        system_info::set_power_plan,
        system_info::set_fast_start,
        system_info::set_button_action,
        system_info::save_file_dialog,
        system_info::save_text_file,
        system_info::select_folder_dialog,
        system_info::select_file_dialog,
        system_info::open_power_control_panel,
        system_info::restart_as_admin,
        system_info::open_terminal,
        system_info::get_live_monitor_data,
        system_info::export_monitor_snapshot,
        system_info::export_monitor_csv,
        system_info::open_snapshots_folder,
        system_info::start_cpu_stress,
        system_info::stop_cpu_stress,
        system_info::get_cpu_stress_status,
        // Network
        network::start_network_scan,
        network::abort_network_scan,
        network::refresh_mac_vendors,
        network::clear_mac_cache,
        network::get_adapter_live_status,
        network::get_network_snapshot,
        network::load_ip_profiles,
        network::save_ip_profiles,
        network::apply_ip_profile,
        network::restore_ip_interface,
        network::restore_all_ip_interfaces,
        network::check_dns_security,
        network::start_ping_tool,
        network::stop_ping_tool,
        network::start_traceroute_tool,
        network::stop_traceroute_tool,
        network::start_winmtr,
        network::stop_winmtr,
        network::reset_winmtr,
        network::test_network_smb_share,
        network::dns_lookup,
        network::interact_with_host,
        network::open_ssh_terminal,
        // Built-in SSH console
        ssh_console::ssh_console_open,
        ssh_console::ssh_console_write,
        ssh_console::ssh_console_resize,
        ssh_console::ssh_console_host_key,
        ssh_console::ssh_console_close,
        network::load_widget_shortcuts,
        network::save_widget_shortcuts,
        network::run_shortcut,
        network::reboot_system,
        // Software
        software::get_installed_software,
        software::uninstall_software,
        // Settings
        settings::get_autostart_status,
        settings::set_autostart_status,
        settings::load_app_settings,
        settings::save_app_settings,
        settings::get_app_version,
        settings::get_app_changelog,
        // Updates
        updates::scan_windows_updates,
        updates::generate_update_report,
        updates::get_windows_update_reset_script,
        // Speedtest
        speedtest::start_speedtest,
        speedtest::abort_speedtest,
        speedtest::check_speedtest_server_status,
        speedtest::start_iperf,
        speedtest::stop_iperf,
        speedtest::check_iperf_installed,
        // Optimizer
        optimizer::cleanup::get_cleanup_targets,
        optimizer::cleanup::get_target_stats,
        optimizer::cleanup::clear_icon_cache,
        optimizer::av::list_wmi_avs,
        optimizer::av::remove_wmi_av,
        // Maintenance
        maintenance::run_maintenance_task,
        // Command Catalog
        command_catalog::get_catalog,
        command_catalog::get_catalog_by_category,
        command_catalog::get_catalog_entry,
        command_catalog::execute_catalog_entry,
        // Network adapter management
        network::adapter_admin::get_network_adapters,
        network::adapter_admin::toggle_network_adapter,
        network::adapter_admin::rename_network_adapter,
        network::adapter_admin::get_adapter_power_management,
        network::adapter_admin::set_adapter_power_management,
        // Tools
        tools::launch_admin_tool,
        // Disk Analyzer & UI control
        app_commands::get_drives,
        app_commands::start_scan,
        app_commands::get_children,
        app_commands::get_node_by_path,
        app_commands::abort_scan,
        app_commands::search_scan_results,
        app_commands::open_in_explorer,
        app_commands::hide_window,
        app_commands::show_window,
        app_commands::get_path_size_bytes,
        // Secure Boot
        secureboot::get_secureboot_status,
        secureboot::get_bitlocker_keys,
        secureboot::trigger_secureboot_update,
        secureboot::apply_2023_certificates,
        secureboot::apply_dbx_updates,
        secureboot::apply_expert_revocations,
        secureboot::scan_esp_revoked,
        // UniFi
        unifi::discover_unifi_devices,
        unifi::unifi_ssh_exec,
        unifi::unifi_set_inform,
        unifi::unifi_inform_url,
        unifi::unifi_open_terminal,
        // App Updates
        app_updates::check_app_update,
        app_updates::start_app_update,
        app_updates::finalize_app_update,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_app_state_default() {
        let state = AppState::default();
        let nodes = state.temp_nodes.lock().unwrap();
        assert!(nodes.is_empty());
        let index = state.path_to_index.lock().unwrap();
        assert!(index.is_empty());
    }

    #[test]
    fn test_drive_info_serialization() {
        let drive = DriveInfo {
            path: "C:\\".to_string(),
            total: 100_000,
            used: 40_000,
            free: 60_000,
        };
        let json = serde_json::to_string(&drive).unwrap();
        assert!(json.contains("\"path\":\"C:\\\\\""));
        assert!(json.contains("\"total\":100000"));
    }

    #[test]
    fn test_get_top_files() {
        let temp_nodes = vec![
            disk_analyzer::TempNode {
                name: "root".to_string(),
                path: "C:\\".to_string(),
                is_dir: true,
                size: 300,
                children_indices: vec![1, 2],
                extension: "".to_string(),
                mtime: 0.0,
                item_count: 2,
                dir_count: 0,
                files_count: 2,
                folders_count: 0,
                allocated_size: 4096,
                file_index: None,
                is_hardlink_duplicate: false,
                is_virtual: false,
                is_junction: false,
                is_symlink: false,
                link_target: None,
                parent_idx: 0,
            },
            disk_analyzer::TempNode {
                name: "small.txt".to_string(),
                path: "C:\\small.txt".to_string(),
                is_dir: false,
                size: 100,
                children_indices: vec![],
                extension: "txt".to_string(),
                mtime: 0.0,
                item_count: 1,
                dir_count: 0,
                files_count: 1,
                folders_count: 0,
                allocated_size: 4096,
                file_index: None,
                is_hardlink_duplicate: false,
                is_virtual: false,
                is_junction: false,
                is_symlink: false,
                link_target: None,
                parent_idx: 0,
            },
            disk_analyzer::TempNode {
                name: "large.bin".to_string(),
                path: "C:\\large.bin".to_string(),
                is_dir: false,
                size: 200,
                children_indices: vec![],
                extension: "bin".to_string(),
                mtime: 0.0,
                item_count: 1,
                dir_count: 0,
                files_count: 1,
                folders_count: 0,
                allocated_size: 4096,
                file_index: None,
                is_hardlink_duplicate: false,
                is_virtual: false,
                is_junction: false,
                is_symlink: false,
                link_target: None,
                parent_idx: 0,
            },
        ];

        let top = app_commands::get_top_files(&temp_nodes);
        assert_eq!(top.len(), 2);
        assert_eq!(top[0].name, "large.bin");
        assert_eq!(top[1].name, "small.txt");
    }
}
