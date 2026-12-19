$ErrorActionPreference = 'SilentlyContinue'

$active = (Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes).ActivePowerScheme
$subgroup = "4f971e89-eebd-4455-a8de-9e59040e7347"

# Power button GUIDs
$btnGuids = @("7648efa3-dd9c-4e3e-b566-50f929386280", "96996bc0-ad50-47ec-923b-6f41874dd9eb", "a7066653-8d6c-40a8-910e-a1f54b84c7e5")
$btnVal = "Nicht verfügbar"
foreach ($g in $btnGuids) {
    $path = "HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes\$active\$subgroup\$g"
    if (Test-Path $path) {
        $val = (Get-ItemProperty $path).ACSettingIndex
        if ($null -ne $val) {
            # Map index to action label
            # 0 = Nichts tun, 1 = Energie sparen, 2 = Ruhezustand, 3 = Herunterfahren
            if ($val -eq 0) { $btnVal = "Nichts tun" }
            elseif ($val -eq 1) { $btnVal = "Energie sparen" }
            elseif ($val -eq 2) { $btnVal = "Ruhezustand" }
            elseif ($val -eq 3) { $btnVal = "Herunterfahren" }
            else { $btnVal = "Wert $val" }
            break
        }
    }
}

# Lid GUIDs
$lidGuids = @("5ca83427-8d6c-40a8-910e-a1f54b84c7e5", "5ca799ad-ca96-4819-b9a9-f55156075e6e")
$lidVal = "Nicht verfügbar"
foreach ($g in $lidGuids) {
    $path = "HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes\$active\$subgroup\$g"
    if (Test-Path $path) {
        $val = (Get-ItemProperty $path).ACSettingIndex
        if ($null -ne $val) {
            if ($val -eq 0) { $lidVal = "Nichts tun" }
            elseif ($val -eq 1) { $lidVal = "Energie sparen" }
            elseif ($val -eq 2) { $lidVal = "Ruhezustand" }
            elseif ($val -eq 3) { $lidVal = "Herunterfahren" }
            else { $lidVal = "Wert $val" }
            break
        }
    }
}

# Fast start
$fastStart = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power").HiberbootEnabled

# Power plans
$plans = @()
$list = powercfg /list
foreach ($line in $list) {
    if ($line -match '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+\((.+?)\)') {
        $guid = $Matches[1]
        $name = $Matches[2]
        $isActive = $line -match '\*'
        $plans += @{ guid = $guid; name = $name; active = $isActive }
    }
}

@{
    button = $btnVal
    lid = $lidVal
    fastStart = ($fastStart -eq 1)
    plans = $plans
} | ConvertTo-Json
