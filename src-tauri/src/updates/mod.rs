//! # updates - Windows Update & Compliance Management System
//!
//! Decomposed into modular sub-components:
//! - `eol`: Date calculations and Windows OS lifecycle evaluation
//! - `report`: HTML compliance risk report builder
//! - `script`: Windows Update reset batch script generator

pub mod eol;
pub mod report;
pub mod script;

pub use eol::*;
pub use report::*;
pub use script::*;

use serde_json::Value;
use std::path::{Path, PathBuf};

#[tauri::command]
pub fn get_windows_update_reset_script() -> &'static str {
    generate_wu_reset_script()
}

#[tauri::command]
pub async fn scan_windows_updates() -> Result<Value, String> {
    let script = r#"
$ErrorActionPreference = "SilentlyContinue"

function Get-KBNumbers {
    param([string]$Title)
    if ([string]::IsNullOrWhiteSpace($Title)) { return @() }
    return @([regex]::Matches($Title, 'KB(\d+)') | ForEach-Object { $_.Groups[1].Value })
}

try {
    $svc = Get-Service -Name wuauserv -ErrorAction SilentlyContinue
    if ($svc.Status -ne 'Running') {
        Set-Service -Name wuauserv -StartupType Manual
        Start-Service -Name wuauserv
        Start-Sleep -Seconds 2
    }
} catch {}

try {
    $os = Get-WmiObject Win32_OperatingSystem
    $cs = Get-WmiObject Win32_ComputerSystem
    $hostMetadata = @{
        hostname       = $env:COMPUTERNAME
        domain         = $cs.Domain
        osName         = $os.Caption
        osVersion      = $os.Version
        osArchitecture = $os.OSArchitecture
        lastBootTime   = if ($os.LastBootUpTime) { [Management.ManagementDateTimeConverter]::ToDateTime($os.LastBootUpTime).ToString("o") } else { "" }
    }
} catch {
    $hostMetadata = @{ hostname = $env:COMPUTERNAME }
}

$allHistory = @()
$missingUpdates = @()
$scriptErrors = @()

$searchFailed = $true
$lastOnlineSearch = $null

# The search below only reads the local cache, so its result is as old as the
# last online search of Windows itself.
try {
    $lastSuccess = (New-Object -ComObject Microsoft.Update.AutoUpdate).Results.LastSearchSuccessDate
    if ($lastSuccess -is [datetime] -and $lastSuccess.Year -gt 2000) {
        $lastOnlineSearch = [datetime]::SpecifyKind($lastSuccess, [DateTimeKind]::Utc).ToString("o")
    }
} catch {}

$searcher = $null
try {
    $session = New-Object -ComObject Microsoft.Update.Session -ErrorAction Stop
    $searcher = $session.CreateUpdateSearcher()
    $searcher.Online = $false

    $total = 0
    try { $total = $searcher.GetTotalHistoryCount() } catch { $total = 500 }

    if ($total -gt 0) {
        $history = $searcher.QueryHistory(0, [Math]::Min($total, 1000))
        foreach ($entry in $history) {
            if ($null -eq $entry.Title) { continue }
            $obj = @{
                title       = $entry.Title
                kbNumbers   = @(Get-KBNumbers -Title $entry.Title)
                date        = if ($entry.Date) { $entry.Date.ToString("o") } else { $null }
                succeeded   = ($entry.ResultCode -eq 2 -or $entry.ResultCode -eq 3)
                source      = "WUA"
            }
            $allHistory += New-Object PSObject -Property $obj
        }
    }
} catch {
    $scriptErrors += "WUA History failed: $($_.Exception.Message)"
}

if ($null -ne $searcher) {
    try {
        $searchResult = $searcher.Search("IsInstalled=0 AND IsHidden=0")
        if ($searchResult -and $searchResult.Updates) {
            foreach ($update in $searchResult.Updates) {
                $obj = @{
                    title              = $update.Title
                    kbNumbers          = @($update.KBArticleIDs | ForEach-Object { $_ })
                    severity           = if ($update.MsrcSeverity) { $update.MsrcSeverity } else { "Unspecified" }
                    lastDeploymentDate = if ($update.LastDeploymentChangeTime) { $update.LastDeploymentChangeTime.ToString("o") } else { $null }
                }
                $missingUpdates += New-Object PSObject -Property $obj
            }
            $searchFailed = $false
        }
    } catch {
        $scriptErrors += "WUA Search failed: $($_.Exception.Message)"
    }
}

$esuActive = [bool]$false
try {
    $esuLics = Get-WmiObject SoftwareLicensingProduct -Filter "Name LIKE '%Extended Security Updates%'" -ErrorAction SilentlyContinue
    if ($esuLics -and @($esuLics | Where-Object { $_.LicenseStatus -eq 1 }).Count -gt 0) {
        $esuActive = [bool]$true
    }
} catch { }

try {
    $qfe = Get-Hotfix -ErrorAction SilentlyContinue
    foreach ($patch in $qfe) {
        $kb = "$($patch.HotFixID)".ToUpper().Replace("KB", "")
        if ([string]::IsNullOrWhiteSpace($kb)) { continue }

        $pDate = $null
        if ($patch.InstalledOn) {
            try { $pDate = ([datetime]$patch.InstalledOn).ToString("o") } catch {}
        }

        $allHistory += New-Object PSObject -Property @{
            title     = "Update (KB$kb)"
            kbNumbers = @($kb)
            date      = $pDate
            succeeded = $true
            source    = "QFE"
        }
    }
} catch {}

$installedUpdates = @($allHistory | Where-Object { $_.succeeded } | Group-Object -Property {
    if ($_.kbNumbers.Count -gt 0) { return "KB" + $_.kbNumbers[0] } else { return $_.title }
} | ForEach-Object {
    $_.Group | Sort-Object date -Descending | Select-Object -First 1
})

$payload = @{
    host             = $hostMetadata
    summary          = @{
        missingUpdates   = $missingUpdates.Count
        criticalMissing  = @($missingUpdates | Where-Object { $_.severity -eq "Critical" }).Count
        importantMissing = @($missingUpdates | Where-Object { $_.severity -eq "Important" }).Count
        successfulInstalls = $installedUpdates.Count
        esuActive         = $esuActive
    }
    missingUpdates   = $missingUpdates
    installedUpdates = $installedUpdates
    searchFailed     = $searchFailed
    lastOnlineSearch = $lastOnlineSearch
    errors           = $scriptErrors
}

$payload | ConvertTo-Json -Depth 5 -Compress
"#;

    let json_str = crate::system_info::run_powershell(script).await?;
    let val: Value = serde_json::from_str(&json_str).map_err(|e| e.to_string())?;
    Ok(val)
}

/// Builds the security report and writes it into `target_dir`, returning the
/// full path of the written file.
///
/// Kept separate from [`generate_update_report`] so the report logic can be
/// tested against a temporary directory: the command wrapper is the only part
/// that touches the real Desktop and launches the system viewer.
pub async fn write_update_report_to(data: Value, target_dir: &Path) -> Result<String, String> {
    let host = data.get("host").ok_or("Missing host details")?;
    let summary = data.get("summary").ok_or("Missing summary details")?;
    let missing_updates = data
        .get("missingUpdates")
        .and_then(|v| v.as_array())
        .ok_or("Missing missing updates list")?;
    let installed_updates = data
        .get("installedUpdates")
        .and_then(|v| v.as_array())
        .ok_or("Missing installed updates list")?;

    let hostname = host
        .get("hostname")
        .and_then(|v| v.as_str())
        .unwrap_or("UnknownHost");
    let os_name = host.get("osName").and_then(|v| v.as_str()).unwrap_or("");
    let os_version = host.get("osVersion").and_then(|v| v.as_str()).unwrap_or("");

    let build_number = extract_build_number(os_version);
    let esu_active = summary
        .get("esuActive")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let critical_count = summary
        .get("criticalMissing")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let important_count = summary
        .get("importantMissing")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let total_missing = summary
        .get("missingUpdates")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let (eol_status, eol_friendly, eol_date_str) = evaluate_eol(os_name, build_number);

    let risk = UpdateReportGenerator::evaluate_risk_level(RiskEvaluationContext {
        eol_status,
        eol_friendly: &eol_friendly,
        eol_date_str,
        esu_active,
        critical_count,
        important_count,
        total_missing,
    });

    let missing_rows = UpdateReportGenerator::build_missing_rows(missing_updates);
    let installed_rows = UpdateReportGenerator::build_installed_rows(installed_updates);

    let html = UpdateReportGenerator::render_html_template(
        &risk,
        host,
        critical_count,
        important_count,
        &missing_rows,
        &installed_rows,
    );

    let _ = tokio::fs::create_dir_all(target_dir).await;

    let now = get_current_date();
    let file_name = format!(
        "Security_Report_{}_{:04}{:02}{:02}.html",
        hostname, now.0, now.1, now.2
    );
    let report_path = target_dir.join(file_name);

    tokio::fs::write(&report_path, html).await.map_err(|e| {
        // Include both the attempted path and the OS error for clearer diagnostics
        format!(
            "Fehler beim Schreiben des Berichts ({}): {}",
            report_path.display(),
            e
        )
    })?;

    Ok(report_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn generate_update_report(data: Value) -> Result<String, String> {
    let report_path_str = write_update_report_to(data, &resolve_desktop_dir()).await?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("cmd.exe")
            .args(["/C", "start", "", &report_path_str])
            .creation_flags(0x08000000)
            .spawn();
    }

    Ok(report_path_str)
}

/// Resolves the actual Desktop directory on Windows, taking OneDrive and registry redirections into account.
pub fn resolve_desktop_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        // 1. Try reading User Shell Folders Desktop key from registry
        if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders")
        {
            if let Ok(desktop_raw) = hkcu.get_value::<String, _>("Desktop") {
                let userprofile = std::env::var("USERPROFILE").unwrap_or_default();
                let systemdrive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
                let expanded = desktop_raw
                    .replace("%USERPROFILE%", &userprofile)
                    .replace("%SystemDrive%", &systemdrive);
                let p = PathBuf::from(&expanded);
                if p.exists() {
                    return p;
                }
            }
        }

        // 2. Try OneDrive Desktop or standard Desktop
        if let Ok(userprofile) = std::env::var("USERPROFILE") {
            let onedrive_desktop = PathBuf::from(&userprofile).join("OneDrive").join("Desktop");
            if onedrive_desktop.exists() {
                return onedrive_desktop;
            }
            let standard_desktop = PathBuf::from(&userprofile).join("Desktop");
            if standard_desktop.exists() {
                return standard_desktop;
            }
            if std::fs::create_dir_all(&standard_desktop).is_ok() {
                return standard_desktop;
            }
        }

        // 3. Fallback to Public Desktop
        if let Ok(public) = std::env::var("PUBLIC") {
            let public_desktop = PathBuf::from(&public).join("Desktop");
            if public_desktop.exists() {
                return public_desktop;
            }
        }
    }

    // 4. Use the `dirs` crate as a generic fallback (works on all platforms)
    if let Some(dir) = dirs::desktop_dir() {
        if dir.exists() {
            return dir;
        }
    }

    // 5. Final fallback to temp_dir or current_dir
    let temp = std::env::temp_dir();
    if temp.exists() {
        return temp;
    }
    std::env::current_dir().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_base64_encode_updates() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
    }

    #[test]
    fn test_parse_date_de_valid() {
        assert_eq!(parse_date_de("14.10.2025"), Some((2025, 10, 14)));
        assert_eq!(parse_date_de("01.01.2030"), Some((2030, 1, 1)));
    }

    #[test]
    fn test_parse_date_de_invalid() {
        assert_eq!(parse_date_de("invalid"), None);
        assert_eq!(parse_date_de("14-10-2025"), None);
    }

    #[test]
    fn test_extract_build_number() {
        assert_eq!(extract_build_number("10.0.19045"), 19045);
        assert_eq!(extract_build_number("10.0.22631"), 22631);
        assert_eq!(extract_build_number(""), 0);
    }

    #[test]
    fn test_format_date() {
        assert_eq!(format_date("2024-05-15T00:00:00Z"), "15.05.2024");
        assert_eq!(format_date(""), "---");
        assert_eq!(format_date("plain_text"), "plain_text");
    }

    #[test]
    fn test_days_diff() {
        let d1 = (2024, 1, 1);
        let d2 = (2024, 1, 10);
        assert_eq!(days_diff(d1, d2), 9);
    }

    #[test]
    fn test_evaluate_eol_win10_22h2() {
        let (status, friendly, eol_str) = evaluate_eol("Windows 10 Pro", 19045);
        assert!(!friendly.is_empty());
        assert_eq!(eol_str, "14.10.2025");
        assert!(status == "EOL" || status == "SOON" || status == "SUPPORTED");
    }

    #[test]
    fn test_evaluate_eol_win7() {
        let (status, friendly, eol_str) = evaluate_eol("Windows 7 Ultimate", 7601);
        assert_eq!(status, "EOL");
        assert_eq!(friendly, "Windows 7");
        assert_eq!(eol_str, "14.01.2020");
    }

    #[test]
    fn test_evaluate_eol_empty_os() {
        let (status, _, _) = evaluate_eol("", 0);
        assert_eq!(status, "SUPPORTED");
    }

    #[test]
    fn test_risk_assessment_secure() {
        let risk = UpdateReportGenerator::evaluate_risk_level(RiskEvaluationContext {
            eol_status: "SUPPORTED",
            eol_friendly: "Windows 11",
            eol_date_str: "13.10.2026",
            esu_active: false,
            critical_count: 0,
            important_count: 0,
            total_missing: 0,
        });
        assert_eq!(risk.risk_level, "SICHER");
        assert_eq!(risk.compliance_status, "Vollständig Erfüllt");
    }

    #[test]
    fn test_evaluate_eol_win11_23h2() {
        let (status, friendly, eol_str) = evaluate_eol("Windows 11 Pro", 22631);
        assert_eq!(friendly, "Windows 11 23H2");
        assert_eq!(eol_str, "11.11.2025");
        assert!(status == "EOL" || status == "SOON" || status == "SUPPORTED");
    }

    #[test]
    fn test_evaluate_eol_server2022() {
        let (status, friendly, eol_str) = evaluate_eol("Windows Server 2022 Standard", 20348);
        assert_eq!(friendly, "Windows Server 2022");
        assert_eq!(eol_str, "14.10.2031");
        assert_eq!(status, "SUPPORTED");
    }

    #[test]
    fn missing_critical_updates_outrank_a_close_support_date() {
        let assess = |eol_status, esu_active, critical_count, important_count| {
            UpdateReportGenerator::evaluate_risk_level(RiskEvaluationContext {
                eol_status,
                eol_friendly: "Windows 11 25H2",
                eol_date_str: "12.10.2027",
                esu_active,
                critical_count,
                important_count,
                total_missing: critical_count + important_count,
            })
        };
        let risk = assess("SOON", false, 4, 0);
        assert_eq!(risk.risk_level, "KRITISCH");
        assert!(risk.risk_text.contains("12.10.2027"));
        assert_eq!(assess("EOL", true, 1, 0).risk_level, "KRITISCH");
        assert_eq!(assess("SOON", false, 0, 2).risk_level, "HOCH");
        assert_eq!(assess("SOON", false, 0, 0).risk_level, "WARNUNG (BALD EOL)");
        assert_eq!(assess("EOL", true, 0, 0).risk_level, "MODERAT (EOL-ESU)");
        assert_eq!(assess("EOL", false, 4, 0).risk_level, "KRITISCH (EOL)");
    }

    #[test]
    fn test_evaluate_eol_win11_26h2() {
        // Build 26300 is 26H2, not 25H2 (the old table fell through to 25H2).
        let (_, friendly, eol_str) = evaluate_eol("Windows 11 Pro", 26300);
        assert_eq!(friendly, "Windows 11 26H2");
        assert_eq!(eol_str, "10.10.2028");
        let (_, friendly, eol_str) = evaluate_eol("Windows 11 Enterprise", 26300);
        assert_eq!(friendly, "Windows 11 26H2");
        assert_eq!(eol_str, "09.10.2029");
    }

    #[test]
    fn test_evaluate_eol_win11_25h2_second_tuesday() {
        let (_, friendly, eol_str) = evaluate_eol("Windows 11 Pro", 26200);
        assert_eq!(friendly, "Windows 11 25H2");
        assert_eq!(eol_str, "12.10.2027");
    }

    #[test]
    fn test_evaluate_eol_win11_unknown_newer_build() {
        let (status, friendly, eol_str) = evaluate_eol("Windows 11 Pro", 26500);
        assert_eq!(status, "SUPPORTED");
        assert_eq!(friendly, "Windows 11 (Build 26500)");
        assert_eq!(eol_str, "");
    }

    #[test]
    fn test_risk_assessment_critical() {
        let risk = UpdateReportGenerator::evaluate_risk_level(RiskEvaluationContext {
            eol_status: "SUPPORTED",
            eol_friendly: "Windows 11 23H2",
            eol_date_str: "11.11.2025",
            esu_active: false,
            critical_count: 3,
            important_count: 1,
            total_missing: 4,
        });
        assert_eq!(risk.risk_level, "KRITISCH");
        assert_eq!(risk.compliance_status, "Nicht erfüllt (DSGVO-Risiko)");
    }

    #[tokio::test]
    async fn test_generate_update_report() {
        let data = serde_json::json!({
            "host": {"hostname": "testpc", "osName": "Windows 10 Pro", "osVersion": "10.0.19045"},
            "summary": {"esuActive": false, "criticalMissing": 0, "importantMissing": 0, "missingUpdates": 0},
            "missingUpdates": [],
            "installedUpdates": []
        });
        // Write into a temp directory: the test must not drop files on the
        // real Desktop, nor launch the system viewer via `generate_update_report`.
        let target_dir = std::env::temp_dir().join("adminium_test_update_report");
        let result = write_update_report_to(data, &target_dir).await;
        assert!(result.is_ok());
        let path_str = result.unwrap();
        let path = std::path::Path::new(&path_str);
        assert!(path.exists());
        assert!(path.starts_with(&target_dir));
        // Clean up
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_dir(&target_dir);
    }
}
