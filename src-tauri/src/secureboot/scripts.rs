//! # Embedded PowerShell Scripts for SecureBoot & BitLocker

pub const SECUREBOOT_STATUS_SCRIPT: &str = r###"
$result = @{
    secure_boot = $false
    pk = @()
    kek = @()
    db = @()
    dbx_count = 0
    available_updates = 0
    uefi_ca_2023_status = ""
    error = $null
}

$script:debugLog = @()
$script:debugLog += "--- UEFI Diagnostik gestartet ---"
$script:debugLog += "Datum: $(Get-Date)"

try {
    # 1. Is Secure Boot enabled?
    try {
        $result.secure_boot = (Confirm-SecureBootUEFI -ErrorAction Stop)
        $script:debugLog += "Confirm-SecureBootUEFI: $($result.secure_boot)"
    } catch {
        $result.secure_boot = $false
        $script:debugLog += "Confirm-SecureBootUEFI fehlgeschlagen: $($_.Exception.Message)"
    }

    # 2. C# P/Invoke definitions for direct UEFI variable query
    $Definition = @"
using System;
using System.Runtime.InteropServices;

public class UEFIVariables {
    [DllImport("ntdll.dll")]
    public static extern int RtlAdjustPrivilege(int privilege, bool enable, bool client, out bool wasEnabled);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern uint GetFirmwareEnvironmentVariable(string lpName, string lpGuid, byte[] pBuffer, uint nSize);
}
"@
    Add-Type -TypeDefinition $Definition -ErrorAction SilentlyContinue

    function Get-UefiVariableBytes($name) {
        $guid = if ($name -eq "PK" -or $name -eq "KEK") {
            "{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}"
        } else {
            "{D719B2CB-3D3A-4596-A3BC-DAD00E67656F}"
        }
        
        $wasEnabled = $false
        # Privilege 22 = SeSystemEnvironmentPrivilege
        $resPriv = [UEFIVariables]::RtlAdjustPrivilege(22, $true, $false, [ref]$wasEnabled)
        $script:debugLog += "  RtlAdjustPrivilege für $($name) returned: $resPriv"
        
        $buf = New-Object byte[] 262144
        $size = [UEFIVariables]::GetFirmwareEnvironmentVariable($name, $guid, $buf, $buf.Length)
        if ($size -gt 0) {
            $slice = New-Object byte[] $size
            [System.Array]::Copy($buf, 0, $slice, 0, $size)
            return ,$slice
        } else {
            $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
            $script:debugLog += "  GetFirmwareEnvironmentVariable für $($name) fehlgeschlagen. Win32-Fehler: $err"
            return $null
        }
    }

    # 3. Helper function to slice byte arrays safely
    function Get-ByteArraySlice($source, $start, $length) {
        $slice = New-Object byte[] $length
        [System.Array]::Copy($source, $start, $slice, 0, $length)
        return ,$slice
    }

    # 4. Helper function to parse UEFI signature list
    function Parse-UefiCertDatabase($name) {
        $certs = @()
        $script:debugLog += "Lese UEFI-Variable: $($name)"
        try {
            $bytes = Get-UefiVariableBytes $name
            if ($null -eq $bytes) {
                $script:debugLog += "  $($name) konnte nicht geladen werden (oder existiert nicht)"
                return ,$certs
            }
            $script:debugLog += "  $($name) geladen. Bytes: $($bytes.Length)"
            if ($bytes.Length -lt 28) { 
                $script:debugLog += "  $($name) hat zu wenig Bytes oder ist leer"
                return ,$certs 
            }

            $offset = 0
            while ($offset -lt $bytes.Length) {
                if ($offset + 28 -gt $bytes.Length) { break }
                
                # Read GUID
                $guidBytes = Get-ByteArraySlice $bytes $offset 16
                $guid = New-Object Guid(,$guidBytes)
                
                # Read sizes (little-endian)
                $listSize = [System.BitConverter]::ToUInt32($bytes, $offset + 16)
                $headerSize = [System.BitConverter]::ToUInt32($bytes, $offset + 20)
                $sigSize = [System.BitConverter]::ToUInt32($bytes, $offset + 24)
                
                $script:debugLog += "  Liste bei Offset $($offset): Guid=$($guid.ToString()), ListSize=$listSize, HeaderSize=$headerSize, SigSize=$sigSize"
                
                if ($listSize -le 0 -or $offset + $listSize -gt $bytes.Length) { 
                    $script:debugLog += "    Ungueltige ListSize ($listSize) oder Offset-Ueberlauf"
                    break 
                }
                
                # EFI_CERT_X509_GUID: a5c059a1-94e4-4aa7-87b5-ab155c2bf072
                $isX509 = ($guid.ToString() -eq "a5c059a1-94e4-4aa7-87b5-ab155c2bf072")
                
                if ($isX509 -and $sigSize -gt 16) {
                    $entryOffset = $offset + 28 + $headerSize
                    $entriesEnd = $offset + $listSize
                    
                    while ($entryOffset + $sigSize -le $entriesEnd) {
                        $certDataOffset = $entryOffset + 16
                        $certDataLength = $sigSize - 16
                        
                        if ($certDataOffset + $certDataLength -le $bytes.Length) {
                            $certBytes = Get-ByteArraySlice $bytes $certDataOffset $certDataLength
                            try {
                                $x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($certBytes)
                                $subject = $x509.Subject
                                $thumbprint = $x509.Thumbprint
                                $notAfter = if ($x509.NotAfter) { $x509.NotAfter.ToString("yyyy-MM-dd") } else { "" }
                                $isExpired = ($x509.NotAfter -lt (Get-Date))
                                $is2023 = ($subject -match "2023" -or $thumbprint -match "(?i)45A0FA4F.*|.*CA2023.*")
                                $isMicrosoft = ($subject -match "Microsoft")
                                
                                $script:debugLog += "    Cert geladen: $subject (Thumbprint: $thumbprint, is2023: $is2023)"
                                
                                $certs += @{
                                    subject = $subject
                                    thumbprint = $thumbprint
                                    valid_until = $notAfter
                                    is_expired = [bool]$isExpired
                                    is_2023 = [bool]$is2023
                                    is_microsoft = [bool]$isMicrosoft
                                }
                            } catch {
                                $script:debugLog += "    X509 Parse-Fehler bei Offset $($certDataOffset): $($_.Exception.Message)"
                            }
                        }
                        $entryOffset += $sigSize
                    }
                } else {
                    $script:debugLog += "    Liste ist kein X509 oder SigSize ($sigSize) zu klein"
                }
                $offset += $listSize
            }
        } catch {
            $script:debugLog += "  Fehler beim Lesen/Parsen von $($name): $($_.Exception.Message)"
            $result.error = $_.Exception.Message
        }
        return ,$certs
    }

    # 5. Parse PK, KEK, db
    $result.pk  = Parse-UefiCertDatabase("PK")
    $result.kek = Parse-UefiCertDatabase("KEK")
    $result.db  = Parse-UefiCertDatabase("db")

    # 6. DBX entry count
    function Get-DbxEntryCount() {
        $script:debugLog += "Lese UEFI-Variable: dbx"
        try {
            $bytes = Get-UefiVariableBytes "dbx"
            if ($null -eq $bytes) {
                $script:debugLog += "  dbx konnte nicht gelesen werden oder existiert nicht"
                return 0
            }
            $script:debugLog += "  dbx geladen. Bytes: $($bytes.Length)"
            if ($bytes.Length -lt 28) { return 0 }

            $count = 0
            $offset = 0
            while ($offset -lt $bytes.Length) {
                if ($offset + 28 -gt $bytes.Length) { break }
                
                # Read GUID
                $guidBytes = Get-ByteArraySlice $bytes $offset 16
                $guid = New-Object Guid(,$guidBytes)
                
                # Read sizes
                $listSize = [System.BitConverter]::ToUInt32($bytes, $offset + 16)
                $headerSize = [System.BitConverter]::ToUInt32($bytes, $offset + 20)
                $sigSize = [System.BitConverter]::ToUInt32($bytes, $offset + 24)
                
                if ($listSize -le 0 -or $offset + $listSize -gt $bytes.Length) { break }
                
                if ($sigSize -gt 0) {
                    $entriesSize = $listSize - 28 - $headerSize
                    $entriesCount = [Math]::Floor($entriesSize / $sigSize)
                    if ($entriesCount -gt 0) {
                        $count += $entriesCount
                    }
                }
                $offset += $listSize
            }
            $script:debugLog += "  dbx Eintraege gezaehlt: $count"
            return $count
        } catch {
            $script:debugLog += "  Fehler beim Lesen von dbx: $($_.Exception.Message)"
            return 0
        }
    }
    $result.dbx_count = Get-DbxEntryCount

    # 7. AvailableUpdates registry bits
    $auPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot"
    $auKey = Get-ItemProperty $auPath -ErrorAction SilentlyContinue
    $result.available_updates = if ($auKey -and $auKey.PSObject.Properties["AvailableUpdates"]) { 
        [int]$auKey.AvailableUpdates 
    } else { 0 }
    $script:debugLog += "AvailableUpdates: $($result.available_updates)"

    # 8. UEFI CA 2023 Capable/Status (BlackLotus mitigation)
    $svcPath = "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\Servicing"
    $svcKey = Get-ItemProperty $svcPath -ErrorAction SilentlyContinue
    if ($svcKey -and $null -ne $svcKey.UEFICA2023Status) {
        $result.uefi_ca_2023_status = [string]$svcKey.UEFICA2023Status
    } else {
        $result.uefi_ca_2023_status = "NotStarted"
    }
    $script:debugLog += "UEFICA2023Status: $($result.uefi_ca_2023_status)"

} catch {
    $result.error = $_.Exception.Message
    $script:debugLog += "Hauptfehler: $($_.Exception.Message)"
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
