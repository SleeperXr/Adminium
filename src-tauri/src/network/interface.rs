//! # Network Interface, Profiles & Shortcuts Tauri Commands (Facade)

use super::host_interaction;
use super::profiles;
use super::types::{IpProfile, NetworkState};
use super::widget_shortcuts;
use crate::error::AppError;
use std::net::IpAddr;
use tauri::{AppHandle, State};

/// `force_refresh` re-reads the adapters, e.g. after a cable was plugged in.
#[tauri::command]
pub async fn get_adapter_live_status(
    interface: String,
    force_refresh: Option<bool>,
) -> Result<serde_json::Value, String> {
    profiles::get_adapter_live_status(interface, force_refresh.unwrap_or(false)).await
}

/// Lists every adapter with its full IPv4 configuration in a single call.
///
/// Backs both the adapter dropdown and the live status panel from one cached
/// snapshot instead of two PowerShell round trips.
#[tauri::command]
pub async fn get_network_snapshot(
    force_refresh: Option<bool>,
) -> Result<Vec<super::snapshot::AdapterSnapshot>, String> {
    profiles::get_network_snapshot(force_refresh).await
}

#[tauri::command]
pub async fn load_ip_profiles() -> Result<serde_json::Value, String> {
    profiles::load_ip_profiles().await
}

#[tauri::command]
pub async fn save_ip_profiles(data: serde_json::Value) -> Result<(), String> {
    profiles::save_ip_profiles(data).await
}

/// Reports every step as an `ip-profile-log` event, see [`super::profile_log`].
#[tauri::command]
pub async fn apply_ip_profile(
    app: AppHandle,
    state: State<'_, NetworkState>,
    interface: String,
    profile: IpProfile,
) -> Result<String, AppError> {
    profiles::apply_ip_profile(Some(app), state, interface, profile).await
}

#[tauri::command]
pub async fn restore_ip_interface(
    app: AppHandle,
    state: State<'_, NetworkState>,
    interface: String,
) -> Result<String, AppError> {
    profiles::restore_ip_interface(Some(app), state, interface).await
}

#[tauri::command]
pub async fn restore_all_ip_interfaces(
    app: AppHandle,
    state: State<'_, NetworkState>,
) -> Result<String, AppError> {
    profiles::restore_all_ip_interfaces(Some(app), state).await
}

#[tauri::command]
pub async fn load_widget_shortcuts() -> Result<serde_json::Value, String> {
    widget_shortcuts::load_widget_shortcuts().await
}

#[tauri::command]
pub async fn save_widget_shortcuts(data: serde_json::Value) -> Result<(), String> {
    widget_shortcuts::save_widget_shortcuts(data).await
}

#[tauri::command]
pub async fn run_shortcut(cmd: String, fallback_cmd: Option<String>) -> Result<(), String> {
    widget_shortcuts::run_shortcut(cmd, fallback_cmd).await
}

#[tauri::command]
pub async fn reboot_system() -> Result<(), String> {
    host_interaction::reboot_system().await
}

#[tauri::command]
pub async fn interact_with_host(ip: IpAddr, action: String) -> Result<(), String> {
    host_interaction::interact_with_host(ip, action).await
}

/// Opens an SSH session to `host` (IP or name) as `username` in a console window.
#[tauri::command]
pub fn open_ssh_terminal(host: String, username: String, port: u16) -> Result<(), AppError> {
    host_interaction::open_ssh_terminal(&host, &username, port)
}
