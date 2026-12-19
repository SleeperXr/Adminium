//! # Host Name Resolution for the Subnet Scanner
//!
//! Asks each live host for its name over three independent channels, all in
//! parallel and each with its own short timeout:
//!
//! - **NetBIOS node status** (UDP 137, RFC 1002): the machine's own name and
//!   workgroup. Answered by Windows PCs, Samba (NAS, Unraid) and many printers.
//! - **DNS PTR** at the DNS servers of our own adapters: the FQDN the network
//!   registered for the address.
//! - **mDNS PTR** sent unicast to the host itself (UDP 5353, RFC 6762 §6.7):
//!   Linux/avahi, Apple devices, Home Assistant, TVs.
//!
//! This replaces `getnameinfo` + `ping -a` for the sweep. Both block a thread
//! and walk DNS and NetBIOS one after the other, so under 128 parallel lookups
//! the 500 ms cap cut most of them off: on a /24 with 48 hosts only 12 got a
//! name, where Advanced IP Scanner showed one for every host. Preferring the
//! NetBIOS name matches what that tool displays.

use std::net::{Ipv4Addr, SocketAddr};
use std::time::Duration;
use tokio::net::UdpSocket;

/// Names collected for one host. Empty sources stay `None`.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct HostNames {
    pub netbios: Option<String>,
    pub workgroup: Option<String>,
    pub dns: Option<String>,
    pub mdns: Option<String>,
}

impl HostNames {
    /// The name to show first: what the machine calls itself, then what DNS
    /// says, then what it announces via mDNS.
    pub fn best(&self) -> Option<&str> {
        match (&self.netbios, &self.mdns) {
            // NetBIOS names are upper case by protocol; mDNS keeps the casing
            // the owner typed ("HomeNas" rather than "HOMENAS").
            (Some(nb), Some(md)) if nb.eq_ignore_ascii_case(md) => Some(md),
            _ => self
                .netbios
                .as_deref()
                .or(self.dns.as_deref())
                .or(self.mdns.as_deref()),
        }
    }
}

const NETBIOS_TIMEOUT: Duration = Duration::from_millis(900);
const DNS_TIMEOUT: Duration = Duration::from_millis(1200);
const MDNS_TIMEOUT: Duration = Duration::from_millis(900);

pub async fn resolve_names(ip: Ipv4Addr, dns_servers: &[Ipv4Addr]) -> HostNames {
    let (netbios, dns, mdns) = tokio::join!(
        netbios_node_status(ip),
        dns_ptr_any(ip, dns_servers),
        dns_ptr(ip, SocketAddr::from((ip, 5353)), false, MDNS_TIMEOUT),
    );
    let (netbios, workgroup) = netbios.unwrap_or_default();
    HostNames {
        netbios,
        workgroup,
        dns,
        mdns: mdns.map(|name| strip_suffix_ci(&name, ".local").to_string()),
    }
}

fn strip_suffix_ci<'a>(name: &'a str, suffix: &str) -> &'a str {
    if name.len() > suffix.len() && name[name.len() - suffix.len()..].eq_ignore_ascii_case(suffix) {
        &name[..name.len() - suffix.len()]
    } else {
        name
    }
}

async fn exchange(target: SocketAddr, request: &[u8], timeout: Duration) -> Option<Vec<u8>> {
    let socket = UdpSocket::bind(("0.0.0.0", 0)).await.ok()?;
    socket.send_to(request, target).await.ok()?;
    let mut buf = vec![0u8; 1500];
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        let (len, from) = tokio::time::timeout_at(deadline, socket.recv_from(&mut buf))
            .await
            .ok()?
            .ok()?;
        // Only the host we asked may answer; anything else is a stray packet.
        if from.ip() == target.ip() && len >= 12 && buf[..2] == request[..2] {
            buf.truncate(len);
            return Some(buf);
        }
    }
}

fn transaction_id(ip: Ipv4Addr, salt: u16) -> [u8; 2] {
    let o = ip.octets();
    (u16::from_be_bytes([o[2], o[3]]) ^ salt).to_be_bytes()
}

// --- NetBIOS -----------------------------------------------------------------

/// Node status request for the wildcard name `*` (RFC 1002, 4.2.17).
pub fn build_netbios_status_request(id: [u8; 2]) -> Vec<u8> {
    let mut packet = Vec::with_capacity(50);
    packet.extend_from_slice(&id);
    packet.extend_from_slice(&[0x00, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]);
    packet.push(0x20);
    // "*" followed by 15 NUL bytes, first-level encoded: each nibble + 'A'.
    let mut name = [0u8; 16];
    name[0] = b'*';
    for byte in name {
        packet.push(b'A' + (byte >> 4));
        packet.push(b'A' + (byte & 0x0F));
    }
    packet.push(0x00);
    packet.extend_from_slice(&[0x00, 0x21, 0x00, 0x01]); // NBSTAT, IN
    packet
}

/// Returns `(workstation name, workgroup/domain)` from a node status reply.
pub fn parse_netbios_status_response(msg: &[u8]) -> Option<(Option<String>, Option<String>)> {
    let answers = u16::from_be_bytes([*msg.get(6)?, *msg.get(7)?]);
    if answers == 0 {
        return None;
    }
    let after_name = skip_name(msg, 12)?;
    // type(2) class(2) ttl(4) rdlength(2)
    let mut pos = after_name + 10;
    let count = *msg.get(pos)? as usize;
    pos += 1;

    let mut workstation = None;
    let mut group = None;
    for _ in 0..count {
        let entry = msg.get(pos..pos + 18)?;
        pos += 18;
        let name = String::from_utf8_lossy(&entry[..15]).trim().to_string();
        let suffix = entry[15];
        let is_group = entry[16] & 0x80 != 0;
        if name.is_empty() || suffix != 0x00 {
            continue;
        }
        if is_group {
            group.get_or_insert(name);
        } else {
            workstation.get_or_insert(name);
        }
    }
    if workstation.is_none() && group.is_none() {
        return None;
    }
    Some((workstation, group))
}

async fn netbios_node_status(ip: Ipv4Addr) -> Option<(Option<String>, Option<String>)> {
    let request = build_netbios_status_request(transaction_id(ip, 0x4E42));
    let reply = exchange(SocketAddr::from((ip, 137)), &request, NETBIOS_TIMEOUT).await?;
    parse_netbios_status_response(&reply)
}

// --- DNS / mDNS ----------------------------------------------------------------

pub fn reverse_name(ip: Ipv4Addr) -> String {
    let o = ip.octets();
    format!("{}.{}.{}.{}.in-addr.arpa", o[3], o[2], o[1], o[0])
}

/// A PTR question; `recursive` sets RD for a normal resolver, mDNS wants none.
pub fn build_ptr_query(id: [u8; 2], ip: Ipv4Addr, recursive: bool) -> Vec<u8> {
    let mut packet = Vec::with_capacity(64);
    packet.extend_from_slice(&id);
    packet.extend_from_slice(&[if recursive { 0x01 } else { 0x00 }, 0x00]);
    packet.extend_from_slice(&[0x00, 0x01, 0, 0, 0, 0, 0, 0]);
    for label in reverse_name(ip).split('.') {
        packet.push(label.len() as u8);
        packet.extend_from_slice(label.as_bytes());
    }
    packet.push(0x00);
    packet.extend_from_slice(&[0x00, 0x0C, 0x00, 0x01]); // PTR, IN
    packet
}

/// Skips an encoded name (labels or a compression pointer) at `pos`.
fn skip_name(msg: &[u8], mut pos: usize) -> Option<usize> {
    loop {
        let len = *msg.get(pos)?;
        if len == 0 {
            return Some(pos + 1);
        }
        if len & 0xC0 == 0xC0 {
            return Some(pos + 2);
        }
        pos += 1 + len as usize;
    }
}

/// Reads a possibly compressed name starting at `pos`.
fn read_name(msg: &[u8], mut pos: usize) -> Option<String> {
    let mut labels: Vec<String> = Vec::new();
    for _ in 0..64 {
        let len = *msg.get(pos)?;
        if len == 0 {
            return Some(labels.join("."));
        }
        if len & 0xC0 == 0xC0 {
            pos = (((len & 0x3F) as usize) << 8) | *msg.get(pos + 1)? as usize;
            continue;
        }
        let label = msg.get(pos + 1..pos + 1 + len as usize)?;
        labels.push(String::from_utf8_lossy(label).to_string());
        pos += 1 + len as usize;
    }
    None
}

/// The first PTR target in a DNS reply, without the trailing dot.
pub fn parse_ptr_response(msg: &[u8]) -> Option<String> {
    let rcode = msg.get(3)? & 0x0F;
    if rcode != 0 {
        return None;
    }
    let questions = u16::from_be_bytes([*msg.get(4)?, *msg.get(5)?]);
    let answers = u16::from_be_bytes([*msg.get(6)?, *msg.get(7)?]);
    let mut pos = 12;
    for _ in 0..questions {
        pos = skip_name(msg, pos)? + 4;
    }
    for _ in 0..answers {
        pos = skip_name(msg, pos)?;
        let rtype = u16::from_be_bytes([*msg.get(pos)?, *msg.get(pos + 1)?]);
        let rdlen = u16::from_be_bytes([*msg.get(pos + 8)?, *msg.get(pos + 9)?]) as usize;
        let rdata = pos + 10;
        if rtype == 12 {
            let name = read_name(msg, rdata)?;
            let name = name.trim_end_matches('.').trim().to_string();
            if !name.is_empty() {
                return Some(name);
            }
        }
        pos = rdata + rdlen;
    }
    None
}

async fn dns_ptr(
    ip: Ipv4Addr,
    server: SocketAddr,
    recursive: bool,
    timeout: Duration,
) -> Option<String> {
    let request = build_ptr_query(transaction_id(ip, 0x444E), ip, recursive);
    let reply = exchange(server, &request, timeout).await?;
    parse_ptr_response(&reply)
}

/// Asks the first two DNS servers at once and takes the first answer.
async fn dns_ptr_any(ip: Ipv4Addr, servers: &[Ipv4Addr]) -> Option<String> {
    match servers {
        [] => None,
        [only] => dns_ptr(ip, SocketAddr::from((*only, 53)), true, DNS_TIMEOUT).await,
        [first, second, ..] => {
            let (a, b) = tokio::join!(
                dns_ptr(ip, SocketAddr::from((*first, 53)), true, DNS_TIMEOUT),
                dns_ptr(ip, SocketAddr::from((*second, 53)), true, DNS_TIMEOUT),
            );
            a.or(b)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode_netbios_entry(name: &str, suffix: u8, group: bool) -> Vec<u8> {
        let mut entry = format!("{:<15}", name).into_bytes();
        entry.push(suffix);
        entry.extend_from_slice(&[if group { 0x84 } else { 0x04 }, 0x00]);
        entry
    }

    fn netbios_reply(entries: &[Vec<u8>]) -> Vec<u8> {
        let request = build_netbios_status_request([0x12, 0x34]);
        let mut reply = request[..12].to_vec();
        reply[2] = 0x84;
        reply[5] = 0x00; // no question
        reply[7] = 0x01; // one answer
        reply.extend_from_slice(&request[12..12 + 34]); // RR name
        reply.extend_from_slice(&[0x00, 0x21, 0x00, 0x01, 0, 0, 0, 0]);
        let rdata_len = 1 + entries.len() * 18 + 6;
        reply.extend_from_slice(&(rdata_len as u16).to_be_bytes());
        reply.push(entries.len() as u8);
        for entry in entries {
            reply.extend_from_slice(entry);
        }
        reply.extend_from_slice(&[0x00; 6]); // unit id
        reply
    }

    #[test]
    fn netbios_request_encodes_the_wildcard_name() {
        let packet = build_netbios_status_request([0xAB, 0xCD]);
        assert_eq!(packet.len(), 50);
        assert_eq!(&packet[13..15], b"CK");
        assert!(packet[15..45].iter().all(|&b| b == b'A'));
        assert_eq!(&packet[46..], &[0x00, 0x21, 0x00, 0x01]);
    }

    #[test]
    fn netbios_reply_yields_workstation_and_workgroup() {
        let reply = netbios_reply(&[
            encode_netbios_entry("HOMENAS", 0x00, false),
            encode_netbios_entry("HOMENAS", 0x20, false),
            encode_netbios_entry("WORKGROUP", 0x00, true),
        ]);
        assert_eq!(
            parse_netbios_status_response(&reply),
            Some((Some("HOMENAS".to_string()), Some("WORKGROUP".to_string())))
        );
    }

    #[test]
    fn netbios_reply_without_entries_is_ignored() {
        assert_eq!(parse_netbios_status_response(&netbios_reply(&[])), None);
        assert_eq!(parse_netbios_status_response(&[0u8; 5]), None);
    }

    #[test]
    fn ptr_query_asks_for_the_reverse_name() {
        let ip = Ipv4Addr::new(192, 168, 100, 2);
        assert_eq!(reverse_name(ip), "2.100.168.192.in-addr.arpa");
        let packet = build_ptr_query([1, 2], ip, true);
        assert_eq!(packet[2], 0x01);
        assert_eq!(&packet[packet.len() - 4..], &[0x00, 0x0C, 0x00, 0x01]);
        assert_eq!(build_ptr_query([1, 2], ip, false)[2], 0x00);
    }

    #[test]
    fn ptr_reply_with_compressed_name_is_decoded() {
        let ip = Ipv4Addr::new(192, 168, 100, 2);
        let mut reply = build_ptr_query([7, 7], ip, true);
        reply[2] = 0x81;
        reply[3] = 0x80;
        reply[7] = 0x01;
        // Answer: pointer to the question name, PTR IN, ttl, rdata.
        reply.extend_from_slice(&[0xC0, 0x0C, 0x00, 0x0C, 0x00, 0x01, 0, 0, 0x0E, 0x10]);
        let mut rdata = Vec::new();
        for label in ["pve2", "example", "lan"] {
            rdata.push(label.len() as u8);
            rdata.extend_from_slice(label.as_bytes());
        }
        rdata.push(0);
        reply.extend_from_slice(&(rdata.len() as u16).to_be_bytes());
        reply.extend_from_slice(&rdata);
        assert_eq!(
            parse_ptr_response(&reply),
            Some("pve2.example.lan".to_string())
        );
    }

    #[test]
    fn ptr_reply_with_error_code_yields_nothing() {
        let mut reply = build_ptr_query([7, 7], Ipv4Addr::new(10, 0, 0, 1), true);
        reply[3] = 0x83; // NXDOMAIN
        assert_eq!(parse_ptr_response(&reply), None);
    }

    #[test]
    fn best_name_prefers_netbios_then_dns_then_mdns() {
        let mut names = HostNames {
            mdns: Some("homeassistant".into()),
            ..Default::default()
        };
        assert_eq!(names.best(), Some("homeassistant"));
        names.dns = Some("ha.example.com".into());
        assert_eq!(names.best(), Some("ha.example.com"));
        names.netbios = Some("HA".into());
        assert_eq!(names.best(), Some("HA"));
        names.netbios = Some("HOMEASSISTANT".into());
        assert_eq!(names.best(), Some("homeassistant"));
        assert_eq!(strip_suffix_ci("Kitchen.LOCAL", ".local"), "Kitchen");
    }
}
