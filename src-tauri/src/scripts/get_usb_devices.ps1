$ErrorActionPreference = 'SilentlyContinue'

$classes = @('USB', 'HIDClass', 'Net', 'Image', 'Ports', 'Monitor')
$devices = Get-PnpDevice -Status OK -ErrorAction SilentlyContinue |
    Where-Object {
        $_.Class -in $classes -and
        $_.Service -ne 'ksthunk' -and
        $_.FriendlyName -notmatch 'ROOT' -and
        $_.FriendlyName -notmatch 'Virtual'
    } | Select-Object FriendlyName, Class, Manufacturer, Service

$res = @()
foreach ($d in $devices) {
    $name = $d.FriendlyName
    if (-not $name) { continue }
    
    # Category heuristic
    $cat = "Peripherie"
    if ($name -match "Mass Storage|Flash|USB Drive") {
        $cat = "💾 Festplatte/Speicher"
    } elseif ($name -match "Hub") {
        $cat = "🔌 Docking Station"
    } elseif ($name -match "Thunderbolt") {
        $cat = "⚡ Thunderbolt"
    } elseif ($name -match "Keyboard|Tastatur") {
        $cat = "⌨️ Eingabe"
    } elseif ($name -match "Mouse|Maus") {
        $cat = "🖱️ Eingabe"
    } elseif ($name -match "Camera|Webcam") {
        $cat = "📷 Kamera"
    } elseif ($name -match "Audio|Sound") {
        $cat = "🔊 Audio"
    }
    
    # Speed heuristic
    $speed = "USB 2.0?"
    if ($name -match "3\.0") {
        $speed = "USB 3.0 (5 Gbit/s)"
    } elseif ($name -match "3\.1") {
        $speed = "USB 3.1 (10 Gbit/s)"
    } elseif ($name -match "3\.2") {
        $speed = "USB 3.2 (20 Gbit/s)"
    } elseif ($name -match "C" -and $name -match "USB") {
        $speed = "USB-C"
    }
    
    $res += @{
        name = $name
        category = $cat
        type = if ($d.Class) { $d.Class } else { "" }
        manufacturer = if ($d.Manufacturer) { $d.Manufacturer } else { "N/A" }
        speed = $speed
    }
}

$res | ConvertTo-Json
