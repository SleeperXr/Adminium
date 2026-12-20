//! # UEFI Secure Boot & BitLocker Data Transfer Types

use serde::Serialize;

/// A single X509 certificate found in a UEFI signature database (PK, KEK, db, dbx).
#[derive(Serialize, Clone, Default, Debug)]
pub struct CertEntry {
    pub subject: String,
    pub thumbprint: String,
    pub valid_until: String,
    pub is_expired: bool,
    pub is_2023: bool,
    pub is_microsoft: bool,
    /// Well-known Microsoft Secure Boot CA this certificate is, see `certificates::classify`.
    pub kind: String,
}

/// Full Secure Boot status returned to the frontend.
#[derive(Serialize, Default, Debug)]
pub struct SecureBootStatus {
    pub is_admin: bool,
    pub secure_boot_enabled: bool,
    pub pk: Vec<CertEntry>,
    pub kek: Vec<CertEntry>,
    pub db: Vec<CertEntry>,
    pub dbx_certs: Vec<CertEntry>,
    pub dbx_entry_count: u32,
    /// Microsoft Corporation KEK 2K CA 2023 in KEK.
    pub has_2023_kek: bool,
    /// Windows UEFI CA 2023 in db (signs the new Windows boot manager).
    pub has_2023_db: bool,
    /// Microsoft UEFI CA 2023 in db (third-party loaders such as the Linux shim).
    pub has_2023_uefi_db: bool,
    /// Microsoft Option ROM UEFI CA 2023 in db.
    pub has_2023_option_rom_db: bool,
    /// Microsoft Windows Production PCA 2011 in db.
    pub has_2011_db: bool,
    /// Microsoft Corporation UEFI CA 2011 in db (decides whether the third-party 2023 CAs are needed).
    pub has_2011_uefi_ca: bool,
    /// Windows Production PCA 2011 is revoked in dbx (BlackLotus mitigation).
    pub pca2011_revoked: bool,
    /// PK is a known untrusted test key ("DO NOT TRUST", PKfail).
    pub pk_untrusted: bool,
    /// Windows booted from the boot manager signed by Windows UEFI CA 2023.
    pub boot_manager_2023: bool,
    pub available_updates: u32,
    pub uefi_ca_2023_status: String,
    pub uefi_ca_2023_error: u64,
    pub uefi_ca_2023_error_event: u32,
    /// WindowsUEFICA2023Capable: -1 = not set, 0 = CA missing, 1 = in db, 2 = in db and booting from 2023 boot manager.
    pub windows_uefi_ca_2023_capable: i32,
    pub last_event_id: u32,
    pub last_event_time: String,
    pub last_event_message: String,
    pub overall_status: String,
    /// Human-readable findings (German) that explain the overall status.
    pub findings: Vec<String>,
    pub debug_log: Vec<String>,
    pub error: Option<String>,
}

/// BitLocker recovery key result for a single drive.
#[derive(Serialize)]
pub struct BitLockerKey {
    pub drive: String,
    pub key_id: String,
    pub recovery_key: String,
}
