//! # Network Adapter Snapshot
//!
//! One CIM query set covering every adapter, its IPv4 addresses, DHCP state,
//! gateway and DNS servers, cached for a few seconds.
//!
//! The adapter list and the live status panel used to run a separate
//! PowerShell process each. Measured on a developer machine, spawning
//! powershell.exe alone costs ~805 ms, and the `Get-NetAdapter` /
//! `Get-NetIPAddress` cmdlets add roughly two more seconds per process because
//! the NetAdapter and NetTCPIP modules are imported from scratch every time:
//! ~3.4 s to list adapters plus ~3.2 s for the live status, so ~6.6 s before a
//! technician saw anything.
//!
//! Querying the same CIM classes directly under root/StandardCimv2 skips that
//! module import entirely: all five queries together measured ~1.5 s, less
//! than a single `Get-NetAdapter` call. Serving both features from one cached
//! snapshot therefore replaces ~6.6 s with ~1.5 s, and switching adapters in
//! the dropdown is answered from memory.

use super::scanner::run_powershell_internal;
use crate::system_info::cache::TimedCache;
use serde::{Deserialize, Serialize};
use std::time::Duration;

static NETWORK_SNAPSHOT_CACHE: TimedCache<Vec<AdapterSnapshot>> =
    TimedCache::new(Duration::from_secs(8));

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SnapshotAddress {
    pub ip: String,
    pub prefix: u8,
    pub netmask: String,
    pub skip_as_source: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct AdapterSnapshot {
    pub name: String,
    pub description: String,
    pub index: u32,
    pub status: String,
    pub dhcp_enabled: bool,
    pub ip: String,
    pub netmask: String,
    pub addresses: Vec<SnapshotAddress>,
    pub gateway: String,
    pub dns_servers: Vec<String>,
    pub mac: String,
    pub speed: String,
}

/// Formats a raw link speed in bits per second the way Windows presents it.
pub fn format_link_speed(bits_per_second: u64) -> String {
    const KBIT: u64 = 1_000;
    const MBIT: u64 = 1_000_000;
    const GBIT: u64 = 1_000_000_000;

    if bits_per_second == 0 {
        return "Unbekannt".to_string();
    }
    if bits_per_second >= GBIT {
        let value = bits_per_second as f64 / GBIT as f64;
        return format!("{} Gbps", trim_decimal(value));
    }
    if bits_per_second >= MBIT {
        let value = bits_per_second as f64 / MBIT as f64;
        return format!("{} Mbps", trim_decimal(value));
    }
    format!(
        "{} Kbps",
        trim_decimal(bits_per_second as f64 / KBIT as f64)
    )
}

fn trim_decimal(value: f64) -> String {
    if (value - value.round()).abs() < 0.05 {
        format!("{}", value.round() as u64)
    } else {
        format!("{:.1}", value)
    }
}

/// Turns the unseparated CIM `PermanentAddress` into Windows' MAC notation.
pub fn format_mac(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect::<String>()
        .to_uppercase();
    if cleaned.len() != 12 {
        return raw.to_string();
    }
    cleaned
        .as_bytes()
        .chunks(2)
        .map(|pair| String::from_utf8_lossy(pair).to_string())
        .collect::<Vec<_>>()
        .join("-")
}

/// Also embedded in the IP profile scripts, which report the state before and
/// after a change with it (see [`super::profiles`]).
pub(super) const SNAPSHOT_SCRIPT: &str = r#"
$n = "root/StandardCimv2"
$ad  = Get-CimInstance -Namespace $n -ClassName MSFT_NetAdapter -ErrorAction SilentlyContinue
$ips = Get-CimInstance -Namespace $n -ClassName MSFT_NetIPAddress -Filter "AddressFamily=2" -ErrorAction SilentlyContinue
$ifs = Get-CimInstance -Namespace $n -ClassName MSFT_NetIPInterface -Filter "AddressFamily=2" -ErrorAction SilentlyContinue
$rts = Get-CimInstance -Namespace $n -ClassName MSFT_NetRoute -Filter "DestinationPrefix='0.0.0.0/0'" -ErrorAction SilentlyContinue
$dns = Get-CimInstance -Namespace $n -ClassName MSFT_DNSClientServerAddress -Filter "AddressFamily=2" -ErrorAction SilentlyContinue

# CIM reports InterfaceIndex as UInt32 and PowerShell hashtables compare keys
# by exact type, so every key is normalised to [int] on both the store and the
# lookup side. Mixing the two silently yields no match and leaves every
# joined field (addresses, gateway, DNS) empty.
$ipByIdx = @{}
foreach ($i in $ips) {
    $k = [int]$i.InterfaceIndex
    if (-not $ipByIdx.ContainsKey($k)) { $ipByIdx[$k] = @() }
    $ipByIdx[$k] += @{ ip = "$($i.IPAddress)"; prefix = [int]$i.PrefixLength; skip = [bool]$i.SkipAsSource }
}
$ifByIdx = @{}; foreach ($i in $ifs) { $ifByIdx[[int]$i.InterfaceIndex] = $i }
$rtByIdx = @{}; foreach ($r in $rts) { $k = [int]$r.InterfaceIndex; if (-not $rtByIdx.ContainsKey($k)) { $rtByIdx[$k] = "$($r.NextHop)" } }
$dnByIdx = @{}; foreach ($d in $dns) { $dnByIdx[[int]$d.InterfaceIndex] = @($d.ServerAddresses | ForEach-Object { "$_" }) }

$list = foreach ($a in $ad) {
    $idx = [int]$a.InterfaceIndex
    @{
        name        = "$($a.Name)"
        description = "$($a.InterfaceDescription)"
        index       = $idx
        up          = ($a.InterfaceOperationalStatus -eq 1)
        mac         = "$($a.PermanentAddress)"
        speed_bps   = [uint64]$a.ReceiveLinkSpeed
        dhcp        = ($ifByIdx.ContainsKey($idx) -and $ifByIdx[$idx].Dhcp -eq 1)
        addresses   = @($ipByIdx[$idx] | Where-Object { $_ -ne $null })
        gateway     = "$($rtByIdx[$idx])"
        dns         = @($dnByIdx[$idx] | Where-Object { $_ })
    }
}

@{ adapters = @($list) } | ConvertTo-Json -Depth 6 -Compress
"#;

fn parse_addresses(raw: Option<&serde_json::Value>) -> Vec<SnapshotAddress> {
    let entries = match raw {
        Some(serde_json::Value::Array(items)) => items.clone(),
        Some(obj @ serde_json::Value::Object(_)) => vec![obj.clone()],
        _ => Vec::new(),
    };

    let mut addresses: Vec<SnapshotAddress> = entries
        .iter()
        .filter_map(|entry| {
            let ip = entry.get("ip")?.as_str()?.trim().to_string();
            if ip.is_empty() {
                return None;
            }
            let prefix = entry.get("prefix").and_then(|p| p.as_u64()).unwrap_or(24) as u8;
            Some(SnapshotAddress {
                netmask: super::profiles::prefix_to_mask(prefix),
                ip,
                prefix,
                skip_as_source: entry.get("skip").and_then(|s| s.as_bool()).unwrap_or(false),
            })
        })
        .collect();

    addresses.sort_by_key(|a| a.skip_as_source);
    addresses
}

/// Maps one raw PowerShell entry onto an [`AdapterSnapshot`].
pub fn parse_adapter_entry(entry: &serde_json::Value) -> Option<AdapterSnapshot> {
    let name = entry.get("name")?.as_str()?.to_string();
    if name.is_empty() {
        return None;
    }

    let addresses = parse_addresses(entry.get("addresses"));
    let (ip, netmask) = addresses
        .first()
        .map(|a| (a.ip.clone(), a.netmask.clone()))
        .unwrap_or_else(|| ("N/A".to_string(), "N/A".to_string()));

    let dns_servers: Vec<String> = entry
        .get("dns")
        .and_then(|d| d.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default();

    let gateway = entry
        .get("gateway")
        .and_then(|g| g.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("N/A")
        .to_string();

    Some(AdapterSnapshot {
        description: entry
            .get("description")
            .and_then(|d| d.as_str())
            .unwrap_or("")
            .to_string(),
        index: entry.get("index").and_then(|i| i.as_u64()).unwrap_or(0) as u32,
        status: if entry.get("up").and_then(|u| u.as_bool()).unwrap_or(false) {
            "Aktiv".to_string()
        } else {
            "Inaktiv".to_string()
        },
        dhcp_enabled: entry.get("dhcp").and_then(|d| d.as_bool()).unwrap_or(false),
        ip,
        netmask,
        addresses,
        gateway,
        dns_servers,
        mac: format_mac(entry.get("mac").and_then(|m| m.as_str()).unwrap_or("")),
        speed: format_link_speed(entry.get("speed_bps").and_then(|s| s.as_u64()).unwrap_or(0)),
        name,
    })
}

/// Parses the script's payload. Accepts the object wrapper and a bare array,
/// since ConvertTo-Json collapses a one-element collection.
pub fn parse_snapshot_payload(raw: &str) -> Vec<AdapterSnapshot> {
    let value: serde_json::Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };

    let entries = match value.get("adapters") {
        Some(serde_json::Value::Array(items)) => items.clone(),
        Some(obj @ serde_json::Value::Object(_)) => vec![obj.clone()],
        _ => match value {
            serde_json::Value::Array(items) => items,
            _ => Vec::new(),
        },
    };

    entries.iter().filter_map(parse_adapter_entry).collect()
}

/// Drops the cached snapshot so the next read reflects a change just applied.
pub fn invalidate_snapshot() {
    NETWORK_SNAPSHOT_CACHE.clear();
}

/// Replaces the cached snapshot with one read after a change.
pub fn store_snapshot(adapters: Vec<AdapterSnapshot>) {
    NETWORK_SNAPSHOT_CACHE.set(adapters);
}

pub async fn load_snapshot(force_refresh: bool) -> Result<Vec<AdapterSnapshot>, String> {
    NETWORK_SNAPSHOT_CACHE
        .get_or_refresh(force_refresh, || async {
            let raw = run_powershell_internal(SNAPSHOT_SCRIPT).await?;
            let adapters = parse_snapshot_payload(&raw);
            if adapters.is_empty() {
                return Err("Es konnten keine Netzwerkadapter ermittelt werden.".to_string());
            }
            Ok(adapters)
        })
        .await
}

/// Resolves one adapter by name, alias or description.
pub fn find_adapter<'a>(
    adapters: &'a [AdapterSnapshot],
    interface: &str,
) -> Option<&'a AdapterSnapshot> {
    let needle = interface.trim();
    adapters
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case(needle))
        .or_else(|| {
            adapters
                .iter()
                .find(|a| a.description.eq_ignore_ascii_case(needle))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_snapshot_script_casts_every_hashtable_key() {
        // CIM reports InterfaceIndex as UInt32 while PowerShell hashtables
        // compare keys by exact type. Storing a UInt32 key and reading it back
        // through an [int] cast silently misses, which leaves addresses,
        // gateway and DNS empty while MAC and speed still look correct - a
        // failure no compiler or type checker can see.
        for (offset, _) in SNAPSHOT_SCRIPT.match_indices("ByIdx[") {
            let tail = &SNAPSHOT_SCRIPT[offset + "ByIdx[".len()..];
            let normalised =
                tail.starts_with("[int]") || tail.starts_with("$k]") || tail.starts_with("$idx]");
            assert!(
                normalised,
                "hashtable key is not normalised to [int]: ...{}",
                &tail[..tail.len().min(48)]
            );
        }
    }

    #[test]
    fn test_snapshot_script_reads_dhcp_enabled_as_one() {
        // MSFT_NetIPInterface.Dhcp is 0 = Disabled, 1 = Enabled (raw CIM, not
        // the cmdlet's enum text). Comparing against 2 marked every adapter
        // "Statisch", even right after a DHCP lease had been received.
        assert!(SNAPSHOT_SCRIPT.contains(".Dhcp -eq 1)"));
    }

    #[test]
    fn test_format_link_speed() {
        assert_eq!(format_link_speed(1_000_000_000), "1 Gbps");
        assert_eq!(format_link_speed(10_000_000_000), "10 Gbps");
        assert_eq!(format_link_speed(100_000_000), "100 Mbps");
        assert_eq!(format_link_speed(2_500_000_000), "2.5 Gbps");
        assert_eq!(format_link_speed(0), "Unbekannt");
    }

    #[test]
    fn test_format_mac() {
        assert_eq!(format_mac("00155D1DDF17"), "00-15-5D-1D-DF-17");
        assert_eq!(format_mac("a4bb6d112233"), "A4-BB-6D-11-22-33");
        // Anything that is not a 48-bit address is passed through untouched.
        assert_eq!(format_mac(""), "");
        assert_eq!(format_mac("kein-mac"), "kein-mac");
    }

    #[test]
    fn test_parse_snapshot_payload_full_entry() {
        let raw = r#"{"adapters":[{"name":"Ethernet","description":"Intel I219-LM","index":12,
            "up":true,"mac":"A4BB6D112233","speed_bps":1000000000,"dhcp":false,
            "addresses":[{"ip":"192.168.1.50","prefix":24,"skip":false},
                         {"ip":"10.0.0.9","prefix":16,"skip":false}],
            "gateway":"192.168.1.1","dns":["192.168.1.1","1.1.1.1"]}]}"#;

        let adapters = parse_snapshot_payload(raw);
        assert_eq!(adapters.len(), 1);
        let a = &adapters[0];
        assert_eq!(a.name, "Ethernet");
        assert_eq!(a.status, "Aktiv");
        assert_eq!(a.speed, "1 Gbps");
        assert_eq!(a.mac, "A4-BB-6D-11-22-33");
        assert_eq!(a.ip, "192.168.1.50");
        assert_eq!(a.netmask, "255.255.255.0");
        assert_eq!(a.addresses.len(), 2);
        assert_eq!(a.addresses[1].netmask, "255.255.0.0");
        assert_eq!(a.dns_servers, vec!["192.168.1.1", "1.1.1.1"]);
    }

    #[test]
    fn test_parse_snapshot_payload_adapter_without_addresses() {
        // An adapter with no IPv4 binding must still be listed, so it can be
        // selected and configured.
        let raw = r#"{"adapters":[{"name":"WLAN","description":"Wi-Fi 6","index":7,"up":false,
            "mac":"","speed_bps":0,"dhcp":true,"addresses":[],"gateway":"","dns":[]}]}"#;

        let adapters = parse_snapshot_payload(raw);
        assert_eq!(adapters.len(), 1);
        assert_eq!(adapters[0].status, "Inaktiv");
        assert_eq!(adapters[0].ip, "N/A");
        assert_eq!(adapters[0].gateway, "N/A");
        assert_eq!(adapters[0].speed, "Unbekannt");
        assert!(adapters[0].addresses.is_empty());
    }

    #[test]
    fn test_parse_snapshot_payload_single_adapter_object() {
        let raw = r#"{"adapters":{"name":"Ethernet","description":"","index":3,"up":true,
            "mac":"","speed_bps":0,"dhcp":true,"addresses":{"ip":"172.16.0.9","prefix":23},
            "gateway":"172.16.0.1","dns":[]}}"#;

        let adapters = parse_snapshot_payload(raw);
        assert_eq!(adapters.len(), 1);
        assert_eq!(adapters[0].addresses.len(), 1);
        assert_eq!(adapters[0].netmask, "255.255.254.0");
    }

    #[test]
    fn test_parse_snapshot_payload_rejects_garbage() {
        assert!(parse_snapshot_payload("nicht json").is_empty());
        assert!(parse_snapshot_payload("{}").is_empty());
    }

    #[test]
    fn test_find_adapter_matches_name_or_description() {
        let adapters = parse_snapshot_payload(
            r#"{"adapters":[{"name":"Ethernet","description":"Intel I219-LM","index":1,
                "up":true,"mac":"","speed_bps":0,"dhcp":false,"addresses":[],"gateway":"","dns":[]}]}"#,
        );
        assert!(find_adapter(&adapters, "Ethernet").is_some());
        assert!(find_adapter(&adapters, "ethernet").is_some());
        assert!(find_adapter(&adapters, "Intel I219-LM").is_some());
        assert!(find_adapter(&adapters, "WLAN").is_none());
    }
}
