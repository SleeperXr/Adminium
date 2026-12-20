//! # UEFI Secure Boot Certificate Audit & Mitigation Engine
//!
//! Follows Microsoft's current guidance for the 2011 -> 2023 Secure Boot CA rollover
//! (KB5062713, KB5068202) and the BlackLotus boot manager revocations (KB5025885).
//!
//! `AvailableUpdates` bits under `HKLM\SYSTEM\CurrentControlSet\Control\SecureBoot`:
//! 0x0002 DBX update, 0x0004 KEK 2K CA 2023, 0x0040 Windows UEFI CA 2023 -> db,
//! 0x0080 Windows Production PCA 2011 -> dbx, 0x0100 2023 boot manager, 0x0200 SVN,
//! 0x0800 Option ROM UEFI CA 2023 -> db, 0x1000 Microsoft UEFI CA 2023 -> db,
//! 0x4000 apply 0x0800/0x1000 only if Microsoft Corporation UEFI CA 2011 is in db.

use super::runner::{run_powershell, run_powershell_owned};
use super::scripts::SECUREBOOT_STATUS_SCRIPT;
use super::types::{CertEntry, SecureBootStatus};

/// Microsoft's recommended full deployment value (KEK, all 2023 db CAs, boot manager).
pub const AU_DEPLOY_2023: u32 = 0x5944;
pub const AU_DBX: u32 = 0x0002;
pub const AU_REVOKE_PCA2011: u32 = 0x0080;
pub const AU_SVN: u32 = 0x0200;

pub const KIND_KEK_2023: &str = "kek_2023";
pub const KIND_KEK_2011: &str = "kek_2011";
pub const KIND_WINDOWS_CA_2023: &str = "windows_uefi_ca_2023";
pub const KIND_UEFI_CA_2023: &str = "microsoft_uefi_ca_2023";
pub const KIND_OPTION_ROM_CA_2023: &str = "option_rom_uefi_ca_2023";
pub const KIND_WINDOWS_PCA_2011: &str = "windows_production_pca_2011";
pub const KIND_UEFI_CA_2011: &str = "microsoft_uefi_ca_2011";
pub const KIND_OTHER: &str = "other";

/// Extracts the CN from an X500 subject such as `CN=Windows UEFI CA 2023, O=Microsoft Corporation, C=US`.
fn common_name(subject: &str) -> &str {
    subject
        .split(',')
        .map(str::trim)
        .find_map(|part| part.strip_prefix("CN="))
        .unwrap_or(subject)
        .trim_matches('"')
}

/// Maps a certificate subject to one of the well-known Microsoft Secure Boot CAs.
/// Matching is on the exact CN, not on "2023" somewhere in the text.
pub fn classify(subject: &str) -> &'static str {
    match common_name(subject).to_ascii_lowercase().as_str() {
        "microsoft corporation kek 2k ca 2023" => KIND_KEK_2023,
        "microsoft corporation kek ca 2011" => KIND_KEK_2011,
        "windows uefi ca 2023" => KIND_WINDOWS_CA_2023,
        "microsoft uefi ca 2023" => KIND_UEFI_CA_2023,
        "microsoft option rom uefi ca 2023" => KIND_OPTION_ROM_CA_2023,
        "microsoft windows production pca 2011" => KIND_WINDOWS_PCA_2011,
        "microsoft corporation uefi ca 2011" => KIND_UEFI_CA_2011,
        _ => KIND_OTHER,
    }
}

/// True for test platform keys that ship on some boards (PKfail, CVE-2024-8105).
pub fn is_untrusted_pk(subject: &str) -> bool {
    let s = subject.to_ascii_uppercase();
    s.contains("DO NOT TRUST") || s.contains("DO NOT SHIP")
}

fn cert_from_json(c: &serde_json::Value) -> CertEntry {
    let subject = c["subject"].as_str().unwrap_or("").to_string();
    let kind = classify(&subject);
    CertEntry {
        is_2023: matches!(
            kind,
            KIND_KEK_2023 | KIND_WINDOWS_CA_2023 | KIND_UEFI_CA_2023 | KIND_OPTION_ROM_CA_2023
        ),
        is_microsoft: kind != KIND_OTHER || subject.contains("O=Microsoft"),
        kind: kind.to_string(),
        thumbprint: c["thumbprint"].as_str().unwrap_or("").to_string(),
        valid_until: c["valid_until"].as_str().unwrap_or("").to_string(),
        is_expired: c["is_expired"].as_bool().unwrap_or(false),
        subject,
    }
}

fn certs_from_json(v: &serde_json::Value, key: &str) -> Vec<CertEntry> {
    match &v[key] {
        serde_json::Value::Array(items) => items.iter().map(cert_from_json).collect(),
        // ConvertTo-Json can collapse a single-element array into an object.
        obj @ serde_json::Value::Object(_) => vec![cert_from_json(obj)],
        _ => Vec::new(),
    }
}

fn has_kind(list: &[CertEntry], kind: &str) -> bool {
    list.iter().any(|c| c.kind == kind)
}

/// Builds the status from the PowerShell JSON and evaluates it.
pub fn build_status(v: &serde_json::Value) -> SecureBootStatus {
    let pk = certs_from_json(v, "pk");
    let kek = certs_from_json(v, "kek");
    let db = certs_from_json(v, "db");
    let dbx_certs = certs_from_json(v, "dbx_certs");
    let capable = v["windows_uefi_ca_2023_capable"].as_i64().unwrap_or(-1) as i32;

    let mut status = SecureBootStatus {
        is_admin: v["is_admin"].as_bool().unwrap_or(false),
        secure_boot_enabled: v["secure_boot"].as_bool().unwrap_or(false),
        has_2023_kek: has_kind(&kek, KIND_KEK_2023),
        has_2023_db: has_kind(&db, KIND_WINDOWS_CA_2023),
        has_2023_uefi_db: has_kind(&db, KIND_UEFI_CA_2023),
        has_2023_option_rom_db: has_kind(&db, KIND_OPTION_ROM_CA_2023),
        has_2011_db: has_kind(&db, KIND_WINDOWS_PCA_2011),
        has_2011_uefi_ca: has_kind(&db, KIND_UEFI_CA_2011),
        pca2011_revoked: has_kind(&dbx_certs, KIND_WINDOWS_PCA_2011),
        pk_untrusted: pk.iter().any(|c| is_untrusted_pk(&c.subject)),
        boot_manager_2023: capable == 2,
        dbx_entry_count: v["dbx_count"].as_u64().unwrap_or(0) as u32,
        available_updates: v["available_updates"].as_u64().unwrap_or(0) as u32,
        uefi_ca_2023_status: v["uefi_ca_2023_status"].as_str().unwrap_or("").to_string(),
        uefi_ca_2023_error: v["uefi_ca_2023_error"].as_u64().unwrap_or(0),
        uefi_ca_2023_error_event: v["uefi_ca_2023_error_event"].as_u64().unwrap_or(0) as u32,
        windows_uefi_ca_2023_capable: capable,
        last_event_id: v["last_event_id"].as_u64().unwrap_or(0) as u32,
        last_event_time: v["last_event_time"].as_str().unwrap_or("").to_string(),
        last_event_message: v["last_event_message"].as_str().unwrap_or("").to_string(),
        debug_log: v["debug_log"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        error: v["error"].as_str().map(String::from),
        pk,
        kek,
        db,
        dbx_certs,
        ..Default::default()
    };
    status.overall_status = evaluate_overall(&status).to_string();
    status.findings = build_findings(&status);
    status
}

/// The device is up to date when the 2023 KEK and db CAs are in place and Windows
/// already boots from the 2023-signed boot manager.
pub fn is_rollover_complete(s: &SecureBootStatus) -> bool {
    s.has_2023_kek
        && s.has_2023_db
        && (!s.has_2011_uefi_ca || s.has_2023_uefi_db)
        && s.boot_manager_2023
}

pub fn evaluate_overall(s: &SecureBootStatus) -> &'static str {
    if !s.is_admin {
        "Keine Adminrechte"
    } else if !s.secure_boot_enabled {
        "Deaktiviert"
    } else if s.pk_untrusted {
        "Unsicherer Platform Key"
    } else if s.uefi_ca_2023_error != 0 {
        "Update-Fehler"
    } else if is_rollover_complete(s) {
        "OK"
    } else if s.uefi_ca_2023_status.eq_ignore_ascii_case("InProgress") || s.available_updates != 0 {
        "Update läuft"
    } else {
        "Update erforderlich"
    }
}

fn expiry_note(list: &[CertEntry], kind: &str) -> String {
    list.iter()
        .find(|c| c.kind == kind)
        .map(|c| {
            if c.is_expired {
                format!(" (abgelaufen seit {})", c.valid_until)
            } else {
                format!(" (gültig bis {})", c.valid_until)
            }
        })
        .unwrap_or_default()
}

pub fn build_findings(s: &SecureBootStatus) -> Vec<String> {
    let mut f = Vec::new();
    if !s.is_admin {
        f.push("Ohne Administratorrechte können die UEFI-Variablen nicht gelesen werden.".into());
        return f;
    }
    if !s.secure_boot_enabled {
        f.push("Secure Boot ist im UEFI deaktiviert. Die Zertifikate unten gelten erst, wenn es eingeschaltet ist.".into());
    }
    if s.pk_untrusted {
        f.push("Der Platform Key ist ein öffentlich bekannter Test-Key (\"DO NOT TRUST\", PKfail). Secure Boot ist damit umgehbar: UEFI-Update des Herstellers einspielen.".into());
    }
    if s.uefi_ca_2023_error != 0 {
        f.push(format!(
            "Windows meldet einen Fehler beim Zertifikatsupdate: 0x{:X} (Event {}). Häufige Ursache: Die Firmware nimmt den neuen KEK nicht an, dann ist ein UEFI-Update des Herstellers nötig.",
            s.uefi_ca_2023_error, s.uefi_ca_2023_error_event
        ));
    }
    if !s.has_2023_kek {
        f.push(format!(
            "KEK \"Microsoft Corporation KEK 2K CA 2023\" fehlt. Ohne ihn kann Windows künftige db/dbx-Updates nicht mehr einspielen{}.",
            if has_kind(&s.kek, KIND_KEK_2011) {
                format!("; vorhanden ist nur der KEK CA 2011{}", expiry_note(&s.kek, KIND_KEK_2011))
            } else {
                String::new()
            }
        ));
    }
    if !s.has_2023_db {
        f.push(format!(
            "db: \"Windows UEFI CA 2023\" fehlt. Windows bootet weiter mit dem PCA-2011-signierten Boot Manager{}.",
            expiry_note(&s.db, KIND_WINDOWS_PCA_2011)
        ));
    }
    if s.has_2011_uefi_ca && !s.has_2023_uefi_db {
        f.push(format!(
            "db: \"Microsoft UEFI CA 2023\" fehlt (Drittanbieter-Bootloader wie Linux-Shim, Tools){}.",
            expiry_note(&s.db, KIND_UEFI_CA_2011)
        ));
    }
    if s.has_2011_uefi_ca && !s.has_2023_option_rom_db {
        f.push("db: \"Microsoft Option ROM UEFI CA 2023\" fehlt (Firmware von Grafik- und Netzwerkkarten).".into());
    }
    if s.has_2023_db && !s.boot_manager_2023 {
        f.push("Windows startet noch nicht mit dem 2023-signierten Boot Manager (WindowsUEFICA2023Capable ist nicht 2).".into());
    }
    if s.pca2011_revoked {
        f.push(
            "Windows Production PCA 2011 ist in der dbx gesperrt: BlackLotus-Mitigation ist aktiv."
                .into(),
        );
    } else if s.boot_manager_2023 {
        f.push("Windows Production PCA 2011 ist noch nicht gesperrt. Die Sperre ist optional (Experten-Modus).".into());
    }
    match s.last_event_id {
        1801 => f.push(format!(
            "Letztes Secure-Boot-Event {}: 1801, die neuen Zertifikate sind noch nicht angewendet.",
            s.last_event_time
        )),
        1808 => f.push(format!(
            "Letztes Secure-Boot-Event {}: 1808, die neuen Zertifikate sind in der Firmware.",
            s.last_event_time
        )),
        _ => {}
    }
    f
}

pub async fn get_secureboot_status() -> Result<SecureBootStatus, String> {
    let raw = run_powershell(SECUREBOOT_STATUS_SCRIPT).await?;
    let v: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    Ok(build_status(&v))
}

/// PowerShell snippet that ORs `bits` into AvailableUpdates and starts the servicing task.
/// Every step fails loudly instead of reporting success it did not have.
fn available_updates_script(bits: u32, what: &str, after: &str) -> String {
    format!(
        r###"
$ErrorActionPreference = "Stop"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {{
    throw "Administratorrechte erforderlich."
}}
if (-not (Confirm-SecureBootUEFI)) {{ throw "Secure Boot ist deaktiviert, Windows wendet keine Updates an." }}
$log = @()
$regPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot"
$prop = Get-ItemProperty -Path $regPath -Name "AvailableUpdates" -ErrorAction SilentlyContinue
$current = if ($prop -and $null -ne $prop.AvailableUpdates) {{ [int]$prop.AvailableUpdates }} else {{ 0 }}
$newValue = ($current -bor 0x{bits:X})
Set-ItemProperty -Path $regPath -Name "AvailableUpdates" -Value $newValue -Type DWord
$log += "{what}: AvailableUpdates 0x$($current.ToString('X')) -> 0x$($newValue.ToString('X'))."
Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update"
$log += "Task \Microsoft\Windows\PI\Secure-Boot-Update gestartet."
$log += "{after}"
$log -join "`n"
"###
    )
}

pub async fn trigger_secureboot_update() -> Result<String, String> {
    let script = r#"
try {
    Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update" -ErrorAction Stop
    "Task gestartet. Windows wendet ausstehende Secure-Boot-Updates an; manche Schritte brauchen einen Neustart."
} catch {
    throw "Fehler: $($_.Exception.Message)"
}
"#;
    run_powershell_owned(script.to_string()).await
}

pub async fn apply_2023_certificates() -> Result<String, String> {
    run_powershell_owned(available_updates_script(
        AU_DEPLOY_2023,
        "2023-Zertifikate (KEK, db, Boot Manager) angefordert",
        "Windows arbeitet die Schritte nacheinander ab (Task alle 12 h, ggf. mehrere Neustarts). Fortschritt: UEFI CA 2023 Status und Events 1801/1808. BitLocker-Wiederherstellungsschlüssel vorher sichern.",
    ))
    .await
}

pub async fn apply_dbx_updates() -> Result<String, String> {
    run_powershell_owned(available_updates_script(
        AU_DBX,
        "DBX-Update angefordert",
        "Nach dem nächsten Neustart ist die aktuelle Sperrliste aktiv.",
    ))
    .await
}

/// Step 3/4 of KB5025885: revoke Windows Production PCA 2011, then apply the SVN update.
/// Refuses to run unless Windows already boots from the 2023-signed boot manager.
pub async fn apply_expert_revocations() -> Result<String, String> {
    run_powershell_owned(revocation_script()).await
}

fn revocation_script() -> String {
    format!(
        r###"
$ErrorActionPreference = "Stop"
$svc = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\Servicing" -ErrorAction SilentlyContinue
if (-not $svc -or $svc.WindowsUEFICA2023Capable -ne 2) {{
    throw "Abgebrochen: Windows startet noch nicht mit dem 2023-signierten Boot Manager (WindowsUEFICA2023Capable ist nicht 2). Erst die 2023-Zertifikate anwenden und neu starten."
}}
$dbxText = [System.Text.Encoding]::ASCII.GetString((Get-SecureBootUEFI -Name dbx).Bytes)
if ($dbxText -match "Microsoft Windows Production PCA 2011") {{
    $bits = 0x{svn:X}
    $what = "PCA 2011 ist bereits gesperrt, SVN-Update angefordert"
}} else {{
    $bits = 0x{revoke:X}
    $what = "Sperre von Windows Production PCA 2011 angefordert"
}}
$regPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot"
$prop = Get-ItemProperty -Path $regPath -Name "AvailableUpdates" -ErrorAction SilentlyContinue
$current = if ($prop -and $null -ne $prop.AvailableUpdates) {{ [int]$prop.AvailableUpdates }} else {{ 0 }}
$newValue = ($current -bor $bits)
Set-ItemProperty -Path $regPath -Name "AvailableUpdates" -Value $newValue -Type DWord
Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update"
@(
    "$($what): AvailableUpdates 0x$($current.ToString('X')) -> 0x$($newValue.ToString('X')).",
    "Task gestartet. Nach dem Neustart ist der Schritt aktiv und nicht mehr rückgängig zu machen.",
    "Boot-Medien mit PCA-2011-Boot-Manager (alte USB-Sticks, WinPE, PXE) starten danach nicht mehr.",
    "Nach der Sperre die Aktion erneut ausführen, um das SVN-Update anzuwenden."
) -join "`n"
"###,
        svn = AU_SVN,
        revoke = AU_REVOKE_PCA2011,
    )
}

pub async fn scan_esp_revoked() -> Result<String, String> {
    run_powershell(super::scripts::ESP_SCAN_SCRIPT).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cert(subject: &str) -> serde_json::Value {
        json!({ "subject": subject, "thumbprint": "AB", "valid_until": "2026-06-24", "is_expired": true })
    }

    fn full_2023_json() -> serde_json::Value {
        json!({
            "is_admin": true,
            "secure_boot": true,
            "pk": [cert("CN=Dell Inc. Platform Key, O=Dell Inc.")],
            "kek": [cert("CN=Microsoft Corporation KEK CA 2011, O=Microsoft Corporation"),
                    cert("CN=Microsoft Corporation KEK 2K CA 2023, O=Microsoft Corporation")],
            "db": [cert("CN=Microsoft Windows Production PCA 2011, O=Microsoft Corporation"),
                   cert("CN=Microsoft Corporation UEFI CA 2011, O=Microsoft Corporation"),
                   cert("CN=Windows UEFI CA 2023, O=Microsoft Corporation, C=US"),
                   cert("CN=Microsoft UEFI CA 2023, O=Microsoft Corporation, C=US"),
                   cert("CN=Microsoft Option ROM UEFI CA 2023, O=Microsoft Corporation, C=US")],
            "dbx_certs": [],
            "dbx_count": 431,
            "available_updates": 0,
            "uefi_ca_2023_status": "Updated",
            "uefi_ca_2023_error": 0,
            "windows_uefi_ca_2023_capable": 2,
            "last_event_id": 1808
        })
    }

    #[test]
    fn classifies_by_exact_common_name() {
        assert_eq!(
            classify("CN=Windows UEFI CA 2023, O=Microsoft Corporation, C=US"),
            KIND_WINDOWS_CA_2023
        );
        assert_eq!(
            classify("CN=Microsoft Corporation KEK 2K CA 2023, O=Microsoft Corporation"),
            KIND_KEK_2023
        );
        assert_eq!(
            classify("CN=Microsoft UEFI CA 2023, O=Microsoft Corporation"),
            KIND_UEFI_CA_2023
        );
        assert_eq!(
            classify("CN=Microsoft Windows Production PCA 2011, O=Microsoft Corporation"),
            KIND_WINDOWS_PCA_2011
        );
        // An OEM certificate that merely mentions 2023 must not count as a Microsoft 2023 CA.
        assert_eq!(classify("CN=Lenovo UEFI CA 2023, O=Lenovo"), KIND_OTHER);
    }

    #[test]
    fn detects_test_platform_key() {
        assert!(is_untrusted_pk("CN=DO NOT TRUST - AMI Test PK"));
        assert!(!is_untrusted_pk("CN=Dell Inc. Platform Key, O=Dell Inc."));
    }

    #[test]
    fn complete_rollover_is_ok() {
        let s = build_status(&full_2023_json());
        assert_eq!(s.overall_status, "OK");
        assert!(s.has_2023_kek && s.has_2023_db && s.has_2023_uefi_db && s.boot_manager_2023);
        assert!(!s.pca2011_revoked);
    }

    #[test]
    fn missing_kek_needs_update_and_explains_why() {
        let mut v = full_2023_json();
        v["kek"] = json!([cert(
            "CN=Microsoft Corporation KEK CA 2011, O=Microsoft Corporation"
        )]);
        let s = build_status(&v);
        assert_eq!(s.overall_status, "Update erforderlich");
        assert!(s
            .findings
            .iter()
            .any(|f| f.contains("KEK 2K CA 2023") && f.contains("abgelaufen")));
    }

    #[test]
    fn old_boot_manager_is_not_ok() {
        let mut v = full_2023_json();
        v["windows_uefi_ca_2023_capable"] = json!(1);
        assert_eq!(build_status(&v).overall_status, "Update erforderlich");
        v["available_updates"] = json!(0x100);
        assert_eq!(build_status(&v).overall_status, "Update läuft");
    }

    #[test]
    fn third_party_ca_only_required_when_2011_uefi_ca_present() {
        let mut v = full_2023_json();
        v["db"] = json!([cert(
            "CN=Windows UEFI CA 2023, O=Microsoft Corporation, C=US"
        )]);
        assert_eq!(build_status(&v).overall_status, "OK");
        v["db"] = json!([
            cert("CN=Windows UEFI CA 2023, O=Microsoft Corporation, C=US"),
            cert("CN=Microsoft Corporation UEFI CA 2011, O=Microsoft Corporation")
        ]);
        assert_eq!(build_status(&v).overall_status, "Update erforderlich");
    }

    #[test]
    fn error_and_admin_and_pk_take_precedence() {
        let mut v = full_2023_json();
        v["uefi_ca_2023_error"] = json!(0x80070057u32);
        assert_eq!(build_status(&v).overall_status, "Update-Fehler");
        v["pk"] = json!([cert("CN=DO NOT TRUST - AMI Test PK")]);
        assert_eq!(build_status(&v).overall_status, "Unsicherer Platform Key");
        v["is_admin"] = json!(false);
        assert_eq!(build_status(&v).overall_status, "Keine Adminrechte");
    }

    #[test]
    fn detects_pca2011_revocation_and_single_object_lists() {
        let mut v = full_2023_json();
        // ConvertTo-Json may emit a lone certificate as an object instead of an array.
        v["dbx_certs"] = cert("CN=Microsoft Windows Production PCA 2011, O=Microsoft Corporation");
        let s = build_status(&v);
        assert!(s.pca2011_revoked);
        assert_eq!(s.dbx_certs.len(), 1);
    }

    #[test]
    fn deploy_bits_match_microsoft_guidance() {
        assert_eq!(
            AU_DEPLOY_2023,
            0x4000 | 0x1000 | 0x0800 | 0x0100 | 0x0040 | 0x0004
        );
        let script = available_updates_script(AU_DEPLOY_2023, "x", "y");
        assert!(script.contains("-bor 0x5944"));
    }
}
