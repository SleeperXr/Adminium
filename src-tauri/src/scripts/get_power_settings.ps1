$ErrorActionPreference = 'SilentlyContinue'

$subgroup = "4f971e89-eebd-4455-a8de-9e59040e7347"

# Action on mains power. Asks powercfg instead of the registry, which only
# holds values that differ from the plan's defaults. The two "0x..." values are
# the current AC and DC index; the labels before them are localized.
function Get-ButtonAction($setting) {
    $out = powercfg /query SCHEME_CURRENT $subgroup $setting | Out-String
    $found = [regex]::Matches($out, '0x([0-9a-fA-F]{8})')
    if ($found.Count -lt 2) { return "Nicht verfügbar" }
    $val = [Convert]::ToInt32($found[$found.Count - 2].Groups[1].Value, 16)
    switch ($val) {
        0 { "Nichts tun" }
        1 { "Energie sparen" }
        2 { "Ruhezustand" }
        3 { "Herunterfahren" }
        default { "Wert $val" }
    }
}

$btnVal = Get-ButtonAction "7648efa3-dd9c-4e3e-b566-50f929386280"
$lidVal = Get-ButtonAction "5ca83367-6e45-459f-a27b-476b1d01c936"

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
    plans = @($plans)
} | ConvertTo-Json
