//! # Network IP Profiles & Interface Configuration Management
//!
//! Every value that reaches a PowerShell script here is either a typed
//! address or prefix (see [`super::ip_input`]) or quoted with [`ps_quote`];
//! these scripts run elevated.

use super::ip_input::PrefixLength;
use super::profile_log::{run_logged_script, LogLevel, ProfileLog, ScriptRun, LOG_HELPERS};
use super::snapshot::AdapterSnapshot;
use super::types::{IpProfile, NetworkState};
use crate::error::AppError;
use crate::system_info::ps_quote;
use std::net::Ipv4Addr;
use std::sync::atomic::Ordering;
use std::time::Instant;
use tauri::{AppHandle, State};

pub async fn get_ip_profiles_path() -> Result<std::path::PathBuf, String> {
    let base_dir = crate::portable::get_app_base_dir();
    let path = base_dir.join("config");
    tokio::fs::create_dir_all(&path)
        .await
        .map_err(|e| e.to_string())?;
    Ok(path.join("ip_profiles.json"))
}

/// Converts an IPv4 prefix length into a dotted subnet mask.
///
/// Kept in Rust rather than as a PowerShell branch chain so every prefix is
/// covered and the conversion is unit-testable; the previous inline version
/// only knew /8, /16 and /24 and rendered anything else as the literal
/// string "/23".
pub fn prefix_to_mask(prefix: u8) -> String {
    if prefix > 32 {
        return "N/A".to_string();
    }
    let bits: u32 = if prefix == 0 {
        0
    } else {
        u32::MAX << (32 - prefix as u32)
    };
    format!(
        "{}.{}.{}.{}",
        (bits >> 24) & 0xFF,
        (bits >> 16) & 0xFF,
        (bits >> 8) & 0xFF,
        bits & 0xFF
    )
}

pub async fn get_adapter_live_status(
    interface: String,
    force_refresh: bool,
) -> Result<serde_json::Value, String> {
    let adapters = super::snapshot::load_snapshot(force_refresh).await?;

    // No silent substitution: the previous version fell back to any adapter
    // that happened to be Up, so selecting one adapter could display another
    // one's configuration and look like the panel was refusing to refresh.
    let adapter = super::snapshot::find_adapter(&adapters, &interface)
        .ok_or_else(|| format!("Netzwerkadapter '{}' wurde nicht gefunden.", interface))?;

    serde_json::to_value(adapter)
        .map_err(|e| format!("Live-Status konnte nicht gelesen werden: {}", e))
}

/// Returns every adapter with its full IPv4 configuration in one call.
///
/// Serves the adapter dropdown and the live status panel from the same cached
/// snapshot; see [`super::snapshot`] for why this replaced two separate
/// PowerShell round trips.
pub async fn get_network_snapshot(
    force_refresh: Option<bool>,
) -> Result<Vec<super::snapshot::AdapterSnapshot>, String> {
    super::snapshot::load_snapshot(force_refresh.unwrap_or(false)).await
}

pub async fn load_ip_profiles() -> Result<serde_json::Value, String> {
    let path = get_ip_profiles_path().await?;
    if path.exists() {
        let content = tokio::fs::read_to_string(&path)
            .await
            .map_err(|e| format!("Konnte Profile nicht lesen: {}", e))?;
        let val: serde_json::Value = serde_json::from_str(&content)
            .unwrap_or_else(|_| serde_json::json!({
                "favorites": ["192.168.0.0/24", "192.168.1.0/24", "192.168.178.0/24", "10.0.0.0/24"],
                "history": []
            }));
        Ok(val)
    } else {
        Ok(serde_json::json!({
            "favorites": ["192.168.0.0/24", "192.168.1.0/24", "192.168.178.0/24", "10.0.0.0/24"],
            "history": []
        }))
    }
}

pub async fn save_ip_profiles(data: serde_json::Value) -> Result<(), String> {
    let path = get_ip_profiles_path().await?;
    let content = serde_json::to_string_pretty(&data)
        .map_err(|e| format!("Fehler beim Serialisieren der Profile: {}", e))?;
    tokio::fs::write(&path, content)
        .await
        .map_err(|e| format!("Fehler beim Schreiben der Profile: {}", e))?;
    Ok(())
}

/// Selects the script for the profile's mode. Alias mode takes precedence
/// over DHCP, as it always has.
fn build_apply_script(iface: &str, profile: &IpProfile) -> Result<String, AppError> {
    if profile.alias_only {
        let (ip, prefix) = static_address(profile)?;
        Ok(format!(
            "Log info 'Füge Alias-IP {ip}/{prefix} hinzu...'\n\
             New-NetIPAddress -InterfaceAlias {iface} -IPAddress '{ip}' -PrefixLength {prefix} -SkipAsSource $false\n"
        ))
    } else if profile.dhcp {
        Ok(build_dhcp_script(iface))
    } else {
        let (ip, prefix) = static_address(profile)?;
        build_apply_static_script(iface, ip, prefix, profile)
    }
}

/// Makes every PowerShell error terminating, so the process exits non-zero.
///
/// `powershell -Command` only reports the status of the last statement: a
/// failed `New-NetIPAddress` followed by a successful DNS reset used to come
/// back as "Profil erfolgreich angewandt" while the adapter had no address.
/// Steps that may legitimately find nothing opt out with `-ErrorAction Ignore`.
const STOP_ON_ERROR: &str = "$ErrorActionPreference = 'Stop'\n";

/// Removes the interface's IPv4 addresses and routes from both stores.
///
/// IPv4 only: the unfiltered `Remove-NetIPAddress` / `Remove-NetRoute` calls
/// this replaces also wiped the adapter's IPv6 configuration. Both stores are
/// named explicitly because a static route lives in the persistent store and
/// survives anything that only touches the active one.
fn clear_ipv4_script(iface: &str) -> String {
    format!(
        "Remove-NetIPAddress -InterfaceAlias {iface} -AddressFamily IPv4 -PolicyStore ActiveStore -Confirm:$false -ErrorAction Ignore\n\
         Remove-NetIPAddress -InterfaceAlias {iface} -AddressFamily IPv4 -PolicyStore PersistentStore -Confirm:$false -ErrorAction Ignore\n\
         Remove-NetRoute -InterfaceAlias {iface} -AddressFamily IPv4 -PolicyStore ActiveStore -Confirm:$false -ErrorAction Ignore\n\
         Remove-NetRoute -InterfaceAlias {iface} -AddressFamily IPv4 -PolicyStore PersistentStore -Confirm:$false -ErrorAction Ignore\n"
    )
}

/// Switches an interface to DHCP and removes what a static setup left behind.
///
/// `Set-NetIPInterface -Dhcp Enabled` on its own keeps the static default
/// route: it is stored in the persistent store, which the DHCP client never
/// touches, so the adapter came up with its lease next to a stale gateway
/// (seen in the field as gateway 0.0.0.0 beside the DHCP address). Static
/// default routes and manual addresses are therefore removed first. A lease
/// route only ever lives in the active store, so when the interface already
/// runs DHCP its active routes are kept and only persistent leftovers go.
/// The closing check refuses to report success while a static gateway remains.
/// The script then waits for the lease, see [`dhcp_lease_wait_script`].
fn build_dhcp_script(iface: &str) -> String {
    format!(
        r#"{STOP_ON_ERROR}$wasDhcp = (Get-NetIPInterface -InterfaceAlias {iface} -AddressFamily IPv4).Dhcp -eq 'Enabled'
if ($wasDhcp) {{ Log info 'DHCP ist bereits aktiv, entferne statische Reste...' }} else {{ Log info 'Entferne statisches Standardgateway und manuelle IPv4-Adressen...' }}
foreach ($r in @(Get-NetRoute -InterfaceAlias {iface} -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -PolicyStore PersistentStore -ErrorAction Ignore)) {{
    Remove-NetRoute -InterfaceAlias {iface} -DestinationPrefix '0.0.0.0/0' -NextHop $r.NextHop -PolicyStore ActiveStore -Confirm:$false -ErrorAction Ignore
}}
Remove-NetRoute -InterfaceAlias {iface} -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -PolicyStore PersistentStore -Confirm:$false -ErrorAction Ignore
if (-not $wasDhcp) {{
    Remove-NetRoute -InterfaceAlias {iface} -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -PolicyStore ActiveStore -Confirm:$false -ErrorAction Ignore
}}
Remove-NetIPAddress -InterfaceAlias {iface} -AddressFamily IPv4 -PrefixOrigin Manual -PolicyStore ActiveStore -Confirm:$false -ErrorAction Ignore
Remove-NetIPAddress -InterfaceAlias {iface} -AddressFamily IPv4 -PrefixOrigin Manual -PolicyStore PersistentStore -Confirm:$false -ErrorAction Ignore
Log info 'Aktiviere DHCP...'
Set-NetIPInterface -InterfaceAlias {iface} -AddressFamily IPv4 -Dhcp Enabled
Log info 'Setze DNS-Server auf automatisch...'
Set-DnsClientServerAddress -InterfaceAlias {iface} -ResetServerAddresses
$left = @(Get-NetRoute -InterfaceAlias {iface} -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -PolicyStore PersistentStore -ErrorAction Ignore)
if ($left.Count -gt 0) {{ throw "Statisches Standardgateway $(($left | ForEach-Object NextHop) -join ', ') konnte nicht entfernt werden." }}
{wait}"#,
        wait = dhcp_lease_wait_script(iface)
    )
}

/// Seconds to wait for the link after switching to DHCP; a freshly plugged
/// cable needs a moment to negotiate.
const LINK_WAIT_SECS: u32 = 5;
/// Seconds to wait for a lease before reporting that none arrived.
const LEASE_WAIT_SECS: u32 = 25;
/// Seconds without a lease after which a renew is requested even without an
/// APIPA address yet.
const RENEW_AFTER_SECS: u32 = 4;

/// Waits for the DHCP lease and requests one again while there is none.
///
/// Reported from the field: after switching to DHCP right after plugging in
/// the cable, the adapter sat on an APIPA address (169.254.x.x) and only got
/// its lease "ewig" later. When the first discover goes unanswered (link still
/// negotiating, switch port still in spanning-tree learning) Windows assigns
/// APIPA and retries only every few minutes on its own. The wait therefore
/// starts `ipconfig /renew` whenever there is no lease, again each time the
/// previous attempt has ended, and the profile reports success once the lease
/// is actually bound instead of while the address is still missing.
///
/// A missing lease is a warning, not an error: DHCP is enabled either way and
/// Windows keeps trying in the background.
fn dhcp_lease_wait_script(iface: &str) -> String {
    format!(
        r#"$alias = {iface}
$waitStart = [DateTime]::UtcNow
$ipif = Get-NetIPInterface -InterfaceAlias $alias -AddressFamily IPv4
if ($ipif.ConnectionState -ne 'Connected') {{
    Log info 'Warte auf Netzwerk-Link...'
    while ($ipif.ConnectionState -ne 'Connected' -and ([DateTime]::UtcNow - $waitStart).TotalSeconds -lt {LINK_WAIT_SECS}) {{
        Start-Sleep -Milliseconds 300
        $ipif = Get-NetIPInterface -InterfaceAlias $alias -AddressFamily IPv4
    }}
}}
if ($ipif.ConnectionState -ne 'Connected') {{
    Log warn 'Kein Link (Kabel getrennt?). Windows bezieht die Adresse, sobald das Kabel steckt.'
}} else {{
    Log info 'Warte auf DHCP-Lease...'
    $leaseStart = [DateTime]::UtcNow
    $lease = $null; $renew = $null; $seenApipa = ''
    while ($true) {{
        $addrs = @(Get-NetIPAddress -InterfaceAlias $alias -AddressFamily IPv4 -ErrorAction Ignore)
        $lease = $addrs | Where-Object {{ $_.PrefixOrigin -eq 'Dhcp' -and $_.AddressState -eq 'Preferred' -and $_.IPAddress -notlike '169.254.*' }} | Select-Object -First 1
        $waited = ([DateTime]::UtcNow - $leaseStart).TotalSeconds
        if ($lease -or $waited -ge {LEASE_WAIT_SECS}) {{ break }}
        $apipa = $addrs | Where-Object {{ $_.IPAddress -like '169.254.*' }} | Select-Object -First 1
        if ($apipa -and $seenApipa -ne $apipa.IPAddress) {{
            $seenApipa = $apipa.IPAddress
            Log warn "Nur APIPA-Adresse $($apipa.IPAddress): der DHCP-Server hat noch nicht geantwortet."
        }}
        if (($apipa -or $waited -ge {RENEW_AFTER_SECS}) -and (-not $renew -or $renew.HasExited)) {{
            Log info 'Fordere DHCP-Lease an (ipconfig /renew)...'
            $renew = Start-Process -FilePath 'ipconfig.exe' -ArgumentList '/renew', ('"' + $alias + '"') -WindowStyle Hidden -PassThru
        }}
        Start-Sleep -Milliseconds 300
    }}
    if ($lease) {{
        Log ok "DHCP-Lease erhalten: $($lease.IPAddress)/$($lease.PrefixLength)"
    }} else {{
        Log warn 'Nach {LEASE_WAIT_SECS} s noch keine DHCP-Lease. DHCP-Server, VLAN und Switch-Port prüfen; Windows versucht es im Hintergrund weiter.'
    }}
}}
"#
    )
}

/// Rejects gateways Windows would accept but that cannot route anything.
///
/// `0.0.0.0` in particular becomes an on-link default route, which `ipconfig`
/// shows as "Standardgateway 0.0.0.0" and which outlives a later switch to DHCP.
fn validate_gateway(ip: Ipv4Addr, prefix: PrefixLength, gateway: Ipv4Addr) -> Result<(), AppError> {
    if gateway.is_unspecified() || gateway.is_broadcast() {
        return Err(AppError::InvalidInput(format!(
            "Ungültiges Gateway: {}. Für kein Gateway das Feld leer lassen.",
            gateway
        )));
    }
    if gateway == ip {
        return Err(AppError::InvalidInput(format!(
            "Das Gateway {} ist die eigene IP-Adresse.",
            gateway
        )));
    }
    // /0 has no subnet to leave, /31 and /32 have no on-link neighbours.
    let mask = prefix.mask_bits();
    let has_neighbours = mask != 0 && mask < 0xFFFF_FFFE;
    if has_neighbours && u32::from(ip) & mask != u32::from(gateway) & mask {
        return Err(AppError::InvalidInput(format!(
            "Das Gateway {} liegt nicht im Subnetz von {}/{}.",
            gateway, ip, prefix
        )));
    }
    Ok(())
}

/// Static and alias profiles need an address and a prefix; DHCP uses neither.
fn static_address(profile: &IpProfile) -> Result<(Ipv4Addr, PrefixLength), AppError> {
    let ip = profile
        .ip
        .ok_or_else(|| AppError::InvalidInput("Bitte eine IP-Adresse angeben.".to_string()))?;
    let prefix = profile
        .subnetmask
        .ok_or_else(|| AppError::InvalidInput("Bitte eine Subnetzmaske angeben.".to_string()))?;
    Ok((ip, prefix))
}

fn build_apply_static_script(
    iface: &str,
    ip: Ipv4Addr,
    prefix: PrefixLength,
    profile: &IpProfile,
) -> Result<String, AppError> {
    if let Some(gateway) = profile.gateway {
        validate_gateway(ip, prefix, gateway)?;
    }

    let mut script = format!(
        "{STOP_ON_ERROR}Log info 'Deaktiviere DHCP und entferne bisherige IPv4-Adressen und Routen...'\n\
         Set-NetIPInterface -InterfaceAlias {iface} -AddressFamily IPv4 -Dhcp Disabled -ErrorAction Ignore\n{}",
        clear_ipv4_script(iface)
    );

    let gateway_note = profile
        .gateway
        .map(|gw| format!(", Gateway {}", gw))
        .unwrap_or_default();
    script.push_str(&format!(
        "Log info 'Setze IP {ip}/{prefix}{gateway_note}...'\n"
    ));
    match profile.gateway {
        Some(gateway) => script.push_str(&format!(
            "New-NetIPAddress -InterfaceAlias {} -IPAddress '{}' -PrefixLength {} -DefaultGateway '{}'\n",
            iface, ip, prefix, gateway
        )),
        None => script.push_str(&format!(
            "New-NetIPAddress -InterfaceAlias {} -IPAddress '{}' -PrefixLength {}\n",
            iface, ip, prefix
        )),
    }

    for extra in &profile.extra_ips {
        let Some(extra_ip) = extra.ip else {
            continue;
        };
        let extra_prefix = extra.mask.ok_or_else(|| {
            AppError::InvalidInput(format!("Ungültige Maske für {}: (leer)", extra_ip))
        })?;
        script.push_str(&format!(
            "Log info 'Füge Alias-IP {extra_ip}/{extra_prefix} hinzu...'\n\
             New-NetIPAddress -InterfaceAlias {iface} -IPAddress '{extra_ip}' -PrefixLength {extra_prefix} -SkipAsSource $false -ErrorAction Ignore\n"
        ));
    }

    let dns_servers: Vec<String> = [profile.dns1, profile.dns2]
        .into_iter()
        .flatten()
        .map(|dns| format!("'{}'", dns))
        .collect();

    if dns_servers.is_empty() {
        script.push_str(&format!(
            "Log info 'Setze DNS-Server auf automatisch...'\n\
             Set-DnsClientServerAddress -InterfaceAlias {} -ResetServerAddresses\n",
            iface
        ));
    } else {
        script.push_str(&format!(
            "Log info 'Setze DNS-Server {}...'\n\
             Set-DnsClientServerAddress -InterfaceAlias {} -ServerAddresses {}\n",
            dns_servers.join(", ").replace('\'', ""),
            iface,
            dns_servers.join(",")
        ));
    }

    Ok(script)
}

/// Wraps a change script so it runs as one logged PowerShell process.
///
/// Applying a profile used to take three processes: the state backup, the
/// change and the live status refresh, each paying the ~0.8 s process start
/// and the backup also the NetAdapter module import. Backup and refreshed
/// status are now the CIM snapshot the live status panel reads anyway, taken
/// inside this one process before (`capture_pre`) and after the change. The
/// after state is emitted from `finally`, so a change that stopped half way
/// still shows what it left behind. Pipeline output (the objects the Net*
/// cmdlets return) is discarded; the log goes through [`LOG_HELPERS`].
fn wrap_logged_script(body: &str, capture_pre: bool) -> String {
    let pre = if capture_pre {
        "Log info 'Sichere Ursprungszustand...'\nEmit-State PRE\n"
    } else {
        ""
    };
    format!(
        "{STOP_ON_ERROR}{LOG_HELPERS}function Get-AdminToolSnapshot {{\n{snapshot}\n}}\n{pre}\
         Log info 'Lade Netzwerk-Module...'\nImport-Module NetTCPIP, DnsClient\n\
         try {{\n$null = & {{\n{body}\n}}\n}} finally {{\n\
         try {{ Emit-State POST }} catch {{ Log warn \"Neuer Adapterstatus konnte nicht gelesen werden: $($_.Exception.Message)\" }}\n}}\n",
        snapshot = super::snapshot::SNAPSHOT_SCRIPT,
    )
}

/// Converts the snapshot taken before a change into the backup
/// [`restore_ip_interface`] reads; the keys are those of the former backup script.
fn backup_from_snapshot(adapter: &AdapterSnapshot) -> serde_json::Value {
    let primary = adapter.addresses.first();
    let extra: Vec<_> = adapter
        .addresses
        .iter()
        .skip(1)
        .map(|a| serde_json::json!({ "IPAddress": a.ip, "PrefixLength": a.prefix }))
        .collect();
    // An on-link 0.0.0.0 next hop is no gateway; restoring it would recreate the broken route.
    let gateway = Some(adapter.gateway.as_str())
        .filter(|gw| *gw != "N/A" && *gw != "0.0.0.0")
        .unwrap_or("");
    serde_json::json!({
        "Dhcp": adapter.dhcp_enabled,
        "IPAddress": primary.map(|a| a.ip.as_str()).unwrap_or(""),
        "PrefixLength": primary.map(|a| a.prefix),
        "ExtraAddresses": extra,
        "Gateway": gateway,
        "DnsServers": adapter.dns_servers.join(","),
        "LinkSpeed": adapter.speed,
        "MacAddress": adapter.mac,
    })
}

fn backup_from_pre(pre: Option<&str>, interface: &str) -> Option<serde_json::Value> {
    let adapters = super::snapshot::parse_snapshot_payload(pre?);
    super::snapshot::find_adapter(&adapters, interface).map(backup_from_snapshot)
}

/// Serves the next live status read from the state the script just reported,
/// sparing the panel a PowerShell round trip of its own.
fn store_post_state(run: &ScriptRun) {
    let adapters = run
        .post
        .as_deref()
        .map(super::snapshot::parse_snapshot_payload)
        .unwrap_or_default();
    if adapters.is_empty() {
        super::snapshot::invalidate_snapshot();
    } else {
        super::snapshot::store_snapshot(adapters);
    }
}

fn elapsed_note(started: Instant) -> String {
    format!("{:.1} s", started.elapsed().as_secs_f32())
}

pub async fn apply_ip_profile(
    app: Option<AppHandle>,
    state: State<'_, NetworkState>,
    interface: String,
    profile: IpProfile,
) -> Result<String, AppError> {
    let started = Instant::now();
    let log = ProfileLog::new(app, &interface);
    let iface = ps_quote(&interface);
    // Built before anything runs so an incomplete profile fails without side effects.
    let script = build_apply_script(&iface, &profile).map_err(|e| {
        log.emit(LogLevel::Error, e.to_string());
        e
    })?;

    // The first change of a session keeps the original state; later ones do not overwrite it.
    let needs_backup = !state
        .original_interface_states
        .lock()
        .await
        .contains_key(&interface);
    let mode = if profile.alias_only {
        "Alias-IP"
    } else if profile.dhcp {
        "DHCP"
    } else {
        "statische IP"
    };
    log.emit(
        LogLevel::Info,
        format!("Wende {} auf '{}' an...", mode, interface),
    );

    let run = run_logged_script(&wrap_logged_script(&script, needs_backup), &log).await;

    if needs_backup {
        match backup_from_pre(run.pre.as_deref(), &interface) {
            Some(backup) => {
                state
                    .original_interface_states
                    .lock()
                    .await
                    .entry(interface.clone())
                    .or_insert(backup);
            }
            None if run.pre.is_some() => log.emit(
                LogLevel::Warn,
                "Ursprungszustand konnte nicht gesichert werden; Wiederherstellen ist für diesen Adapter nicht möglich.",
            ),
            None => {}
        }
    }
    store_post_state(&run);

    if let Err(e) = run.result {
        log.emit(
            LogLevel::Error,
            format!("Abgebrochen nach {}.", elapsed_note(started)),
        );
        return Err(AppError::command_failed(e));
    }
    state.session_profile_active.store(true, Ordering::Relaxed);
    log.emit(
        LogLevel::Ok,
        format!("Profil angewandt in {}.", elapsed_note(started)),
    );
    Ok("Profil erfolgreich angewandt.".to_string())
}

/// Builds the script that puts an interface back into its backed-up state.
fn build_restore_script(iface: &str, backup: &serde_json::Value) -> String {
    let dhcp = backup
        .get("Dhcp")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let ip = backup
        .get("IPAddress")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let prefix = backup
        .get("PrefixLength")
        .and_then(|v| v.as_i64())
        .map(|v| v.to_string())
        .unwrap_or_default();
    let gw = backup
        .get("Gateway")
        .and_then(|v| v.as_str())
        .filter(|gw| *gw != "0.0.0.0")
        .unwrap_or("");
    let dns = backup
        .get("DnsServers")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if dhcp {
        return build_dhcp_script(iface);
    }

    // DHCP has to be off first: New-NetIPAddress refuses a manual address
    // on a DHCP interface, so restoring after a DHCP profile used to fail.
    let mut script = format!(
        "{STOP_ON_ERROR}Log info 'Deaktiviere DHCP und entferne aktuelle IPv4-Adressen und Routen...'\n\
         Set-NetIPInterface -InterfaceAlias {iface} -AddressFamily IPv4 -Dhcp Disabled -ErrorAction Ignore\n{}",
        clear_ipv4_script(iface)
    );

    if !ip.is_empty() && !prefix.is_empty() {
        script.push_str(&format!(
            "Log info ('Setze gesicherte IP ' + {} + '/{prefix}...')\n",
            ps_quote(ip)
        ));
        if gw.is_empty() {
            script.push_str(&format!(
                "New-NetIPAddress -InterfaceAlias {} -IPAddress {} -PrefixLength {}\n",
                iface,
                ps_quote(ip),
                prefix
            ));
        } else {
            script.push_str(&format!(
                "New-NetIPAddress -InterfaceAlias {} -IPAddress {} -PrefixLength {} -DefaultGateway {}\n",
                iface,
                ps_quote(ip),
                prefix,
                ps_quote(gw)
            ));
        }
    }

    let extra = backup.get("ExtraAddresses").and_then(|v| v.as_array());
    for address in extra.into_iter().flatten() {
        let (Some(ip), Some(prefix)) = (
            address.get("IPAddress").and_then(|v| v.as_str()),
            address.get("PrefixLength").and_then(|v| v.as_u64()),
        ) else {
            continue;
        };
        script.push_str(&format!(
            "Log info ('Setze gesicherte zusätzliche IP ' + {ip} + '/{prefix}...')\n\
             New-NetIPAddress -InterfaceAlias {iface} -IPAddress {ip} -PrefixLength {prefix}\n",
            ip = ps_quote(ip)
        ));
    }

    if !dns.is_empty() {
        let dns_formatted: Vec<String> = dns.split(',').map(|d| ps_quote(d.trim())).collect();
        script.push_str(&format!(
            "Log info 'Setze gesicherte DNS-Server...'\n\
             Set-DnsClientServerAddress -InterfaceAlias {} -ServerAddresses {}\n",
            iface,
            dns_formatted.join(",")
        ));
    } else {
        script.push_str(&format!(
            "Log info 'Setze DNS-Server auf automatisch...'\n\
             Set-DnsClientServerAddress -InterfaceAlias {} -ResetServerAddresses\n",
            iface
        ));
    }
    script
}

pub async fn restore_ip_interface(
    app: Option<AppHandle>,
    state: State<'_, NetworkState>,
    interface: String,
) -> Result<String, AppError> {
    let started = Instant::now();
    let log = ProfileLog::new(app, &interface);
    let backup_data = {
        let guard = state.original_interface_states.lock().await;
        guard.get(&interface).cloned()
    };

    let Some(backup) = backup_data else {
        let err = AppError::NotFound(format!(
            "Kein gespeicherter Zustand für Interface '{}' gefunden.",
            interface
        ));
        log.emit(LogLevel::Error, err.to_string());
        return Err(err);
    };

    log.emit(
        LogLevel::Info,
        format!("Stelle Ursprungszustand von '{}' wieder her...", interface),
    );
    let script = build_restore_script(&ps_quote(&interface), &backup);
    let run = run_logged_script(&wrap_logged_script(&script, false), &log).await;
    store_post_state(&run);

    if let Err(e) = run.result {
        log.emit(
            LogLevel::Error,
            format!("Abgebrochen nach {}.", elapsed_note(started)),
        );
        return Err(AppError::command_failed(e));
    }

    let mut guard = state.original_interface_states.lock().await;
    guard.remove(&interface);

    if guard.is_empty() {
        state.session_profile_active.store(false, Ordering::Relaxed);
    }

    log.emit(
        LogLevel::Ok,
        format!("Wiederhergestellt in {}.", elapsed_note(started)),
    );
    Ok(format!(
        "Interface '{}' wurde erfolgreich in den Originalzustand zurückversetzt.",
        interface
    ))
}

pub async fn restore_all_ip_interfaces(
    app: Option<AppHandle>,
    state: State<'_, NetworkState>,
) -> Result<String, AppError> {
    let interfaces: Vec<String> = {
        let guard = state.original_interface_states.lock().await;
        guard.keys().cloned().collect()
    };

    if interfaces.is_empty() {
        return Ok("Keine geänderten Interfaces vorhanden.".to_string());
    }

    let mut restored = Vec::new();
    let mut failed = Vec::new();

    for iface in interfaces {
        match restore_ip_interface(app.clone(), state.clone(), iface.clone()).await {
            Ok(_) => restored.push(iface),
            Err(e) => failed.push(format!("{}: {}", iface, e)),
        }
    }

    if !failed.is_empty() {
        Err(AppError::Command(format!(
            "Teilweise fehlgeschlagen: {}",
            failed.join("; ")
        )))
    } else {
        Ok(format!(
            "Erfolgreich wiederhergestellt: {}",
            restored.join(", ")
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn static_profile() -> IpProfile {
        serde_json::from_value(serde_json::json!({
            "name": "Test",
            "dhcp": false,
            "alias_only": false,
            "ip": "10.0.0.50",
            "subnetmask": "255.255.255.0",
            "gateway": "10.0.0.1",
            "dns1": "1.1.1.1",
            "dns2": "",
            "extra_ips": [{ "ip": "10.0.0.51", "mask": "24" }]
        }))
        .unwrap()
    }

    #[test]
    fn test_prefix_to_mask_common_prefixes() {
        assert_eq!(prefix_to_mask(8), "255.0.0.0");
        assert_eq!(prefix_to_mask(16), "255.255.0.0");
        assert_eq!(prefix_to_mask(24), "255.255.255.0");
    }

    #[test]
    fn test_prefix_to_mask_uncommon_prefixes() {
        // These are exactly the cases the previous PowerShell branch chain
        // rendered as the literal string "/23".
        assert_eq!(prefix_to_mask(23), "255.255.254.0");
        assert_eq!(prefix_to_mask(25), "255.255.255.128");
        assert_eq!(prefix_to_mask(30), "255.255.255.252");
        assert_eq!(prefix_to_mask(32), "255.255.255.255");
        assert_eq!(prefix_to_mask(0), "0.0.0.0");
    }

    #[test]
    fn test_prefix_to_mask_rejects_out_of_range() {
        assert_eq!(prefix_to_mask(33), "N/A");
    }

    #[test]
    fn static_script_quotes_the_adapter_name_and_uses_typed_values() {
        let script = build_apply_script(&ps_quote("Markus' LAN"), &static_profile()).unwrap();

        assert!(script.contains(
            "New-NetIPAddress -InterfaceAlias 'Markus'' LAN' -IPAddress '10.0.0.50' -PrefixLength 24 -DefaultGateway '10.0.0.1'\n"
        ));
        assert!(script.contains("-IPAddress '10.0.0.51' -PrefixLength 24 -SkipAsSource $false"));
        assert!(script.contains("-ServerAddresses '1.1.1.1'\n"));
    }

    #[test]
    fn static_profile_without_address_fails_before_any_script_is_built() {
        let mut profile = static_profile();
        profile.ip = None;

        assert_eq!(
            build_apply_script("'Ethernet'", &profile),
            Err(AppError::InvalidInput(
                "Bitte eine IP-Adresse angeben.".to_string()
            ))
        );
    }

    #[test]
    fn dhcp_profile_needs_no_address() {
        let mut profile = static_profile();
        profile.dhcp = true;
        profile.ip = None;
        profile.subnetmask = None;

        let script = build_apply_script("'Ethernet'", &profile).unwrap();
        assert!(script.contains(
            "Set-NetIPInterface -InterfaceAlias 'Ethernet' -AddressFamily IPv4 -Dhcp Enabled"
        ));
    }

    #[test]
    fn dhcp_script_removes_the_static_gateway_before_enabling_dhcp() {
        // Regression: enabling DHCP alone left the persistent static default
        // route in place, so the adapter showed a stale/0.0.0.0 gateway.
        let script = build_dhcp_script("'Ethernet'");
        let remove_persistent = script
            .find("-DestinationPrefix '0.0.0.0/0' -PolicyStore PersistentStore -Confirm:$false")
            .expect("persistent default route is removed");
        let enable = script.find("-Dhcp Enabled").unwrap();
        assert!(remove_persistent < enable);
        assert!(script.contains("if (-not $wasDhcp)"));
        assert!(script.contains("throw \"Statisches Standardgateway"));
        assert!(script.starts_with(STOP_ON_ERROR));
    }

    #[test]
    fn scripts_leave_ipv6_alone() {
        let scripts = [
            build_dhcp_script("'Ethernet'"),
            build_apply_script("'Ethernet'", &static_profile()).unwrap(),
        ];
        for script in scripts {
            for line in script.lines().filter(|l| {
                let l = l.trim_start();
                l.starts_with("Remove-Net") || l.starts_with("Set-NetIPInterface")
            }) {
                assert!(line.contains("IPv4") || line.contains("-NextHop"), "{line}");
            }
        }
    }

    #[test]
    fn static_script_stops_on_the_first_error() {
        let script = build_apply_script("'Ethernet'", &static_profile()).unwrap();
        assert!(script.starts_with(STOP_ON_ERROR));
    }

    #[test]
    fn unusable_gateways_are_rejected() {
        for (gateway, expected) in [
            ("0.0.0.0", "Ungültiges Gateway: 0.0.0.0"),
            ("255.255.255.255", "Ungültiges Gateway"),
            ("10.0.0.50", "eigene IP-Adresse"),
            ("192.168.1.1", "nicht im Subnetz von 10.0.0.50/24"),
        ] {
            let mut profile = static_profile();
            profile.gateway = Some(gateway.parse().unwrap());
            match build_apply_script("'Ethernet'", &profile) {
                Err(AppError::InvalidInput(msg)) => {
                    assert!(msg.contains(expected), "{gateway}: {msg}")
                }
                other => panic!("{gateway} accepted: {other:?}"),
            }
        }
    }

    /// Parses, never runs, the generated scripts with PowerShell's own parser:
    /// the Rust tests above only see strings, a stray brace would ship.
    #[cfg(target_os = "windows")]
    #[test]
    fn generated_scripts_parse_as_powershell() {
        let dir = std::env::temp_dir().join(format!("admintool-ps-parse-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let scripts = [
            ("dhcp", build_dhcp_script("'Markus'' LAN'")),
            (
                "static",
                build_apply_script("'Ethernet'", &static_profile()).unwrap(),
            ),
        ];
        for (name, script) in scripts {
            let path = dir.join(format!("{name}.ps1"));
            std::fs::write(&path, &script).unwrap();
            let check = format!(
                "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('{}', [ref]$null, [ref]$e); if ($e) {{ $e | ForEach-Object Message; exit 1 }}",
                path.display()
            );
            let out = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", &check])
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{name} script does not parse: {}\n{script}",
                String::from_utf8_lossy(&out.stdout)
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_brings_back_every_address() {
        let adapter: AdapterSnapshot = serde_json::from_value(serde_json::json!({
            "name": "Ethernet", "description": "", "index": 1, "status": "Up",
            "dhcp_enabled": false, "ip": "10.0.0.5", "netmask": "255.255.255.0",
            "addresses": [
                { "ip": "10.0.0.5", "prefix": 24, "mask": "255.255.255.0" },
                { "ip": "192.168.7.5", "prefix": 22, "mask": "255.255.252.0" }
            ],
            "gateway": "10.0.0.1", "dns_servers": ["10.0.0.2"], "mac": "", "speed": ""
        }))
        .unwrap();

        let script = build_restore_script("'Ethernet'", &backup_from_snapshot(&adapter));
        assert!(
            script.contains("-IPAddress '10.0.0.5' -PrefixLength 24 -DefaultGateway '10.0.0.1'\n")
        );
        assert!(script.contains(
            "New-NetIPAddress -InterfaceAlias 'Ethernet' -IPAddress '192.168.7.5' -PrefixLength 22\n"
        ));
    }

    #[test]
    fn gateway_check_skips_point_to_point_prefixes() {
        let mut profile = static_profile();
        profile.subnetmask = Some(PrefixLength::parse("32").unwrap());
        profile.gateway = Some("10.0.1.1".parse().unwrap());
        assert!(build_apply_script("'Ethernet'", &profile).is_ok());
    }

    #[test]
    fn alias_row_without_mask_is_rejected() {
        let mut profile = static_profile();
        profile.extra_ips[0].mask = None;

        assert_eq!(
            build_apply_script("'Ethernet'", &profile),
            Err(AppError::InvalidInput(
                "Ungültige Maske für 10.0.0.51: (leer)".to_string()
            ))
        );
    }
}
