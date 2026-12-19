$ErrorActionPreference = 'SilentlyContinue'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# 1. Antivirus
$av = @()
$wmiAV = Get-CimInstance -Namespace "root/SecurityCenter2" -ClassName AntiVirusProduct -ErrorAction SilentlyContinue
if ($wmiAV) {
    foreach ($a in $wmiAV) {
        $active = (($a.productState -band 0x1000) -ne 0)
        $av += @{ name = $a.displayName; status = if ($active) { "Aktiv" } else { "Inaktiv" } }
    }
}
$services = @{
    ekrn              = 'ESET'
    SAVService        = 'Sophos'
    AVP               = 'Kaspersky'
    EPSecurityService = 'Bitdefender'
    ntrtscan          = 'Trend Micro'
    mfefire           = 'McAfee'
    CSFalconService   = 'CrowdStrike'
    SentinelAgent     = 'SentinelOne'
    GDataAVServer     = 'G DATA'
}
foreach ($sName in $services.Keys) {
    $s = Get-Service -Name $sName -ErrorAction SilentlyContinue
    if ($s) {
        $avName = $services[$sName]
        if (-not ($av | Where-Object { $_.name -like "*$avName*" -or $avName -like "*$($_.name)*" })) {
            $av += @{ name = $avName; status = if ($s.Status -eq 'Running') { "Aktiv" } else { "Gestoppt" } }
        }
    }
}

$defSvc = Get-Service -Name "WinDefend" -ErrorAction SilentlyContinue
if ($defSvc) {
    $active = ($defSvc.Status -eq 'Running')
    if (-not ($av | Where-Object { $_.name -like "*Defender*" -or $_.name -like "*Windows Defender*" })) {
        $av += @{ name = "Windows Defender"; status = if ($active) { "Aktiv" } else { "Inaktiv" } }
    }
}

if ($av.Count -eq 0) { $av += @{ name = "Kein AV erkannt"; status = "---" } }

# 2. Firewall
$fw = "Inaktiv"
# Queried as CIM class: Get-NetFirewallProfile imports the NetSecurity module
# first, ~0.9 s against ~0.2 s for the same data. Without the module Enabled
# is the raw GpoBoolean number (1 = True); once the module is loaded in the
# session it is the enum, which renders as "True". Both mean on.
$profiles = Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetFirewallProfile -ErrorAction SilentlyContinue
if ($profiles) {
    $allOn = $true
    foreach ($p in $profiles) {
        if (@('1', 'True') -notcontains "$($p.Enabled)") { $allOn = $false }
    }
    if ($allOn) { $fw = "Aktiv" }
}
else {
    $netsh = netsh advfirewall show allprofiles state 2>$null | Out-String
    if ($netsh -match "ON" -or $netsh -match "EIN") { $fw = "Aktiv" }
}

# 3. BitLocker
$bl = "Unbekannt"
if (-not $isAdmin) {
    $bl = "Admin-Rechte erforderlich"
}
else {
    $blVol = Get-BitLockerVolume -MountPoint $env:SystemDrive -ErrorAction SilentlyContinue
    if ($blVol) {
        $protected = ($blVol.ProtectionStatus -eq 'On' -or $blVol.ProtectionStatus -eq 1)
        $encrypted = ($blVol.VolumeStatus -eq 'FullyEncrypted' -or $blVol.EncryptionPercentage -eq 100)
        if ($protected -and $encrypted) { $bl = "Geschützt" }
        elseif ($encrypted) { $bl = "Verschlüsselt (Schutz aus)" }
        else { $bl = "Nicht geschützt" }
    }
    else {
        $wmiBl = Get-CimInstance -Namespace "root\CIMV2\Security\MicrosoftVolumeEncryption" -ClassName Win32_EncryptableVolume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter -eq $env:SystemDrive }
        if ($wmiBl) {
            if ($wmiBl.ProtectionStatus -eq 1) { $bl = "Geschützt" } else { $bl = "Nicht geschützt" }
        }
    }
}

# 4. TPM
$tpmPresent = $false
$tpmReady = $false
$tpmVersion = ""

if ($isAdmin) {
    $tpm = Get-Tpm -ErrorAction SilentlyContinue
    if ($tpm) {
        $tpmPresent = $tpm.TpmPresent
        $tpmReady = $tpm.TpmReady
        $tpmVersion = $tpm.SpecVersion
    }
}

if (-not $tpmPresent) {
    if (Test-Path 'HKLM:\HARDWARE\DEVICEMAP\TPM') {
        $tpmPresent = $true
        $tpmReady = $true
    }
}

if ($isAdmin -and (-not $tpmVersion -or -not $tpmPresent)) {
    $tt = tpmtool.exe getdeviceinformation 2>$null | Out-String
    if ($tt) {
        if (-not $tpmPresent -and ($tt -match "(?:TPM vorhanden|TPM Present):\s*(?:Wahr|True)")) {
            $tpmPresent = $true
        }
        if (-not $tpmReady -and ($tt -match "(?:Zum Speichern bereit|TPM Ready):\s*(?:Wahr|True)")) {
            $tpmReady = $true
        }
        if (-not $tpmVersion -and ($tt -match "(?:TPM-Version|TPM Version):\s*([0-9\.]+)")) {
            $tpmVersion = $Matches[1].Trim()
        }
    }
}

$specReg = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\TPM\WMI' -ErrorAction SilentlyContinue
if ($specReg -and $specReg.SpecVersion) { $tpmVersion = $specReg.SpecVersion }
if (-not $tpmVersion -and $tpmPresent) {
    $sw = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Tpm' -ErrorAction SilentlyContinue
    if ($sw.LastStatus -or $sw.ManufacturerId) { $tpmVersion = "2.0" }
}

$tpmStatus = "Deaktiviert/Kein TPM"
if (-not $isAdmin -and -not $tpmPresent) {
    $tpmStatus = "⚠ Admin benötigt"
}
elseif ($tpmPresent) {
    $tpmStatus = if ($tpmReady) { "Bereit" } else { "Gefunden (Inaktiv)" }
    if ($tpmVersion) {
        $v = $tpmVersion
        if ($v -match '^([0-9\.]+)') { $v = $Matches[1] }
        $tpmStatus += " (v$v)"
    }
}

# 5. Windows Update
$wuLast = "Unbekannt"
$wuReboot = $false
$wuKey = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\Results\Detect" -ErrorAction SilentlyContinue
if ($wuKey -and $wuKey.LastSuccessTime) { $wuLast = $wuKey.LastSuccessTime }
if (Test-Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired") { $wuReboot = $true }

# 6. Secure Boot
$sb = $false
$sbKey = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State" -ErrorAction SilentlyContinue
if ($sbKey -and $sbKey.UEFISecureBootEnabled -eq 1) { $sb = $true }

# 7. BlackLotus
$blCapable = 0
$blStatus = 0
$servicing = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\Servicing' -ErrorAction SilentlyContinue
if ($servicing) {
    if ($null -ne $servicing.WindowsUEFICA2023Capable) { $blCapable = $servicing.WindowsUEFICA2023Capable }
    if ($null -ne $servicing.UEFICA2023Status) { $blStatus = $servicing.UEFICA2023Status }
}
$blText = "Ungepatcht"
if ($blCapable -eq 2) { $blText = "Gepatcht (CA 2023)" }
elseif ($blCapable -eq 1) { $blText = "Teilweise (In DB)" }
else {
    # Windows' Secure Boot servicing task fills WindowsUEFICA2023Capable only after it
    # has run (e.g. not yet right after Secure Boot was switched on). The firmware DB
    # tells the same directly: the 2023 CA in DB is "In DB" (Capable = 1). Reading
    # the DB needs admin rights; without them the registry result stands.
    try {
        $dbText = [System.Text.Encoding]::ASCII.GetString((Get-SecureBootUEFI -Name db -ErrorAction Stop).Bytes)
        if ($dbText -match 'Windows UEFI CA 2023') { $blText = "Teilweise (In DB)" }
    } catch {}
}

# 8. Entra Join Status
$entraJoined = "Workgroup"
$dsreg = dsregcmd /status 2>$null | Out-String
if ($dsreg -match "AzureAdJoined : YES") { $entraJoined = "Entra ID Joined" }
elseif ($dsreg -match "DomainJoined : YES") { $entraJoined = "Domain Joined" }

# 9. Manufacturer and Model
$compSys = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue
$manufacturer = if ($compSys) { $compSys.Manufacturer } else { "Unbekannt" }
$model = if ($compSys) { $compSys.Model } else { "Unbekannt" }

@{
    antivirus    = $av
    firewall     = $fw
    bitlocker    = $bl
    tpm          = @{ present = $tpmPresent; ready = $tpmReady; version = "$tpmVersion"; status = "$tpmStatus" }
    updates      = @{ last = "$wuLast"; reboot = $wuReboot }
    secureboot   = $sb
    blacklotus   = $blText
    blacklotus_status = $blStatus
    entra        = $entraJoined
    manufacturer = $manufacturer
    model        = $model
} | ConvertTo-Json
