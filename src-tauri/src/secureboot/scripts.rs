//! # Embedded PowerShell Scripts for SecureBoot & BitLocker

pub const SECUREBOOT_STATUS_SCRIPT: &str = r###"
$result = @{
    is_admin = $false
    secure_boot = $false
    pk = @()
    kek = @()
    db = @()
    dbx_certs = @()
    dbx_count = 0
    available_updates = 0
    uefi_ca_2023_status = ""
    uefi_ca_2023_error = 0
    uefi_ca_2023_error_event = 0
    windows_uefi_ca_2023_capable = -1
    last_event_id = 0
    last_event_time = ""
    last_event_message = ""
    debug_log = @()
    error = $null
}

function Add-Log($msg) { $script:result.debug_log += $msg }

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$result.is_admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $result.is_admin) {
    $result.error = "Administratorrechte erforderlich, um die UEFI-Variablen zu lesen."
    $result | ConvertTo-Json -Depth 5
    return
}

# EFI_SIGNATURE_LIST parser. Returns X509 subjects/thumbprints and the total entry count.
function Read-SignatureDatabase($name) {
    $out = @{ certs = @(); entries = 0 }
    try {
        $var = Get-SecureBootUEFI -Name $name -ErrorAction Stop
        $bytes = $var.Bytes
    } catch {
        Add-Log "$($name): nicht lesbar ($($_.Exception.Message))"
        return $out
    }
    if ($null -eq $bytes -or $bytes.Length -lt 28) {
        Add-Log "$($name): leer"
        return $out
    }
    Add-Log "$($name): $($bytes.Length) Bytes"

    $offset = 0
    while ($offset + 28 -le $bytes.Length) {
        $guidBytes = New-Object byte[] 16
        [System.Array]::Copy($bytes, $offset, $guidBytes, 0, 16)
        $guid = (New-Object Guid(,$guidBytes)).ToString()
        $listSize = [System.BitConverter]::ToUInt32($bytes, $offset + 16)
        $headerSize = [System.BitConverter]::ToUInt32($bytes, $offset + 20)
        $sigSize = [System.BitConverter]::ToUInt32($bytes, $offset + 24)
        if ($listSize -lt 28 -or $offset + $listSize -gt $bytes.Length -or $sigSize -le 16) {
            Add-Log "$($name): ungültige Signaturliste bei Offset $offset"
            break
        }

        $entryOffset = $offset + 28 + $headerSize
        $entriesEnd = $offset + $listSize
        # EFI_CERT_X509_GUID
        $isX509 = ($guid -eq "a5c059a1-94e4-4aa7-87b5-ab155c2bf072")
        while ($entryOffset + $sigSize -le $entriesEnd) {
            $out.entries++
            if ($isX509) {
                $certBytes = New-Object byte[] ($sigSize - 16)
                [System.Array]::Copy($bytes, $entryOffset + 16, $certBytes, 0, $sigSize - 16)
                try {
                    $x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($certBytes)
                    $out.certs += @{
                        subject = $x509.Subject
                        thumbprint = $x509.Thumbprint
                        valid_until = $x509.NotAfter.ToString("yyyy-MM-dd")
                        is_expired = [bool]($x509.NotAfter -lt (Get-Date))
                    }
                } catch {
                    Add-Log "$($name): X509 nicht lesbar bei Offset $entryOffset"
                }
            }
            $entryOffset += $sigSize
        }
        $offset += $listSize
    }
    return $out
}

try {
    try {
        $result.secure_boot = [bool](Confirm-SecureBootUEFI -ErrorAction Stop)
    } catch {
        Add-Log "Confirm-SecureBootUEFI: $($_.Exception.Message)"
    }

    $result.pk  = @((Read-SignatureDatabase "PK").certs)
    $result.kek = @((Read-SignatureDatabase "KEK").certs)
    $result.db  = @((Read-SignatureDatabase "db").certs)
    $dbx = Read-SignatureDatabase "dbx"
    $result.dbx_certs = @($dbx.certs)
    $result.dbx_count = $dbx.entries

    $sb = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot" -ErrorAction SilentlyContinue
    if ($sb -and $null -ne $sb.AvailableUpdates) { $result.available_updates = [int]$sb.AvailableUpdates }

    $svc = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\Servicing" -ErrorAction SilentlyContinue
    if ($svc) {
        if ($null -ne $svc.UEFICA2023Status) { $result.uefi_ca_2023_status = [string]$svc.UEFICA2023Status }
        if ($null -ne $svc.UEFICA2023Error) { $result.uefi_ca_2023_error = [int64]$svc.UEFICA2023Error }
        if ($null -ne $svc.UEFICA2023ErrorEvent) { $result.uefi_ca_2023_error_event = [int]$svc.UEFICA2023ErrorEvent }
        if ($null -ne $svc.WindowsUEFICA2023Capable) { $result.windows_uefi_ca_2023_capable = [int]$svc.WindowsUEFICA2023Capable }
    }
    if (-not $result.uefi_ca_2023_status) { $result.uefi_ca_2023_status = "NotStarted" }

    # 1801 = new certificates not applied yet, 1808 = certificates applied (KB5062713)
    try {
        $ev = Get-WinEvent -FilterHashtable @{ LogName = "System"; Id = 1801, 1808 } -MaxEvents 1 -ErrorAction Stop
        if ($ev) {
            $result.last_event_id = $ev.Id
            $result.last_event_time = $ev.TimeCreated.ToString("yyyy-MM-dd HH:mm")
            $msg = [string]$ev.Message
            if ($msg.Length -gt 300) { $msg = $msg.Substring(0, 300) + "..." }
            $result.last_event_message = $msg
        }
    } catch {
        Add-Log "Keine Secure-Boot-Events 1801/1808 gefunden"
    }
} catch {
    $result.error = $_.Exception.Message
}

$result | ConvertTo-Json -Depth 5
"###;

pub const BITLOCKER_KEY_SCRIPT: &str = r###"
$drives = @()
try {
    $blvs = Get-BitLockerVolume -ErrorAction SilentlyContinue
    foreach ($v in $blvs) {
        foreach ($kp in $v.KeyProtector) {
            if ($kp.KeyProtectorType -eq "RecoveryPassword") {
                $drives += @{
                    drive = $v.MountPoint
                    key_id = $kp.KeyProtectorId
                    recovery_key = $kp.RecoveryPassword
                }
            }
        }
    }
} catch {
    # No BitLocker or no admin
}
$drives | ConvertTo-Json -Depth 3
"###;

/// Scans the EFI System Partition for binaries whose Authenticode hash is revoked in
/// Microsoft's current DBX list, and reports which CA signed the Windows boot manager.
pub const ESP_SCAN_SCRIPT: &str = r###"
$log = @()
$mountedLetter = $null
try {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw "Administratorrechte erforderlich."
    }

    $jsonUrl = "https://raw.githubusercontent.com/microsoft/secureboot_objects/main/PreSignedObjects/DBX/dbx_info_msft_latest.json"
    $log += "Lade aktuelle Microsoft-DBX-Liste (github.com/microsoft/secureboot_objects)..."
    $dbxJson = Invoke-RestMethod -Uri $jsonUrl -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop

    $revokedLookup = @{}
    if ($dbxJson.images) {
        foreach ($archProp in $dbxJson.images.PSObject.Properties) {
            foreach ($item in @($archProp.Value)) {
                if ($item.authenticodeHash) {
                    $revokedLookup[$item.authenticodeHash.Trim().ToUpper()] = $item
                }
            }
        }
    }
    if ($revokedLookup.Count -eq 0) { throw "DBX-Liste enthält keine Hashes, Format geändert?" }
    $log += "DBX-Liste: $($revokedLookup.Count) gesperrte Authenticode-Hashes."

    $winTrustDef = @"
using System;
using System.Runtime.InteropServices;

public class WinTrustHashResolver {
    [DllImport("wintrust.dll", SetLastError = true)]
    static extern bool CryptCATAdminAcquireContext2(out IntPtr phCatAdmin, IntPtr pgSubsystem,
        [MarshalAs(UnmanagedType.LPWStr)] string pwszHashAlgorithm, IntPtr pStrongHashPolicy, uint dwFlags);

    [DllImport("wintrust.dll", SetLastError = true)]
    static extern bool CryptCATAdminCalcHashFromFileHandle2(IntPtr hCatAdmin, IntPtr hFile,
        ref uint pcbHash, byte[] pbHash, uint dwFlags);

    [DllImport("wintrust.dll", SetLastError = true)]
    static extern bool CryptCATAdminReleaseContext(IntPtr hCatAdmin, uint dwFlags);

    public static string GetSha256Authenticode(string path) {
        IntPtr hAdmin;
        if (!CryptCATAdminAcquireContext2(out hAdmin, IntPtr.Zero, "SHA256", IntPtr.Zero, 0)) return null;
        try {
            using (var fs = System.IO.File.Open(path, System.IO.FileMode.Open, System.IO.FileAccess.Read, System.IO.FileShare.ReadWrite)) {
                uint cb = 32;
                byte[] hash = new byte[32];
                if (CryptCATAdminCalcHashFromFileHandle2(hAdmin, fs.SafeFileHandle.DangerousGetHandle(), ref cb, hash, 0)) {
                    return BitConverter.ToString(hash).Replace("-", "");
                }
            }
        } catch {
        } finally {
            CryptCATAdminReleaseContext(hAdmin, 0);
        }
        return null;
    }
}
"@
    if (-not ("WinTrustHashResolver" -as [type])) { Add-Type -TypeDefinition $winTrustDef -ErrorAction Stop }

    # Find the ESP by its GPT partition type, never by label or file system.
    $espGuid = "{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}"
    $esp = Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.GptType -eq $espGuid } |
        Select-Object -First 1
    if (-not $esp) { throw "Keine EFI-Systempartition gefunden (kein GPT/UEFI-System?)." }

    $espRoot = ($esp.AccessPaths | Where-Object { $_ -match '^[A-Z]:\\$' } | Select-Object -First 1)
    if (-not $espRoot) {
        $used = (Get-PSDrive -PSProvider FileSystem).Name
        $free = [char[]](90..68) | Where-Object { $used -notcontains [string]$_ } | Select-Object -First 1
        if (-not $free) { throw "Kein freier Laufwerksbuchstabe zum Einhängen der ESP." }
        $out = & mountvol "$($free):" /S 2>&1
        if ($LASTEXITCODE -ne 0) { throw "mountvol fehlgeschlagen: $out" }
        $mountedLetter = "$($free):"
        $espRoot = "$mountedLetter\"
        $log += "ESP temporär als $mountedLetter eingehängt."
    }
    $log += "Scanne EFI-Dateien in $espRoot (Datenträger $($esp.DiskNumber), Partition $($esp.PartitionNumber))"

    $efiFiles = @(Get-ChildItem -Path $espRoot -Recurse -Include "*.efi" -File -ErrorAction SilentlyContinue)
    $revokedFound = 0
    $unhashed = 0
    foreach ($file in $efiFiles) {
        $authHash = [WinTrustHashResolver]::GetSha256Authenticode($file.FullName)
        if (-not $authHash) { $unhashed++; continue }
        $matched = $revokedLookup[$authHash.ToUpper()]
        if ($matched) {
            $log += "⚠ GESPERRT: $($file.FullName.Substring($espRoot.Length)) -> $($matched.filename) ($($matched.description))"
            $revokedFound++
        }
    }

    # Which CA signed the Windows boot manager? PCA 2011 = old, Windows UEFI CA 2023 = new.
    $bootmgr = Join-Path $espRoot "EFI\Microsoft\Boot\bootmgfw.efi"
    if (Test-Path $bootmgr) {
        $sig = Get-AuthenticodeSignature -FilePath $bootmgr
        $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
        $chain.ChainPolicy.RevocationMode = "NoCheck"
        $issuer = ""
        if ($sig.SignerCertificate) {
            [void]$chain.Build($sig.SignerCertificate)
            $issuer = ($chain.ChainElements | ForEach-Object { $_.Certificate.Subject } |
                Where-Object { $_ -match "PCA 2011|UEFI CA 2023" } | Select-Object -First 1)
            if (-not $issuer) { $issuer = $sig.SignerCertificate.Issuer }
        }
        $log += "Windows Boot Manager signiert über: $issuer"
    }

    if ($unhashed -gt 0) { $log += "Hinweis: $unhashed Datei(en) ließen sich nicht hashen (kein PE-Format oder gesperrt)." }
    if ($revokedFound -eq 0) {
        $log += "✅ Keine gesperrten EFI-Dateien gefunden ($($efiFiles.Count) Dateien geprüft)."
    } else {
        $log += "ACHTUNG: $revokedFound gesperrte Datei(en) in der EFI-Systempartition."
    }
} catch {
    $log += "Fehler: $($_.Exception.Message)"
} finally {
    if ($mountedLetter) {
        & mountvol $mountedLetter /D 2>&1 | Out-Null
        $log += "ESP wieder ausgehängt."
    }
}
$log -join "`n"
"###;
