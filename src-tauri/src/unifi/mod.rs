//! # UniFi Tab Backend
//!
//! Finds Ubiquiti devices on the local networks ([`discovery`]) and talks to
//! them over SSH with a typed-in login ([`ssh`]): a free command, or
//! `set-inform` to point a device at its controller.

pub mod discovery;
pub mod ssh;
pub mod tls_adopt;

use crate::error::AppError;
use crate::network::snapshot::AdapterSnapshot;
use discovery::{LocalNetwork, UnifiDevice};
use ssh::SshOutput;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

/// A manual target is probed one address at a time; beyond this the two
/// probe rounds no longer fit into the listening window.
const MAX_MANUAL_TARGETS: usize = 4096;

/// The IPv4 networks of this machine worth searching: every configured
/// address except loopback and the self-assigned 169.254.0.0/16 range.
pub fn local_networks(adapters: &[AdapterSnapshot]) -> Vec<LocalNetwork> {
    let mut networks: Vec<LocalNetwork> = Vec::new();
    for address in adapters.iter().flat_map(|adapter| &adapter.addresses) {
        let Ok(ip) = address.ip.parse::<Ipv4Addr>() else {
            continue;
        };
        if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() || address.prefix > 32 {
            continue;
        }
        let network = LocalNetwork {
            ip,
            prefix: address.prefix,
        };
        if !networks.contains(&network) {
            networks.push(network);
        }
    }
    networks
}

fn parse_manual_targets(target: &str) -> Result<Vec<Ipv4Addr>, AppError> {
    let addresses = crate::network::parse_target(target).map_err(AppError::InvalidInput)?;
    if addresses.len() > MAX_MANUAL_TARGETS {
        return Err(AppError::InvalidInput(format!(
            "Bereich zu groß: {} Adressen, maximal {MAX_MANUAL_TARGETS} (z. B. ein /20).",
            addresses.len()
        )));
    }
    Ok(addresses
        .iter()
        .filter_map(|address| address.parse().ok())
        .collect())
}

/// Hosts from the ARP table that carry a Ubiquiti MAC prefix but are not
/// among the devices that answered the discovery, sorted by address.
///
/// Measured on a live network (UDR gateway, four switches and access points,
/// all adopted): only the gateway answered UDP 10001, with or without source
/// port 10001, by unicast, broadcast or multicast, and nothing announced
/// itself within 25 s. The silent five were all in the ARP table, filled by
/// the unicast probes just sent. Without this second channel the tab would
/// show one device out of six.
pub fn silent_ubiquiti_hosts(
    arp_table: &HashMap<String, String>,
    in_scope: impl Fn(Ipv4Addr) -> bool,
    answered: &[UnifiDevice],
) -> Vec<UnifiDevice> {
    let mut hosts: Vec<(Ipv4Addr, &String)> = arp_table
        .iter()
        .filter_map(|(ip, mac)| Some((ip.parse::<Ipv4Addr>().ok()?, mac)))
        .filter(|(ip, mac)| {
            in_scope(*ip)
                && crate::network::guess_vendor(mac)
                    .to_lowercase()
                    .contains("ubiquiti")
                // By address as well: a gateway answers with its base MAC
                // while ARP shows the MAC of the port it was reached on.
                && !answered
                    .iter()
                    .any(|d| d.ip == ip.to_string() || d.mac.eq_ignore_ascii_case(mac))
        })
        .collect();
    hosts.sort_by_key(|(ip, _)| u32::from(*ip));

    hosts
        .into_iter()
        .map(|(ip, mac)| UnifiDevice {
            mac: mac.to_uppercase(),
            ip: ip.to_string(),
            ..Default::default()
        })
        .collect()
}

/// The neighbour cache as `arp -a` prints it. The PowerShell variant the
/// subnet scanner adds on top costs a second or more and finds nothing extra
/// for hosts that were just sent a packet.
async fn arp_table() -> HashMap<String, String> {
    let mut table = HashMap::new();
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let output = tokio::process::Command::new("arp.exe")
            .arg("-a")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .await;
        if let Ok(output) = output {
            crate::network::parse_arp_cli_output(
                &String::from_utf8_lossy(&output.stdout),
                &mut table,
            );
        }
    }
    table
}

/// "Keller.example.lan" → "Keller": the site's DNS suffix is the same for
/// every device and only pushed the part that differs out of the column.
pub fn short_host_name(name: &str) -> String {
    match name.split_once('.') {
        Some((label, _)) if !label.is_empty() && name.parse::<Ipv4Addr>().is_err() => {
            label.to_string()
        }
        _ => name.to_string(),
    }
}

/// Adds the silent Ubiquiti hosts to `devices`, each with the name the
/// network knows it by (NetBIOS, DNS or mDNS; controllers register the device
/// name with the DHCP lease, so DNS usually has it).
async fn add_silent_hosts(
    devices: &mut Vec<UnifiDevice>,
    in_scope: impl Fn(Ipv4Addr) -> bool,
    dns_servers: &[Ipv4Addr],
) {
    let mut silent = silent_ubiquiti_hosts(&arp_table().await, in_scope, devices);
    let names = futures_util::future::join_all(silent.iter().map(|device| async move {
        match device.ip.parse::<Ipv4Addr>() {
            Ok(ip) => crate::network::names::resolve_names(ip, dns_servers).await,
            Err(_) => Default::default(),
        }
    }))
    .await;
    for (device, names) in silent.iter_mut().zip(names) {
        device.name = names.best().map(short_host_name);
    }

    devices.extend(silent);
    devices.sort_by_key(|d| d.ip.parse::<Ipv4Addr>().map(u32::from).unwrap_or(u32::MAX));
}

/// Searches for UniFi devices. Without `target` every local network is
/// searched; with one (`192.168.20.5`, `192.168.20.1-50`, `192.168.20.0/24`)
/// only those addresses are asked directly, which also works across routers.
///
/// Devices that answer the discovery come with model, firmware and state.
/// Ubiquiti hardware that stays silent is added from the ARP table, see
/// [`silent_ubiquiti_hosts`]; that part only sees the local network segment.
#[tauri::command]
pub async fn discover_unifi_devices(target: Option<String>) -> Result<Vec<UnifiDevice>, AppError> {
    let target = target.unwrap_or_default();
    let target = target.trim();
    let adapters = crate::network::snapshot::load_snapshot(false).await;

    if !target.is_empty() {
        let targets = parse_manual_targets(target)?;
        let dns_servers = adapters
            .as_deref()
            .map(crate::network::collect_dns_servers)
            .unwrap_or_default();
        let mut devices = discovery::discover(&[], &targets).await;
        add_silent_hosts(&mut devices, |ip| targets.contains(&ip), &dns_servers).await;
        return Ok(devices);
    }

    let adapters = adapters?;
    let networks = local_networks(&adapters);
    if networks.is_empty() {
        return Err(AppError::NotFound(
            "Kein Netzwerkadapter mit IPv4-Adresse gefunden.".to_string(),
        ));
    }
    let dns_servers = crate::network::collect_dns_servers(&adapters);
    let mut devices = discovery::discover(&networks, &[]).await;
    add_silent_hosts(
        &mut devices,
        |ip| networks.iter().any(|n| n.contains(ip) && n.ip != ip),
        &dns_servers,
    )
    .await;
    Ok(devices)
}

/// Runs one command on a device over SSH with the given login.
#[tauri::command]
pub async fn unifi_ssh_exec(
    ip: IpAddr,
    username: String,
    password: String,
    command: String,
) -> Result<SshOutput, AppError> {
    ssh::run_command(
        SocketAddr::new(ip, ssh::SSH_PORT),
        &username,
        &password,
        &command,
    )
    .await
}

/// Points a device at a controller. `controller` is a host, `host:port` or a
/// full inform URL; see [`ssh::inform_url`] for what is accepted.
///
/// `mac` and `model` come from the device list. They decide the route: the
/// SSH-less models in [`tls_adopt::TLS_ADOPT_MODELS`] get the adopt request
/// over TLS right away; everything else gets `set-inform` over SSH, and a
/// device that turns out to have no SSH server falls back to TLS when its MAC
/// is known (a silent Flex Mini found only through the ARP table, say).
#[tauri::command]
pub async fn unifi_set_inform(
    ip: IpAddr,
    username: String,
    password: String,
    controller: String,
    mac: Option<String>,
    model: Option<String>,
) -> Result<SshOutput, AppError> {
    let url = ssh::inform_url(&controller)?;
    set_inform_at(
        SocketAddr::new(ip, ssh::SSH_PORT),
        SocketAddr::new(ip, tls_adopt::ADOPT_PORT),
        &username,
        &password,
        &url,
        mac.as_deref(),
        model.as_deref(),
    )
    .await
}

/// [`unifi_set_inform`] with explicit addresses, so tests can run both routes
/// against local servers. `url` must come from [`ssh::inform_url`].
async fn set_inform_at(
    ssh_address: SocketAddr,
    tls_address: SocketAddr,
    username: &str,
    password: &str,
    url: &str,
    mac: Option<&str>,
    model: Option<&str>,
) -> Result<SshOutput, AppError> {
    if let (Some(mac), Some(model)) = (mac, model) {
        if tls_adopt::is_tls_adopt_model(model) {
            return tls_adopt::adopt(tls_address, mac, url).await;
        }
    }
    let command = ssh::set_inform_command(url);
    match ssh::run_command(ssh_address, username, password, &command).await {
        Err(AppError::NoSsh(reason)) => match mac {
            // A silent port that does not take TLS either is not a Flex Mini;
            // say both, not only the TLS error.
            Some(mac) => tls_adopt::adopt(tls_address, mac, url)
                .await
                .map_err(|tls_err| match tls_err {
                    AppError::Command(detail) => AppError::Command(format!(
                        "{reason} Der TLS-Weg ging aber auch nicht: {detail}"
                    )),
                    other => other,
                }),
            None => Err(AppError::NoSsh(reason)),
        },
        other => other,
    }
}

/// The inform URL `controller` stands for, so the confirmation dialog can
/// show exactly what will be sent before anything is.
#[tauri::command]
pub fn unifi_inform_url(controller: String) -> Result<String, AppError> {
    ssh::inform_url(&controller)
}

/// Opens an interactive `ssh.exe` session in a console window.
#[tauri::command]
pub fn unifi_open_terminal(ip: IpAddr, username: String) -> Result<(), AppError> {
    ssh::open_terminal(ip, &username)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::snapshot::SnapshotAddress;

    fn adapter(addresses: &[(&str, u8)]) -> AdapterSnapshot {
        AdapterSnapshot {
            name: "Ethernet".to_string(),
            description: String::new(),
            index: 1,
            status: "Up".to_string(),
            dhcp_enabled: true,
            ip: String::new(),
            netmask: String::new(),
            addresses: addresses
                .iter()
                .map(|(ip, prefix)| SnapshotAddress {
                    ip: ip.to_string(),
                    prefix: *prefix,
                    netmask: String::new(),
                    skip_as_source: false,
                })
                .collect(),
            gateway: String::new(),
            dns_servers: Vec::new(),
            mac: String::new(),
            speed: String::new(),
        }
    }

    #[test]
    fn local_networks_keeps_every_routable_address_once() {
        let adapters = [
            adapter(&[("192.168.1.10", 24), ("192.168.2.10", 24)]),
            adapter(&[("192.168.1.10", 24)]),
        ];
        assert_eq!(
            local_networks(&adapters),
            vec![
                LocalNetwork {
                    ip: Ipv4Addr::new(192, 168, 1, 10),
                    prefix: 24
                },
                LocalNetwork {
                    ip: Ipv4Addr::new(192, 168, 2, 10),
                    prefix: 24
                },
            ]
        );
    }

    #[test]
    fn local_networks_skips_loopback_apipa_and_garbage() {
        let adapters = [adapter(&[
            ("127.0.0.1", 8),
            ("169.254.12.7", 16),
            ("", 24),
            ("10.0.0.5", 99),
        ])];
        assert!(local_networks(&adapters).is_empty());
    }

    fn arp(entries: &[(&str, &str)]) -> HashMap<String, String> {
        entries
            .iter()
            .map(|(ip, mac)| (ip.to_string(), mac.to_string()))
            .collect()
    }

    fn answered(ip: &str, mac: &str) -> UnifiDevice {
        UnifiDevice {
            ip: ip.to_string(),
            mac: mac.to_string(),
            discovered: true,
            ..Default::default()
        }
    }

    #[test]
    fn silent_hosts_with_a_ubiquiti_mac_are_listed_by_address() {
        let table = arp(&[
            ("192.168.100.227", "9C:05:D6:00:00:1D"),
            ("192.168.100.223", "D0:21:F9:00:00:A3"),
            ("192.168.100.60", "00:11:32:AA:BB:CC"), // Synology
            ("192.168.100.61", "not-a-mac"),
        ]);

        let silent = silent_ubiquiti_hosts(&table, |_| true, &[]);

        assert_eq!(
            silent
                .iter()
                .map(|d| (d.ip.as_str(), d.mac.as_str(), d.discovered))
                .collect::<Vec<_>>(),
            vec![
                ("192.168.100.223", "D0:21:F9:00:00:A3", false),
                ("192.168.100.227", "9C:05:D6:00:00:1D", false),
            ]
        );
        assert_eq!(silent[0].adopted, None);
    }

    #[test]
    fn silent_hosts_skip_devices_that_answered_and_addresses_out_of_scope() {
        let table = arp(&[
            // The gateway answers with its base MAC but ARP shows the port's.
            ("192.168.100.1", "0C:EA:14:00:10:17"),
            ("192.168.100.225", "0C:EA:14:00:20:F7"),
            ("10.9.9.9", "B4:FB:E4:57:55:3B"),
        ]);
        let found = [
            answered("192.168.100.1", "0C:EA:14:00:10:13"),
            answered("192.168.100.99", "0C:EA:14:00:20:F7"),
        ];
        let in_scope = |ip: Ipv4Addr| ip.octets()[0] == 192;

        assert!(silent_ubiquiti_hosts(&table, in_scope, &found).is_empty());
    }

    const URL: &str = "http://192.168.100.1:8080/inform";
    const FLEX_MAC: &str = "0c:ea:14:00:20:f7";

    async fn closed_port() -> SocketAddr {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        address
    }

    #[tokio::test]
    async fn a_known_ssh_less_model_goes_straight_to_tls() {
        let (switch, received) = tls_adopt::tests::start_switch().await;
        // SSH would fail on this port: proof that it was not tried.
        let ssh = closed_port().await;

        let output = set_inform_at(ssh, switch, "ubnt", "", URL, Some(FLEX_MAC), Some("USMINI"))
            .await
            .unwrap();

        assert!(output.command.contains("TLS"), "{}", output.command);
        assert_eq!(
            received.await.unwrap(),
            tls_adopt::adopt_request(FLEX_MAC, switch.ip(), URL)
        );
    }

    #[tokio::test]
    async fn a_device_without_ssh_server_falls_back_to_tls() {
        // One port, as on the device: the SSH attempt is dropped, TLS works.
        let (switch, received) = tls_adopt::tests::start_switch().await;

        let output = set_inform_at(switch, switch, "ubnt", "", URL, Some(FLEX_MAC), None)
            .await
            .unwrap();

        assert!(output.command.contains("TLS"), "{}", output.command);
        assert_eq!(
            received.await.unwrap(),
            tls_adopt::adopt_request(FLEX_MAC, switch.ip(), URL)
        );
    }

    #[tokio::test]
    async fn without_a_mac_there_is_no_fallback() {
        let (switch, _received) = tls_adopt::tests::start_switch().await;

        let err = set_inform_at(switch, switch, "ubnt", "ubnt", URL, None, None)
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "NoSsh");
    }

    #[tokio::test]
    async fn other_ssh_failures_are_not_retried_over_tls() {
        let ssh = closed_port().await;
        let (switch, received) = tls_adopt::tests::start_switch().await;

        let err = set_inform_at(ssh, switch, "ubnt", "ubnt", URL, Some(FLEX_MAC), None)
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "Command");
        drop(received);
    }

    #[test]
    fn host_names_drop_the_site_suffix() {
        assert_eq!(short_host_name("Keller.example.lan"), "Keller");
        assert_eq!(short_host_name("AP-Oben"), "AP-Oben");
        assert_eq!(short_host_name("192.168.100.5"), "192.168.100.5");
        assert_eq!(short_host_name(".lan"), ".lan");
    }

    #[test]
    fn a_network_contains_its_own_range_only() {
        let network = LocalNetwork {
            ip: Ipv4Addr::new(192, 168, 100, 50),
            prefix: 24,
        };
        assert!(network.contains(Ipv4Addr::new(192, 168, 100, 227)));
        assert!(!network.contains(Ipv4Addr::new(192, 168, 101, 227)));
    }

    #[test]
    fn manual_targets_accept_the_scanner_notations() {
        assert_eq!(
            parse_manual_targets("192.168.20.5").unwrap(),
            vec![Ipv4Addr::new(192, 168, 20, 5)]
        );
        assert_eq!(parse_manual_targets("192.168.20.1-50").unwrap().len(), 50);
        assert_eq!(parse_manual_targets("192.168.20.0/24").unwrap().len(), 254);
    }

    #[test]
    fn manual_targets_reject_nonsense_and_oversized_ranges() {
        let invalid = parse_manual_targets("ap-keller").unwrap_err();
        assert_eq!(invalid.kind(), "InvalidInput");

        let oversized = parse_manual_targets("10.0.0.0/16").unwrap_err();
        assert_eq!(oversized.kind(), "InvalidInput");
        assert!(oversized.to_string().contains("maximal 4096"));
    }
}
