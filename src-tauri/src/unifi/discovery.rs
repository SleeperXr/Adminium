//! # UniFi Device Discovery (UDP 10001)
//!
//! Ubiquiti devices answer a four-byte probe on UDP 10001 with a list of
//! type-length-value fields: MAC, address, host name, model, firmware and
//! whether the device is still in factory state. Two probe versions exist and
//! devices answer one or both, so both are sent.
//!
//! Probes go out as broadcast on every local IPv4 network and additionally as
//! unicast to each address of small subnets. The unicast copy is what makes a
//! device behind a routed VLAN or a broadcast-filtering switch answer.

use serde::Serialize;
use std::collections::BTreeMap;
use std::net::{Ipv4Addr, SocketAddr};
use std::time::Duration;
use tokio::net::UdpSocket;

pub const DISCOVERY_PORT: u16 = 10001;
const PROBE_V1: [u8; 4] = [0x01, 0x00, 0x00, 0x00];
const PROBE_V2: [u8; 4] = [0x02, 0x08, 0x00, 0x00];

/// Networks larger than a /22 are only probed by broadcast: 1022 unicast
/// probes fit into the paced round's time limit, 65534 do not.
const MIN_UNICAST_PREFIX: u8 = 22;

/// How the probes go out and how long answers are collected.
struct Schedule {
    /// Gap between two destinations in the first, paced round.
    per_host: Duration,
    /// Upper limit for that round: larger networks get a shorter gap.
    max_sweep: Duration,
    /// Listening after the repeat round that follows it.
    linger: Duration,
}

impl Schedule {
    /// The first round is paced because it is also what fills the ARP cache
    /// the silent-host channel reads: sent all at once, its 254 ARP requests
    /// arrive as one burst, and small switches (USW Flex Mini, US-8) drop
    /// some of them. Windows then marks the address unreachable, and further
    /// rounds within the same search do not ask again: they are one more
    /// burst. Measured on a cold ARP cache in a /24 with nine Ubiquiti
    /// devices: all at once and in bursts of 32, one device missing each
    /// time, a different one per run; one address every ~15 ms, all nine in
    /// the first round. The repeat round after it catches lost UDP answers
    /// and no longer hurts: the devices' entries are resolved by then.
    const DEFAULT: Self = Self {
        per_host: Duration::from_millis(15),
        max_sweep: Duration::from_secs(5),
        linger: Duration::from_secs(1),
    };

    /// The gap between two of `destinations` in the paced round.
    fn gap(&self, destinations: usize) -> Duration {
        match u32::try_from(destinations) {
            Ok(0 | 1) => Duration::ZERO,
            Ok(n) => self.per_host.min(self.max_sweep / n),
            Err(_) => Duration::ZERO,
        }
    }
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct UnifiDevice {
    /// `AA:BB:CC:DD:EE:FF`; the key devices are merged by.
    pub mac: String,
    /// The address the answer came from, which is the one SSH can reach.
    pub ip: String,
    pub name: Option<String>,
    pub model: Option<String>,
    pub firmware: Option<String>,
    pub uptime_secs: Option<u32>,
    /// `Some(false)` is a device in factory state waiting for adoption.
    /// `None` when the device did not report it (version 1 answers).
    pub adopted: Option<bool>,
    /// `false` for a device that stayed silent and is only known from the
    /// ARP table and its Ubiquiti MAC prefix. Adopted access points and
    /// switches on current firmware do that; name aside, nothing is known
    /// about them until someone logs in.
    pub discovered: bool,
}

/// Parses one discovery answer. `None` for anything that is not a well-formed
/// answer carrying a MAC, which includes our own probe echoed by a broadcast.
pub fn parse_response(msg: &[u8], from: Ipv4Addr) -> Option<UnifiDevice> {
    let header = msg.get(..4)?;
    if header[0] != 1 && header[0] != 2 {
        return None;
    }
    let declared = u16::from_be_bytes([header[2], header[3]]) as usize;
    let body = msg.get(4..4 + declared)?;

    let mut hw_mac = None;
    let mut ip_info_mac = None;
    let mut platform = None;
    let mut model = None;
    let mut product = None;
    let mut firmware_v1 = None;
    let mut firmware_v2 = None;
    let mut device = UnifiDevice {
        ip: from.to_string(),
        discovered: true,
        ..Default::default()
    };

    let mut pos = 0;
    while pos < body.len() {
        let kind = body[pos];
        let len = u16::from_be_bytes([*body.get(pos + 1)?, *body.get(pos + 2)?]) as usize;
        let value = body.get(pos + 3..pos + 3 + len)?;
        pos += 3 + len;

        match kind {
            0x01 if len == 6 => hw_mac = Some(format_mac(value)),
            0x02 if len >= 6 => ip_info_mac = ip_info_mac.or(Some(format_mac(&value[..6]))),
            0x03 => firmware_v1 = clean_text(value),
            0x0A if len == 4 => {
                device.uptime_secs =
                    Some(u32::from_be_bytes([value[0], value[1], value[2], value[3]]))
            }
            0x0B => device.name = clean_text(value),
            0x0C => platform = clean_text(value),
            0x14 => model = clean_text(value),
            0x15 => product = clean_text(value),
            0x16 => firmware_v2 = clean_text(value),
            // "Default" flag: 1 while the device waits for adoption.
            0x17 if len == 1 => device.adopted = Some(value[0] == 0),
            _ => {}
        }
    }

    device.mac = hw_mac.or(ip_info_mac)?;
    device.model = product.or(model).or(platform);
    device.firmware = firmware_v2.or(firmware_v1);
    Some(device)
}

fn format_mac(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

/// Device strings end up in the UI and in a console log; anything a device
/// could use to smuggle escape sequences or line breaks in is dropped.
fn clean_text(bytes: &[u8]) -> Option<String> {
    const MAX_CHARS: usize = 128;
    let text: String = String::from_utf8_lossy(bytes)
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_CHARS)
        .collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

/// Folds a second answer of the same device into the first. Version 1 and 2
/// answers carry different fields; neither may erase what the other reported.
pub fn merge_device(into: &mut UnifiDevice, other: UnifiDevice) {
    into.name = into.name.take().or(other.name);
    into.model = into.model.take().or(other.model);
    into.firmware = into.firmware.take().or(other.firmware);
    into.uptime_secs = into.uptime_secs.or(other.uptime_secs);
    into.adopted = into.adopted.or(other.adopted);
    into.discovered |= other.discovered;
}

fn netmask(prefix: u8) -> u32 {
    match prefix {
        0 => 0,
        1..=31 => u32::MAX << (32 - prefix),
        _ => u32::MAX,
    }
}

/// Every usable host address of the network `ip/prefix`, or nothing when the
/// network is too large for unicast probing or has no host range.
pub fn subnet_hosts(ip: Ipv4Addr, prefix: u8) -> Vec<Ipv4Addr> {
    if !(MIN_UNICAST_PREFIX..=30).contains(&prefix) {
        return Vec::new();
    }
    let mask = netmask(prefix);
    let network = u32::from(ip) & mask;
    let broadcast = network | !mask;
    (network + 1..broadcast).map(Ipv4Addr::from).collect()
}

pub fn directed_broadcast(ip: Ipv4Addr, prefix: u8) -> Ipv4Addr {
    Ipv4Addr::from(u32::from(ip) | !netmask(prefix))
}

/// One local IPv4 network to search from.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LocalNetwork {
    pub ip: Ipv4Addr,
    pub prefix: u8,
}

impl LocalNetwork {
    pub fn contains(&self, ip: Ipv4Addr) -> bool {
        let mask = netmask(self.prefix);
        u32::from(ip) & mask == u32::from(self.ip) & mask
    }
}

/// Searches the given local networks (broadcast plus unicast sweep) and the
/// explicitly named `targets` (unicast only, for routed networks). Returns the
/// devices sorted by address.
pub async fn discover(networks: &[LocalNetwork], targets: &[Ipv4Addr]) -> Vec<UnifiDevice> {
    discover_within(networks, targets, &Schedule::DEFAULT).await
}

async fn discover_within(
    networks: &[LocalNetwork],
    targets: &[Ipv4Addr],
    schedule: &Schedule,
) -> Vec<UnifiDevice> {
    let mut jobs = Vec::new();

    for network in networks {
        // Bound to the adapter's own address so the broadcast leaves through
        // that adapter and not only through the one with the default route.
        let Ok(socket) = UdpSocket::bind((network.ip, 0)).await else {
            continue;
        };
        if socket.set_broadcast(true).is_err() {
            continue;
        }
        let mut destinations = vec![
            Ipv4Addr::BROADCAST,
            directed_broadcast(network.ip, network.prefix),
        ];
        destinations.extend(
            subnet_hosts(network.ip, network.prefix)
                .into_iter()
                .filter(|host| *host != network.ip),
        );
        jobs.push(probe(socket, destinations, schedule));
    }

    if !targets.is_empty() {
        if let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await {
            jobs.push(probe(socket, targets.to_vec(), schedule));
        }
    }

    let mut by_mac: BTreeMap<String, UnifiDevice> = BTreeMap::new();
    for device in futures_util::future::join_all(jobs)
        .await
        .into_iter()
        .flatten()
    {
        match by_mac.get_mut(&device.mac) {
            Some(known) => merge_device(known, device),
            None => {
                by_mac.insert(device.mac.clone(), device);
            }
        }
    }

    let mut devices: Vec<UnifiDevice> = by_mac.into_values().collect();
    devices.sort_by_key(|d| d.ip.parse::<Ipv4Addr>().map(u32::from).unwrap_or(u32::MAX));
    devices
}

/// What [`probe`] does next once the socket has nothing to read.
enum Phase {
    /// The paced round, at the destination with this index.
    Paced(usize),
    /// The quick repeat round to every destination.
    Repeat,
    /// Listening until this instant.
    Linger(tokio::time::Instant),
}

/// Sends both probe versions to every destination, first one by one at the
/// schedule's pace, then all again at once, and collects the answers until
/// the schedule's linger time is over. The paced round also fills the ARP
/// entries the silent-host channel reads afterwards (see
/// `silent_ubiquiti_hosts` in the parent module); [`Schedule::DEFAULT`] says
/// why it is paced.
async fn probe(
    socket: UdpSocket,
    destinations: Vec<Ipv4Addr>,
    schedule: &Schedule,
) -> Vec<UnifiDevice> {
    let start = tokio::time::Instant::now();
    let gap = schedule.gap(destinations.len());
    // `gap * index` stays far below overflow: at most 1024 destinations.
    let due = |index: usize| start + gap * index as u32;
    let mut phase = Phase::Paced(0);
    let mut found = Vec::new();
    let mut buf = [0u8; 2048];

    loop {
        let wait_until = match phase {
            Phase::Paced(index) if index < destinations.len() => due(index),
            Phase::Paced(_) | Phase::Repeat => tokio::time::Instant::now(),
            Phase::Linger(until) => until,
        };
        match tokio::time::timeout_at(wait_until, socket.recv_from(&mut buf)).await {
            Ok(Ok((len, SocketAddr::V4(from)))) => {
                if let Some(device) = parse_response(&buf[..len], *from.ip()) {
                    found.push(device);
                }
            }
            Ok(Ok(_)) => {}
            // Windows reports an ICMP "port unreachable" from a host without
            // the service as a receive error on the UDP socket. It says
            // nothing about the other hosts, so keep listening.
            Ok(Err(_)) => tokio::task::yield_now().await,
            Err(_) => match phase {
                Phase::Paced(mut index) if index < destinations.len() => {
                    // A coarse timer may wake late: send everything due by now.
                    let now = tokio::time::Instant::now();
                    while index < destinations.len() && due(index) <= now {
                        send_round(&socket, &destinations[index..=index]).await;
                        index += 1;
                    }
                    phase = Phase::Paced(index);
                }
                Phase::Paced(_) => phase = Phase::Repeat,
                Phase::Repeat => {
                    send_round(&socket, &destinations).await;
                    phase = Phase::Linger(tokio::time::Instant::now() + schedule.linger);
                }
                Phase::Linger(_) => break,
            },
        }
    }
    found
}

async fn send_round(socket: &UdpSocket, destinations: &[Ipv4Addr]) {
    for destination in destinations {
        for request in [PROBE_V1, PROBE_V2] {
            let _ = socket
                .send_to(&request, (*destination, DISCOVERY_PORT))
                .await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tlv(kind: u8, value: &[u8]) -> Vec<u8> {
        let mut out = vec![kind];
        out.extend_from_slice(&(value.len() as u16).to_be_bytes());
        out.extend_from_slice(value);
        out
    }

    fn packet(version: u8, command: u8, fields: &[Vec<u8>]) -> Vec<u8> {
        let body: Vec<u8> = fields.concat();
        let mut out = vec![version, command];
        out.extend_from_slice(&(body.len() as u16).to_be_bytes());
        out.extend_from_slice(&body);
        out
    }

    const MAC: [u8; 6] = [0x78, 0x8A, 0x20, 0x01, 0x02, 0x03];
    const FROM: Ipv4Addr = Ipv4Addr::new(192, 168, 1, 20);

    #[test]
    fn parses_a_version_1_answer() {
        let mut ip_info = MAC.to_vec();
        ip_info.extend_from_slice(&[192, 168, 1, 20]);
        let msg = packet(
            1,
            0,
            &[
                tlv(0x02, &ip_info),
                tlv(0x01, &MAC),
                tlv(0x0A, &3725u32.to_be_bytes()),
                tlv(0x0B, b"AP-Empfang"),
                tlv(0x0C, b"U7PG2"),
                tlv(0x03, b"BZ.qca956x.v4.3.28.11361.201118.0229"),
            ],
        );

        let device = parse_response(&msg, FROM).expect("valid answer");

        assert_eq!(
            device,
            UnifiDevice {
                mac: "78:8A:20:01:02:03".to_string(),
                ip: "192.168.1.20".to_string(),
                name: Some("AP-Empfang".to_string()),
                model: Some("U7PG2".to_string()),
                firmware: Some("BZ.qca956x.v4.3.28.11361.201118.0229".to_string()),
                uptime_secs: Some(3725),
                adopted: None,
                discovered: true,
            }
        );
    }

    #[test]
    fn parses_a_version_2_answer_in_factory_state() {
        let msg = packet(
            2,
            6,
            &[
                tlv(0x01, &MAC),
                tlv(0x15, b"U6-Lite"),
                tlv(0x16, b"6.6.55.15189"),
                tlv(0x17, &[1]),
            ],
        );

        let device = parse_response(&msg, FROM).expect("valid answer");

        assert_eq!(device.model.as_deref(), Some("U6-Lite"));
        assert_eq!(device.firmware.as_deref(), Some("6.6.55.15189"));
        assert_eq!(device.adopted, Some(false));
    }

    #[test]
    fn a_zero_default_flag_means_adopted() {
        let msg = packet(2, 6, &[tlv(0x01, &MAC), tlv(0x17, &[0])]);
        assert_eq!(parse_response(&msg, FROM).unwrap().adopted, Some(true));
    }

    #[test]
    fn takes_the_mac_from_ip_info_when_the_hw_address_is_missing() {
        let mut ip_info = MAC.to_vec();
        ip_info.extend_from_slice(&[10, 0, 0, 9]);
        let msg = packet(1, 0, &[tlv(0x02, &ip_info)]);
        assert_eq!(parse_response(&msg, FROM).unwrap().mac, "78:8A:20:01:02:03");
    }

    #[test]
    fn the_product_name_wins_over_the_platform_code() {
        let msg = packet(
            2,
            6,
            &[tlv(0x01, &MAC), tlv(0x0C, b"UAL6"), tlv(0x15, b"U6-Lite")],
        );
        assert_eq!(
            parse_response(&msg, FROM).unwrap().model.as_deref(),
            Some("U6-Lite")
        );
    }

    #[test]
    fn rejects_our_own_echoed_probe() {
        assert_eq!(parse_response(&PROBE_V1, FROM), None);
        assert_eq!(parse_response(&PROBE_V2, FROM), None);
    }

    #[test]
    fn rejects_truncated_and_foreign_packets() {
        let full = packet(1, 0, &[tlv(0x01, &MAC), tlv(0x0B, b"AP")]);
        // Cut in the middle of the second field's value.
        assert_eq!(parse_response(&full[..full.len() - 1], FROM), None);
        assert_eq!(parse_response(&[], FROM), None);
        assert_eq!(parse_response(&[0x01], FROM), None);
        // A foreign datagram on the same port.
        assert_eq!(
            parse_response(&[0x45, 0x00, 0x00, 0x02, 0xFF, 0xFF], FROM),
            None
        );
        // Well-formed but without any MAC.
        assert_eq!(
            parse_response(&packet(1, 0, &[tlv(0x0B, b"AP")]), FROM),
            None
        );
    }

    #[test]
    fn ignores_unknown_fields_and_empty_strings() {
        let msg = packet(
            2,
            6,
            &[tlv(0x01, &MAC), tlv(0x7F, &[1, 2, 3]), tlv(0x0B, b"")],
        );
        let device = parse_response(&msg, FROM).unwrap();
        assert_eq!(device.name, None);
    }

    #[test]
    fn strips_control_characters_from_device_strings() {
        let msg = packet(1, 0, &[tlv(0x01, &MAC), tlv(0x0B, b"AP\0\x1b[31m-1\n")]);
        assert_eq!(
            parse_response(&msg, FROM).unwrap().name.as_deref(),
            Some("AP[31m-1")
        );
    }

    #[test]
    fn merging_keeps_fields_only_one_answer_carried() {
        let mut first = UnifiDevice {
            mac: "78:8A:20:01:02:03".to_string(),
            ip: "192.168.1.20".to_string(),
            name: Some("AP-Empfang".to_string()),
            uptime_secs: Some(10),
            ..Default::default()
        };
        let second = UnifiDevice {
            mac: "78:8A:20:01:02:03".to_string(),
            ip: "192.168.1.20".to_string(),
            model: Some("U6-Lite".to_string()),
            adopted: Some(true),
            ..Default::default()
        };

        merge_device(&mut first, second);

        assert_eq!(first.name.as_deref(), Some("AP-Empfang"));
        assert_eq!(first.model.as_deref(), Some("U6-Lite"));
        assert_eq!(first.uptime_secs, Some(10));
        assert_eq!(first.adopted, Some(true));
    }

    #[test]
    fn subnet_hosts_lists_the_usable_range() {
        let hosts = subnet_hosts(Ipv4Addr::new(192, 168, 1, 77), 29);
        assert_eq!(hosts.len(), 6);
        assert_eq!(hosts[0], Ipv4Addr::new(192, 168, 1, 73));
        assert_eq!(hosts[5], Ipv4Addr::new(192, 168, 1, 78));
        assert_eq!(subnet_hosts(Ipv4Addr::new(10, 0, 0, 5), 22).len(), 1022);
    }

    #[test]
    fn subnet_hosts_skips_networks_without_a_probeable_range() {
        assert!(subnet_hosts(Ipv4Addr::new(10, 0, 0, 5), 16).is_empty());
        assert!(subnet_hosts(Ipv4Addr::new(10, 0, 0, 5), 31).is_empty());
        assert!(subnet_hosts(Ipv4Addr::new(10, 0, 0, 5), 32).is_empty());
        assert!(subnet_hosts(Ipv4Addr::new(10, 0, 0, 5), 40).is_empty());
    }

    #[test]
    fn directed_broadcast_sets_the_host_bits() {
        assert_eq!(
            directed_broadcast(Ipv4Addr::new(192, 168, 1, 77), 24),
            Ipv4Addr::new(192, 168, 1, 255)
        );
        assert_eq!(
            directed_broadcast(Ipv4Addr::new(10, 1, 2, 3), 22),
            Ipv4Addr::new(10, 1, 3, 255)
        );
        assert_eq!(
            directed_broadcast(Ipv4Addr::new(10, 1, 2, 3), 0),
            Ipv4Addr::BROADCAST
        );
    }

    /// A fake device on loopback answers the unicast probe.
    #[tokio::test]
    async fn discover_finds_a_device_answering_on_the_discovery_port() {
        let Ok(device_socket) = UdpSocket::bind(("127.0.0.1", DISCOVERY_PORT)).await else {
            // Port taken (a UniFi tool is running on this machine): nothing to prove here.
            return;
        };
        let answer = packet(2, 6, &[tlv(0x01, &MAC), tlv(0x15, b"U6-Lite")]);
        tokio::spawn(async move {
            let mut buf = [0u8; 64];
            while let Ok((_, from)) = device_socket.recv_from(&mut buf).await {
                let _ = device_socket.send_to(&answer, from).await;
            }
        });

        let devices = discover_within(&[], &[Ipv4Addr::LOCALHOST], &fast_schedule()).await;

        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].mac, "78:8A:20:01:02:03");
        assert_eq!(devices[0].ip, "127.0.0.1");
    }

    /// The real schedule in miniature.
    const FAST: Schedule = Schedule {
        per_host: Duration::from_millis(40),
        max_sweep: Duration::from_millis(500),
        linger: Duration::from_millis(300),
    };

    fn fast_schedule() -> Schedule {
        FAST
    }

    #[test]
    fn a_class_c_network_is_swept_one_address_at_a_time() {
        let schedule = Schedule::DEFAULT;
        // A /24 minus our own address, plus the two broadcast destinations.
        let gap = schedule.gap(255);
        assert!(gap >= Duration::from_millis(10), "{gap:?}");
        assert!(gap * 255 <= Duration::from_secs(5));
        // A /22 keeps to the time limit with a shorter gap.
        assert_eq!(schedule.gap(1024), Duration::from_secs(5) / 1024);
        assert_eq!(schedule.gap(1), Duration::ZERO);
    }

    /// Fake devices on several loopback addresses note when the first probe
    /// reached them: all at once would be the burst that loses devices.
    #[tokio::test]
    async fn probes_to_several_hosts_are_spread_out() {
        let mut sockets = Vec::new();
        for last in 2..=5u8 {
            match UdpSocket::bind((Ipv4Addr::new(127, 0, 0, last), DISCOVERY_PORT)).await {
                Ok(socket) => sockets.push(socket),
                Err(_) => return,
            }
        }
        let targets: Vec<Ipv4Addr> = (2..=5u8).map(|l| Ipv4Addr::new(127, 0, 0, l)).collect();
        let arrivals = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        for socket in sockets {
            let arrivals = std::sync::Arc::clone(&arrivals);
            tokio::spawn(async move {
                let mut buf = [0u8; 16];
                if socket.recv_from(&mut buf).await.is_ok() {
                    arrivals.lock().unwrap().push(tokio::time::Instant::now());
                }
            });
        }

        discover_within(&[], &targets, &fast_schedule()).await;

        let mut times = arrivals.lock().unwrap().clone();
        times.sort();
        assert_eq!(times.len(), 4);
        // Three gaps of 40 ms; allow for a coarse timer.
        assert!(
            times[3] - times[0] >= Duration::from_millis(80),
            "{times:?}"
        );
    }

    /// A device whose first answer got lost is found by the repeat round.
    #[tokio::test]
    async fn a_lost_answer_is_caught_by_the_repeat_round() {
        let Ok(device_socket) = UdpSocket::bind(("127.0.0.6", DISCOVERY_PORT)).await else {
            return;
        };
        let answer = packet(2, 6, &[tlv(0x01, &MAC), tlv(0x15, b"USW-Flex-Mini")]);
        tokio::spawn(async move {
            let mut buf = [0u8; 64];
            let mut received = 0;
            while let Ok((_, from)) = device_socket.recv_from(&mut buf).await {
                received += 1;
                // The paced round's two probes go unanswered.
                if received > 2 {
                    let _ = device_socket.send_to(&answer, from).await;
                }
            }
        });

        let devices = discover_within(&[], &[Ipv4Addr::new(127, 0, 0, 6)], &fast_schedule()).await;

        assert_eq!(devices.len(), 1, "{devices:?}");
        assert_eq!(devices[0].model.as_deref(), Some("USW-Flex-Mini"));
    }
}
