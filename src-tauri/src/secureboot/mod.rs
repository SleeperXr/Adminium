//! # UEFI Secure Boot & BitLocker Management Module
//!
//! Queries and manages Windows UEFI Secure Boot variables (PK, KEK, DB, DBX revocation database),
//! the 2011 -> 2023 CA rollover and BlackLotus mitigation status, and retrieves BitLocker recovery keys via Win32 WMI/PowerShell.

pub mod bitlocker;
pub mod certificates;
pub mod runner;
pub mod scripts;
pub mod types;

#[allow(unused_imports)]
pub use types::{BitLockerKey, CertEntry, SecureBootStatus};

#[tauri::command]
pub async fn get_secureboot_status() -> Result<SecureBootStatus, String> {
    certificates::get_secureboot_status().await
}

#[tauri::command]
pub async fn get_bitlocker_keys() -> Result<Vec<BitLockerKey>, String> {
    bitlocker::get_bitlocker_keys().await
}

#[tauri::command]
pub async fn trigger_secureboot_update() -> Result<String, String> {
    certificates::trigger_secureboot_update().await
}

#[tauri::command]
pub async fn apply_2023_certificates() -> Result<String, String> {
    certificates::apply_2023_certificates().await
}

#[tauri::command]
pub async fn apply_dbx_updates() -> Result<String, String> {
    certificates::apply_dbx_updates().await
}

#[tauri::command]
pub async fn apply_expert_revocations() -> Result<String, String> {
    certificates::apply_expert_revocations().await
}

#[tauri::command]
pub async fn scan_esp_revoked() -> Result<String, String> {
    certificates::scan_esp_revoked().await
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[test]
    fn test_cert_entry_serialization() {
        let entry = CertEntry {
            subject: "CN=Microsoft Corporation Third Party Marketplace Root".to_string(),
            thumbprint: "FA3B...1234".to_string(),
            valid_until: "2026-10-19".to_string(),
            is_expired: false,
            is_2023: true,
            is_microsoft: true,
            kind: "other".to_string(),
        };

        let json = serde_json::to_string(&entry).unwrap();
        assert!(json.contains("Microsoft Corporation"));
        assert!(json.contains("\"is_2023\":true"));
    }

    #[test]
    fn test_bitlocker_key_serialization() {
        let key = BitLockerKey {
            drive: "C:".to_string(),
            key_id: "{12345678-1234-1234-1234-1234567890AB}".to_string(),
            recovery_key: "123456-123456-123456-123456-123456-123456-123456-123456".to_string(),
        };

        let json = serde_json::to_string(&key).unwrap();
        assert!(json.contains("C:"));
        assert!(json.contains("123456-123456"));
    }
}
