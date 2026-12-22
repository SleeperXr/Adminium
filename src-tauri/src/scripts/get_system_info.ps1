$ErrorActionPreference = 'SilentlyContinue'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$hostname = $env:COMPUTERNAME
$username = $env:USERNAME

# OS Info
$os = Get-CimInstance Win32_OperatingSystem
$osName = $os.Caption
$osVersion = $os.Version
$osBuild = $os.BuildNumber

# BIOS serial
$bios = Get-CimInstance Win32_BIOS
$serial = $bios.SerialNumber

# Domain / Workgroup
$comp = Get-CimInstance Win32_ComputerSystem
$domain = $comp.Domain
$manufacturer = $comp.Manufacturer
$model = $comp.Model

# Boot mode
$bootMode = "Unbekannt"
$peFirmware = (Get-ItemProperty "HKLM:\System\CurrentControlSet\Control" -ErrorAction SilentlyContinue).PEFirmwareType
if ($peFirmware -eq 1) { $bootMode = "Legacy (BIOS)" }
elseif ($peFirmware -eq 2) { $bootMode = "UEFI" }
else {
    if (Test-Path "HKLM:\System\CurrentControlSet\Control\SecureBoot\State") { $bootMode = "UEFI" }
}

# Uptime
$bootTime = $os.LastBootUpTime
$uptimeStr = "N/A"
if ($bootTime) {
    $uptime = (Get-Date) - $bootTime
    if ($uptime.Days -gt 0) {
        $uptimeStr = "$($uptime.Days)d $($uptime.Hours)h $($uptime.Minutes)m"
    } else {
        $uptimeStr = "$($uptime.Hours)h $($uptime.Minutes)m"
    }
}

# CPU
# Only the properties used: the full Win32_Processor instance computes
# LoadPercentage and friends and costs ~1.1 s instead of ~0.05 s.
# One instance per socket, so the cores of all processors are added up.
$cpus = @(Get-CimInstance Win32_Processor -Property Name,NumberOfCores,NumberOfLogicalProcessors)
$cpuName = $cpus[0].Name
if ($cpus.Count -gt 1) { $cpuName = "$($cpus.Count) x $cpuName" }
$physicalCores = ($cpus | Measure-Object -Property NumberOfCores -Sum).Sum
$logicalCores = ($cpus | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum

# RAM
$totalRAM = $comp.TotalPhysicalMemory
$freeRAM = $os.FreePhysicalMemory * 1024 # KB to Bytes
$usedRAM = $totalRAM - $freeRAM
$ramPercent = [math]::Round(($usedRAM / $totalRAM) * 100, 1)

# GPU — every adapter, whatever the vendor (Intel, AMD, NVIDIA, …).
# nvidia-smi only refines NVIDIA rows with the readable driver version.
$smiRows = @{}
$nvidiaSmi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($nvidiaSmi) {
    $nvidiaOut = & nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader,nounits 2>$null
    foreach ($line in @($nvidiaOut)) {
        $parts = "$line".Split(",")
        if ($parts.Count -ge 3) {
            $smiRows[$parts[0].Trim()] = @{ driver = $parts[1].Trim(); memory = "$($parts[2].Trim()) MB" }
        }
    }
}

# Win32_VideoController.AdapterRAM is a uint32 and caps at 4 GB, so the size comes
# from the display driver's registry entry where available.
$vramByName = @{}
$displayClass = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
foreach ($key in @(Get-ChildItem $displayClass -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\d{4}$' })) {
    $p = Get-ItemProperty $key.PSPath -ErrorAction SilentlyContinue
    $size = $p.'HardwareInformation.qwMemorySize'
    if (-not $size) {
        $size = $p.'HardwareInformation.MemorySize'
        if ($size -is [byte[]] -and $size.Length -ge 4) { $size = [BitConverter]::ToUInt32($size, 0) }
    }
    if ($p.DriverDesc -and $size -and -not $vramByName.ContainsKey($p.DriverDesc)) {
        $vramByName[$p.DriverDesc] = [uint64]$size
    }
}

$controllers = @(Get-CimInstance Win32_VideoController)
# Virtual display drivers (Sunshine, Parsec, Virtual Desktop, …) sit under ROOT\ or SWD\;
# they are only listed when no real adapter exists.
$physical = @($controllers | Where-Object { $_.PNPDeviceID -match '^(PCI|ACPI|VMBUS)\\' })
if ($physical.Count -eq 0) { $physical = $controllers }

$gpus = @()
foreach ($g in $physical) {
    $memBytes = [uint64]0
    if ($vramByName.ContainsKey($g.Name)) { $memBytes = $vramByName[$g.Name] }
    elseif ($g.AdapterRAM) { $memBytes = [uint64]$g.AdapterRAM }
    $memMB = [math]::Round($memBytes / 1MB)
    $entry = @{ name = $g.Name; driver = $g.DriverVersion; memory = if ($memMB -gt 0) { "$memMB MB" } else { "N/A" }; source = "wmi" }
    if ($smiRows.ContainsKey($g.Name)) {
        $entry.driver = $smiRows[$g.Name].driver
        $entry.memory = $smiRows[$g.Name].memory
        $entry.source = "nvidia-smi"
    }
    $gpus += $entry
}
if ($gpus.Count -eq 0) {
    foreach ($name in $smiRows.Keys) {
        $gpus += @{ name = $name; driver = $smiRows[$name].driver; memory = $smiRows[$name].memory; source = "nvidia-smi" }
    }
}

# Disks
$disks = @()

# Health per physical disk number: $true = healthy, $false = warning or failing.
# Disks that report nothing stay out of the table and are shown as not checked.
$healthByDisk = @{}
foreach ($pd in @(Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_PhysicalDisk)) {
    if ("$($pd.DeviceId)" -match '^\d+$' -and @(0, 1, 2) -contains [int]$pd.HealthStatus) {
        $healthByDisk[[int]$pd.DeviceId] = ([int]$pd.HealthStatus -eq 0)
    }
}
if ($isAdmin) {
    $diskByPnp = @{}
    foreach ($dd in @(Get-CimInstance Win32_DiskDrive -Property Index,PNPDeviceID)) {
        if ($dd.PNPDeviceID) { $diskByPnp[$dd.PNPDeviceID] = [int]$dd.Index }
    }
    foreach ($p in @(Get-CimInstance -Namespace root/wmi -ClassName MSStorageDriver_FailurePredictStatus)) {
        # InstanceName is the PNP device id plus a counter such as "_0".
        $pnp = "$($p.InstanceName)" -replace '_\d+$', ''
        if (-not $diskByPnp.ContainsKey($pnp)) { continue }
        $number = $diskByPnp[$pnp]
        if ($p.PredictFailure) { $healthByDisk[$number] = $false }
        elseif (-not $healthByDisk.ContainsKey($number)) { $healthByDisk[$number] = $true }
    }
}

# The partition id is localised ("Disk #0, Partition #1"), only its number counts.
$disksByLetter = @{}
foreach ($link in @(Get-CimInstance Win32_LogicalDiskToPartition)) {
    $letter = $link.Dependent.DeviceID
    if ($letter -and "$($link.Antecedent.DeviceID)" -match '#(\d+)') {
        $disksByLetter[$letter] = @($disksByLetter[$letter] | Where-Object { $null -ne $_ }) + [int]$Matches[1]
    }
}

function Get-DriveHealth {
    param([string]$Letter)
    $states = @($disksByLetter[$Letter] | Where-Object { $null -ne $_ } | ForEach-Object { $healthByDisk[$_] })
    if ($states.Count -eq 0) { return $null }
    if ($states -contains $false) { return $false }
    if ($states -contains $null) { return $null }
    return $true
}

$logicalDisks = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3"
if ($logicalDisks) {
    foreach ($d in $logicalDisks) {
        $size = $d.Size
        $free = $d.FreeSpace
        $used = $size - $free
        $pct = if ($size -gt 0) { [math]::Round(($used / $size) * 100, 1) } else { 0 }
        
        $totalGB = if ($size -gt 0) { [math]::Round($size / 1GB, 1) } else { 0 }
        $freeGB = if ($free -gt 0) { [math]::Round($free / 1GB, 1) } else { 0 }
        $usedGB = if ($size -gt 0) { [math]::Round(($size - $free) / 1GB, 1) } else { 0 }
        
        $disks += @{
            drive = $d.DeviceID
            fstype = $d.FileSystem
            total = "$totalGB GB"
            free = "$freeGB GB"
            used = "$usedGB GB"
            percent = [double]$pct
            smart_ok = Get-DriveHealth $d.DeviceID
        }
    }
}

# Network Global & Adapters
$mainIP = "127.0.0.1"
$adapters = @()
$configuredIndices = @()

$netConfigs = Get-CimInstance Win32_NetworkAdapterConfiguration -Filter "IPEnabled=True" -ErrorAction SilentlyContinue
# One query for all adapters instead of one per configuration (~0.35 s each).
# InterfaceIndex is a UInt32 and hashtable keys compare by exact type, so both
# sides are cast to [int].
$netAdapters = @(Get-CimInstance Win32_NetworkAdapter -ErrorAction SilentlyContinue)
$adapterByIdx = @{}
foreach ($na in $netAdapters) { $adapterByIdx[[int]$na.InterfaceIndex] = $na }
if ($netConfigs) {
    foreach ($nc in $netConfigs) {
        $ips = @($nc.IPAddress)
        $ipv4 = $null
        $ipv4Mask = $null
        $ipv6 = $null
        # IPSubnet is index-aligned with IPAddress (IPv6 entries carry a prefix
        # like "64"), so the mask has to come from the same index as the address.
        for ($i = 0; $i -lt $ips.Count; $i++) {
            $ip = $ips[$i]
            if ($ip -like "*.*.*.*") {
                if (-not $ipv4) {
                    $ipv4 = $ip
                    $subnets = @($nc.IPSubnet); if ($i -lt $subnets.Count) { $ipv4Mask = $subnets[$i] }
                }
            }
            elseif ($ip -like "*:*" -and -not $ipv6) { $ipv6 = $ip }
        }
        if ($ipv4) {
            $configuredIndices += $nc.InterfaceIndex
            $adapter = $adapterByIdx[[int]$nc.InterfaceIndex]
            $speed = if ($adapter -and $adapter.Speed) { [math]::Round($adapter.Speed / 1e6) } else { 0 }
            
            $adapters += @{
                name = if ($adapter -and $adapter.NetConnectionID) { $adapter.NetConnectionID } else { $nc.Description }
                description = if ($nc.Description) { $nc.Description } elseif ($adapter -and $adapter.Description) { $adapter.Description } else { "" }
                ipv4 = $ipv4
                netmask = if ($ipv4Mask) { $ipv4Mask } else { "255.255.255.0" }
                ipv6 = if ($ipv6) { $ipv6 } else { "" }
                mac = if ($nc.MACAddress) { $nc.MACAddress } else { "—" }
                speed = [int]$speed
            }
        }
    }
}

# Also include active/connected physical or tunnel adapters that might not yet have IPEnabled=True
$allActiveAdapters = @($netAdapters | Where-Object { $_.NetEnabled -eq $true })
if ($allActiveAdapters) {
    foreach ($ad in $allActiveAdapters) {
        if ($configuredIndices -notcontains $ad.InterfaceIndex -and $ad.NetConnectionID -and $ad.Description -notmatch "WAN Miniport|Kernel Debug|Bluetooth|Direct Virtual") {
            $speed = if ($ad.Speed) { [math]::Round($ad.Speed / 1e6) } else { 0 }
            $adapters += @{
                name = $ad.NetConnectionID
                description = if ($ad.Description) { $ad.Description } else { "" }
                ipv4 = "Verbunden"
                netmask = "255.255.255.0"
                ipv6 = ""
                mac = if ($ad.MACAddress) { $ad.MACAddress } else { "—" }
                speed = [int]$speed
            }
        }
    }
}

# Primary adapter = the one Windows uses for the internet: it carries the IPv4
# default route with the lowest metric (route metric + interface metric).
# Self-assigned APIPA addresses (169.254.x.x) never count, so a Wi-Fi without
# DHCP lease or a tunnel cannot win over the wired LAN.
function Get-UsableIPv4($cfg) {
    foreach ($ip in @($cfg.IPAddress)) {
        if ($ip -like "*.*.*.*" -and $ip -notlike "169.254.*" -and $ip -ne "127.0.0.1") { return $ip }
    }
    return $null
}
function Get-IPv4Gateway($cfg) {
    return @($cfg.DefaultIPGateway) | Where-Object { $_ -like "*.*.*.*" -and $_ -ne "0.0.0.0" } | Select-Object -First 1
}

$usableConfigs = @($netConfigs | Where-Object { Get-UsableIPv4 $_ })
$primaryConfig = $null

$routeNs = "root/StandardCimv2"
$defaultRoutes = @(Get-CimInstance -Namespace $routeNs -ClassName MSFT_NetRoute -Filter "DestinationPrefix='0.0.0.0/0'" -ErrorAction SilentlyContinue)
if ($defaultRoutes.Count -gt 0) {
    $ifMetric = @{}
    foreach ($ipIf in @(Get-CimInstance -Namespace $routeNs -ClassName MSFT_NetIPInterface -Filter "AddressFamily=2" -ErrorAction SilentlyContinue)) {
        $ifMetric[[int]$ipIf.InterfaceIndex] = [int]$ipIf.InterfaceMetric
    }
    $ranked = $defaultRoutes |
        Where-Object { "$($_.NextHop)" -ne "0.0.0.0" } |
        Sort-Object { [int]$_.RouteMetric + [int]$ifMetric[[int]$_.InterfaceIndex] }
    foreach ($route in $ranked) {
        $match = $usableConfigs | Where-Object { [int]$_.InterfaceIndex -eq [int]$route.InterfaceIndex } | Select-Object -First 1
        if ($match) { $primaryConfig = $match; break }
    }
}
# Fallbacks: an adapter with an IPv4 gateway, then any physical adapter.
if (-not $primaryConfig) {
    $primaryConfig = $usableConfigs | Where-Object { Get-IPv4Gateway $_ } | Select-Object -First 1
}
if (-not $primaryConfig) {
    $primaryConfig = $usableConfigs | Where-Object { $_.Description -notmatch "vEthernet|WSL|Virtual|Loopback|Tailscale" } | Select-Object -First 1
}

# Default gateway & DNS of the primary adapter
$gw = "N/A"
$dns = "N/A"
$dnsSuffix = "N/A"
if ($primaryConfig) {
    $mainIP = Get-UsableIPv4 $primaryConfig
    $gw4 = Get-IPv4Gateway $primaryConfig
    if ($gw4) { $gw = $gw4 } elseif ($primaryConfig.DefaultIPGateway) { $gw = @($primaryConfig.DefaultIPGateway)[0] }
    $dnsList = @($primaryConfig.DNSServerSearchOrder | Where-Object { $_ })
    if ($dnsList.Count -eq 0) {
        $dnsList = @(Get-CimInstance -Namespace $routeNs -ClassName MSFT_DNSClientServerAddress -Filter "AddressFamily=2" -ErrorAction SilentlyContinue |
            Where-Object { [int]$_.InterfaceIndex -eq [int]$primaryConfig.InterfaceIndex } |
            ForEach-Object { $_.ServerAddresses } | Where-Object { $_ })
    }
    if ($dnsList.Count -gt 0) { $dns = $dnsList -join ", " }
    if ($primaryConfig.DNSDomain) { $dnsSuffix = $primaryConfig.DNSDomain }
}

# List the internet adapter first.
$adapters = @($adapters | Where-Object { $_.ipv4 -eq $mainIP }) + @($adapters | Where-Object { $_.ipv4 -ne $mainIP })

@{
    hostname = $hostname
    username = $username
    os_name = $osName
    os_version = "$osVersion"
    os_build = "$osBuild"
    bios_serial = $serial
    domain = $domain
    boot_mode = $bootMode
    uptime = $uptimeStr
    cpu_name = $cpuName
    physical_cores = [int]$physicalCores
    logical_cores = [int]$logicalCores
    ram_total = [string][math]::Round($totalRAM / 1GB, 1) + " GB"
    ram_available = [string][math]::Round($freeRAM / 1GB, 1) + " GB"
    ram_usage_pct = [double]$ramPercent
    gpus = $gpus
    disks = $disks
    adapters = $adapters
    main_ip = $mainIP
    gateway = $gw
    dns_server = $dns
    dns_suffix = $dnsSuffix
    manufacturer = $manufacturer
    model = $model
} | ConvertTo-Json
