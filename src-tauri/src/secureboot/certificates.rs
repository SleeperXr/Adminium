//! # UEFI Secure Boot Certificate Audit & Mitigation Engine

use super::runner::{run_powershell, run_powershell_owned};
use super::scripts::SECUREBOOT_STATUS_SCRIPT;
use super::types::{CertEntry, SecureBootStatus};

pub async fn get_secureboot_status() -> Result<SecureBootStatus, String> {
    let raw = run_powershell(SECUREBOOT_STATUS_SCRIPT).await?;
    let v: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    let parse_certs = |key: &str| -> Vec<CertEntry> {
        v[key]
            .as_array()
            .unwrap_or(&vec![])
            .iter()
            .map(|c| CertEntry {
                subject: c["subject"].as_str().unwrap_or("").to_string(),
                thumbprint: c["thumbprint"].as_str().unwrap_or("").to_string(),
                valid_until: c["valid_until"].as_str().unwrap_or("").to_string(),
                is_expired: c["is_expired"].as_bool().unwrap_or(false),
                is_2023: c["is_2023"].as_bool().unwrap_or(false),
                is_microsoft: c["is_microsoft"].as_bool().unwrap_or(false),
            })
            .collect()
    };

    let kek = parse_certs("kek");
    let db = parse_certs("db");
    let pk = parse_certs("pk");

    let has_2023_kek = kek.iter().any(|c| c.is_2023 && c.is_microsoft);
    let has_2023_db = db.iter().any(|c| c.is_2023 && c.is_microsoft);
    let has_2011_db = db.iter().any(|c| !c.is_2023 && c.is_microsoft);

    let secure_boot_enabled = v["secure_boot"].as_bool().unwrap_or(false);
    let dbx_entry_count = v["dbx_count"].as_u64().unwrap_or(0) as u32;
    let available_updates = v["available_updates"].as_u64().unwrap_or(0) as u32;
    let uefi_ca_2023_status = v["uefi_ca_2023_status"].as_str().unwrap_or("").to_string();

    let overall_status = if !secure_boot_enabled {
        "Deaktiviert".to_string()
    } else if has_2023_kek && has_2023_db {
        "OK".to_string()
    } else {
        "Update verfügbar".to_string()
    };

    Ok(SecureBootStatus {
        secure_boot_enabled,
        pk,
        kek,
        db,
        dbx_entry_count,
        has_2023_kek,
        has_2023_db,
        has_2011_db,
        available_updates,
        uefi_ca_2023_status,
        overall_status,
        error: v["error"].as_str().map(|s| s.to_string()),
    })
}

pub async fn trigger_secureboot_update() -> Result<String, String> {
    let script = r#"
try {
    Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update" -ErrorAction Stop
    Start-Sleep -Seconds 3
    "Scheduled Task gestartet. Bitte System neu starten um die Änderungen anzuwenden."
} catch {
    throw "Fehler: $($_.Exception.Message)"
}
"#;
    run_powershell_owned(script.to_string()).await
}

pub async fn apply_2023_certificates() -> Result<String, String> {
    let script = r#"
$log = @()
try {
    Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update" -ErrorAction SilentlyContinue
    $log += "Secure-Boot-Update Task gestartet."

    $regPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot"
    if (Test-Path $regPath) {
        $prop = Get-ItemProperty -Path $regPath -Name "AvailableUpdates" -ErrorAction SilentlyContinue
        $current = if ($prop -and $null -ne $prop.AvailableUpdates) { [int]$prop.AvailableUpdates } else { 0 }
        $newValue = ($current -bor 0x40)
        Set-ItemProperty -Path $regPath -Name "AvailableUpdates" -Value $newValue -Type DWord -ErrorAction Stop
        $log += "Registry-Bit für 2023 Zertifikats-Update gesetzt (AvailableUpdates: 0x$($newValue.ToString('X')))."
    } else {
        $log += "Warnung: Registry-Pfad $regPath nicht gefunden."
    }

    Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Sqm-Tasks" -ErrorAction SilentlyContinue
    $log += "Sqm-Tasks gestartet."
    $log += "Bitte System neu starten um die Zertifikate anzuwenden."
} catch {
    $log += "Fehler: $($_.Exception.Message)"
}
$log -join "`n"
"#;
    run_powershell_owned(script.to_string()).await
}

pub async fn apply_dbx_updates() -> Result<String, String> {
    let script = r#"
$log = @()
try {
    $regPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot"
    if (Test-Path $regPath) {
        $prop = Get-ItemProperty -Path $regPath -Name "AvailableUpdates" -ErrorAction SilentlyContinue
        $current = if ($prop -and $null -ne $prop.AvailableUpdates) { [int]$prop.AvailableUpdates } else { 0 }
        $newValue = ($current -bor 0x10)
        Set-ItemProperty -Path $regPath -Name "AvailableUpdates" -Value $newValue -Type DWord -ErrorAction Stop
        $log += "DBX-Update Registry-Bit gesetzt (AvailableUpdates: 0x$($newValue.ToString('X')))."
    } else {
        $log += "Warnung: Registry-Pfad $regPath nicht gefunden."
    }
    Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update" -ErrorAction SilentlyContinue
    $log += "Secure-Boot-Update Task gestartet."
    $log += "Bitte System neu starten um die DBX-Updates anzuwenden."
} catch {
    $log += "Fehler: $($_.Exception.Message)"
}
$log -join "`n"
"#;
    run_powershell_owned(script.to_string()).await
}

pub async fn apply_expert_revocations() -> Result<String, String> {
    let script = r#"
$log = @()
try {
    $regPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot"
    if (Test-Path $regPath) {
        $prop = Get-ItemProperty -Path $regPath -Name "AvailableUpdates" -ErrorAction SilentlyContinue
        $current = if ($prop -and $null -ne $prop.AvailableUpdates) { [int]$prop.AvailableUpdates } else { 0 }
        $newValue = ($current -bor 0x30)
        Set-ItemProperty -Path $regPath -Name "AvailableUpdates" -Value $newValue -Type DWord -ErrorAction Stop
        $log += "Revocation Registry-Bits gesetzt (AvailableUpdates: 0x$($newValue.ToString('X')))."
    } else {
        $log += "Warnung: Registry-Pfad $regPath nicht gefunden."
    }
    Start-ScheduledTask -TaskName "\Microsoft\Windows\PI\Secure-Boot-Update" -ErrorAction SilentlyContinue
    $log += "Secure-Boot-Update Task gestartet."
    $log += "WICHTIG: Bitte System neu starten. Nach dem Neustart werden die Sperrlisten aktiv."
    $log += "Warnung: Alte Boot Manager die mit Windows Production PCA 2011 signiert sind, funktionieren danach nicht mehr."
} catch {
    $log += "Fehler: $($_.Exception.Message)"
}
$log -join "`n"
"#;
    run_powershell_owned(script.to_string()).await
}

pub async fn scan_esp_revoked() -> Result<String, String> {
    let script = r#"
$log = @()
try {
    $jsonUrl = "https://raw.githubusercontent.com/microsoft/secureboot_objects/main/PreSignedObjects/DBX/dbx_info_msft_latest.json"
    $tmpPath = "$env:TEMP\dbx_info_msft_latest.json"

    $log += "Lade aktuelles Microsoft DBX JSON von GitHub..."
    Invoke-WebRequest -Uri $jsonUrl -OutFile $tmpPath -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop
    $log += "JSON geladen: $tmpPath"

    $dbxJson = Get-Content $tmpPath -Raw | ConvertFrom-Json

    # Build fast hash lookup table from Microsoft DBX image entries (x64, x86, arm64)
    $revokedLookup = @{}
    if ($dbxJson.images) {
        foreach ($archProp in $dbxJson.images.PSObject.Properties) {
            $items = $archProp.Value
            if ($items) {
                foreach ($item in $items) {
                    if ($item.authenticodeHash) {
                        $h = $item.authenticodeHash.Trim().ToUpper()
                        $revokedLookup[$h] = @{
                            filename = $item.filename
                            description = $item.description
                            authority = $item.signingAuthority
                        }
                    }
                }
            }
        }
    }
    $log += "DBX Sperrliste initialisiert: $($revokedLookup.Count) gesperrte Signaturen bekannt."

    # Define WinTrust helper to compute native Authenticode SHA256 of PE binaries
    $winTrustDef = @"
using System;
using System.Runtime.InteropServices;

public class WinTrustHashResolver {
    [DllImport("wintrust.dll", SetLastError = true)]
    public static extern bool CryptCATAdminAcquireContext2(
        out IntPtr phCatAdmin,
        IntPtr pgSubsystem,
        [MarshalAs(UnmanagedType.LPWStr)] string pwszHashAlgorithm,
        IntPtr pStrongHashPolicy,
        uint dwFlags
    );

    [DllImport("wintrust.dll", SetLastError = true)]
    public static extern bool CryptCATAdminCalcHashFromFileHandle2(
        IntPtr hCatAdmin,
        IntPtr hFile,
        ref uint pcbHash,
        byte[] pbHash,
        uint dwFlags
    );

    [DllImport("wintrust.dll", SetLastError = true)]
    public static extern bool CryptCATAdminReleaseContext(IntPtr hCatAdmin, uint dwFlags);

    public static string GetSha256Authenticode(string path) {
        IntPtr hAdmin = IntPtr.Zero;
        if (!CryptCATAdminAcquireContext2(out hAdmin, IntPtr.Zero, "SHA256", IntPtr.Zero, 0)) {
            return null;
        }
        try {
            using (var fs = System.IO.File.Open(path, System.IO.FileMode.Open, System.IO.FileAccess.Read, System.IO.FileShare.ReadWrite)) {
                uint cb = 32;
                byte[] hash = new byte[32];
                if (CryptCATAdminCalcHashFromFileHandle2(hAdmin, fs.SafeFileHandle.DangerousGetHandle(), ref cb, hash, 0)) {
                    return BitConverter.ToString(hash).Replace("-", "").ToUpper();
                }
            }
        } catch {
            return null;
        } finally {
            CryptCATAdminReleaseContext(hAdmin, 0);
        }
        return null;
    }
}
"@
    Add-Type -TypeDefinition $winTrustDef -ErrorAction SilentlyContinue

    $log += "Suche EFI System Partition..."
    $espDrive = $null
    foreach ($vol in (Get-Volume -ErrorAction SilentlyContinue)) {
        if ($vol.FileSystemLabel -match "EFI|System" -or $vol.FileSystem -eq "FAT32") {
            $espDrive = $vol.DriveLetter
            if ($espDrive) { $espDrive = "${espDrive}:"; break }
        }
    }

    if (-not $espDrive) {
        $log += "ESP nicht direkt als Laufwerk sichtbar. Binde ESP via mountvol temporär ein..."
        $mountPoint = "$env:TEMP\esp_mount"
        New-Item -ItemType Directory -Force $mountPoint | Out-Null
        $output = mountvol $mountPoint /S 2>&1
        if ($LASTEXITCODE -eq 0) { $espDrive = $mountPoint }
    }

    if ($espDrive) {
        $log += "Scanne EFI Binaries in: $espDrive"
        $efiFiles = Get-ChildItem -Path $espDrive -Recurse -Include "*.efi" -ErrorAction SilentlyContinue
        $revokedFound = 0

        foreach ($file in $efiFiles) {
            $authHash = [WinTrustHashResolver]::GetSha256Authenticode($file.FullName)
            $flatHash = (Get-FileHash -Path $file.FullName -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash
            if ($flatHash) { $flatHash = $flatHash.ToUpper() }

            $matched = $null
            if ($authHash -and $revokedLookup.ContainsKey($authHash)) {
                $matched = $revokedLookup[$authHash]
            } elseif ($flatHash -and $revokedLookup.ContainsKey($flatHash)) {
                $matched = $revokedLookup[$flatHash]
            }

            if ($matched) {
                $log += "⚠ GESPERRT: $($file.FullName) [Hash: $($authHash)] -> $($matched.filename) ($($matched.description))"
                $revokedFound++
            }
        }

        if ($revokedFound -eq 0) {
            $log += "✅ Keine gesperrten EFI-Binaries gefunden ($($efiFiles.Count) Dateien mit Authenticode-SHA256 geprüft)."
        } else {
            $log += "ACHTUNG: $revokedFound gesperrte Datei(en) in der EFI-System-Partition entdeckt!"
        }
    } else {
        $log += "EFI System Partition konnte nicht gefunden/gemountet werden."
    }
} catch {
    $log += "Fehler: $($_.Exception.Message)"
}
$log -join "`n"
"#;
    run_powershell_owned(script.to_string()).await
}
