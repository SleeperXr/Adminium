//! # ARP Probe for the Subnet Scanner
//!
//! Asks the local segment for a host's MAC address with `SendARP`. A host on
//! the same subnet has to answer ARP to communicate at all, so this finds the
//! Windows PCs whose firewall drops ICMP echo (the default for the "Public"
//! profile) and phones in WLAN power save. Both were missed by the
//! ping-only sweep. Angry IP Scanner relies on the same idea with its ARP
//! pinger/MAC fetcher.
//!
//! `SendARP` is only asked about addresses inside one of this machine's own
//! IPv4 subnets: for a routed address there is no ARP answer from the host,
//! only at best the gateway's.

use super::scanner::is_valid_mac;
use super::snapshot::AdapterSnapshot;
use std::net::Ipv4Addr;

/// The IPv4 networks this machine is directly attached to.
#[derive(Debug, Default, Clone)]
pub struct LocalSubnets(Vec<(u32, u32)>);

impl LocalSubnets {
    /// Collects every usable IPv4 network from the adapter snapshot. Loopback,
    /// APIPA and host routes (/32) are left out: none of them has neighbours
    /// worth asking.
    pub fn from_snapshot(adapters: &[AdapterSnapshot]) -> Self {
        let mut nets = Vec::new();
        for adapter in adapters {
            for addr in &adapter.addresses {
                let Ok(ip) = addr.ip.parse::<Ipv4Addr>() else {
                    continue;
                };
                if ip.is_loopback() || ip.is_link_local() || addr.prefix == 0 || addr.prefix >= 32 {
                    continue;
                }
                let mask = !0u32 << (32 - u32::from(addr.prefix));
                let net = (u32::from(ip) & mask, mask);
                if !nets.contains(&net) {
                    nets.push(net);
                }
            }
        }
        Self(nets)
    }

    pub fn contains(&self, ip: Ipv4Addr) -> bool {
        let value = u32::from(ip);
        self.0.iter().any(|&(net, mask)| value & mask == net)
    }
}

/// Formats raw hardware address bytes the way the ARP parsers do (`AA:BB:..`).
pub fn format_mac_bytes(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{:02X}", b))
        .collect::<Vec<_>>()
        .join(":")
}

#[cfg(target_os = "windows")]
#[link(name = "iphlpapi")]
extern "system" {
    fn SendARP(dest_ip: u32, src_ip: u32, mac_addr: *mut u32, phy_addr_len: *mut u32) -> u32;
}

/// Resolves the MAC address of a host on a local subnet. Blocks for up to
/// roughly a second when nobody answers, so call it from `spawn_blocking`.
#[cfg(target_os = "windows")]
pub fn send_arp(ip: Ipv4Addr) -> Option<String> {
    let mut mac = [0u32; 2];
    let mut len: u32 = 8;
    let dest = u32::from_ne_bytes(ip.octets());
    // Safety: `mac` is an 8-byte buffer and `len` tells SendARP its size.
    let ret = unsafe { SendARP(dest, 0, mac.as_mut_ptr(), &mut len) };
    if ret != 0 || len < 6 {
        return None;
    }
    let mut bytes = [0u8; 8];
    bytes[..4].copy_from_slice(&mac[0].to_ne_bytes());
    bytes[4..].copy_from_slice(&mac[1].to_ne_bytes());
    let formatted = format_mac_bytes(&bytes[..6]);
    is_valid_mac(&formatted).then_some(formatted)
}

#[cfg(not(target_os = "windows"))]
pub fn send_arp(_ip: Ipv4Addr) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::snapshot::SnapshotAddress;

    fn adapter(addresses: &[(&str, u8)]) -> AdapterSnapshot {
        AdapterSnapshot {
            name: "LAN".to_string(),
            description: String::new(),
            index: 1,
            status: "Up".to_string(),
            dhcp_enabled: true,
            ip: String::new(),
            netmask: String::new(),
            addresses: addresses
                .iter()
                .map(|&(ip, prefix)| SnapshotAddress {
                    ip: ip.to_string(),
                    prefix,
                    netmask: String::new(),
                    skip_as_source: false,
                })
                .collect(),
            gateway: String::new(),
            dns_servers: vec![],
            mac: String::new(),
            speed: String::new(),
        }
    }

    #[test]
    fn local_subnets_cover_every_address_of_every_adapter() {
        let subnets = LocalSubnets::from_snapshot(&[
            adapter(&[("192.168.1.50", 24), ("10.10.0.5", 16)]),
            adapter(&[("172.16.4.1", 22)]),
        ]);
        assert!(subnets.contains("192.168.1.200".parse().unwrap()));
        assert!(subnets.contains("10.10.255.1".parse().unwrap()));
        assert!(subnets.contains("172.16.7.254".parse().unwrap()));
        assert!(!subnets.contains("172.16.8.1".parse().unwrap()));
        assert!(!subnets.contains("8.8.8.8".parse().unwrap()));
    }

    #[test]
    fn local_subnets_skip_loopback_apipa_and_host_routes() {
        let subnets = LocalSubnets::from_snapshot(&[adapter(&[
            ("127.0.0.1", 8),
            ("169.254.10.20", 16),
            ("100.64.1.2", 32),
        ])]);
        assert!(!subnets.contains("127.0.0.5".parse().unwrap()));
        assert!(!subnets.contains("169.254.1.1".parse().unwrap()));
        assert!(!subnets.contains("100.64.1.2".parse().unwrap()));
    }

    #[test]
    fn mac_bytes_are_formatted_like_the_arp_table() {
        assert_eq!(
            format_mac_bytes(&[0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]),
            "00:1A:2B:3C:4D:5E"
        );
    }
}
