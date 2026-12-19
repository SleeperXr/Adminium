//! # UEFI Secure Boot & BitLocker Data Transfer Types

use serde::Serialize;

/// Status of a single UEFI certificate variable (PK, KEK, DB, DBX).
#[derive(Serialize, Clone, Default)]
pub struct CertEntry {
    pub subject: String,
    pub thumbprint: String,
    pub valid_until: String,
    pub is_expired: bool,
    pub is_2023: bool,
    pub is_microsoft: bool,
}

/// Full Secure Boot status returned to the frontend.
#[derive(Serialize)]
pub struct SecureBootStatus {
    pub secure_boot_enabled: bool,
    pub pk: Vec<CertEntry>,
    pub kek: Vec<CertEntry>,
    pub db: Vec<CertEntry>,
    pub dbx_entry_count: u32,
    pub has_2023_kek: bool,
    pub has_2023_db: bool,
    pub has_2011_db: bool,
    pub available_updates: u32,
    pub uefi_ca_2023_status: String,
    pub overall_status: String,
    pub error: Option<String>,
}

/// BitLocker recovery key result for a single drive.
#[derive(Serialize)]
pub struct BitLockerKey {
    pub drive: String,
    pub key_id: String,
    pub recovery_key: String,
}
