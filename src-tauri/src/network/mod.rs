pub mod adapter_admin;
pub mod arp;
pub mod dns_security;
pub mod host_interaction;
pub mod interface;
pub mod ip_input;
pub mod names;
pub mod network_share;
pub mod ping_traceroute;
pub mod profile_log;
pub mod profiles;
pub mod scanner;
pub mod smb_diagnostics;
pub mod snapshot;
pub mod types;
pub mod vendor;
pub mod widget_shortcuts;
pub mod winmtr;

pub use dns_security::*;
pub use interface::*;
pub use ping_traceroute::*;
pub use scanner::*;
pub use smb_diagnostics::*;
pub use types::*;
pub use vendor::*;
pub use winmtr::*;

#[cfg(test)]
mod tests {
    use super::ip_input::PrefixLength;
    use super::*;
    use std::collections::HashMap;
    use std::net::Ipv4Addr;

    #[test]
    fn test_host_info_serialization() {
        let host = HostInfo {
            ip: "192.168.1.1".to_string(),
            hostname: "router.local".to_string(),
            mac: "00:11:22:33:44:55".to_string(),
            status: "Online".to_string(),
            ports: vec!["80".to_string(), "443".to_string()],
            vendor: "Vendor Ltd".to_string(),
            ..Default::default()
        };

        let json = serde_json::to_string(&host).unwrap();
        assert!(json.contains("192.168.1.1"));
        assert!(json.contains("router.local"));
        // Absent name sources stay out of the payload.
        assert!(!json.contains("netbios_name"));

        let named = HostInfo {
            netbios_name: Some("HOMENAS".to_string()),
            rtt_ms: Some(3),
            ..host
        };
        let json = serde_json::to_string(&named).unwrap();
        assert!(json.contains("\"netbios_name\":\"HOMENAS\""));
        assert!(json.contains("\"rtt_ms\":3"));
    }

    #[test]
    fn test_ip_profile_serialization() {
        let profile = IpProfile {
            name: Some("Static Office".to_string()),
            dhcp: false,
            alias_only: false,
            ip: Some(Ipv4Addr::new(10, 0, 0, 50)),
            subnetmask: Some(PrefixLength::parse("255.255.255.0").unwrap()),
            gateway: Some(Ipv4Addr::new(10, 0, 0, 1)),
            dns1: Some(Ipv4Addr::new(1, 1, 1, 1)),
            dns2: None,
            extra_ips: vec![ExtraIp {
                ip: Some(Ipv4Addr::new(10, 0, 0, 51)),
                mask: Some(PrefixLength::parse("24").unwrap()),
            }],
        };

        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("Static Office"));
        assert!(json.contains("\"ip\":\"10.0.0.51\""));
        // An unset field keeps the frontend's wire format: an empty string.
        assert!(json.contains("\"dns2\":\"\""));
    }

    #[test]
    fn test_parse_target_single_ip() {
        let ips = parse_target("192.168.1.100").unwrap();
        assert_eq!(ips, vec!["192.168.1.100"]);
    }

    #[test]
    fn test_parse_target_octet_range() {
        let ips = parse_target("192.168.1.1-5").unwrap();
        assert_eq!(
            ips,
            vec![
                "192.168.1.1",
                "192.168.1.2",
                "192.168.1.3",
                "192.168.1.4",
                "192.168.1.5"
            ]
        );
    }

    #[test]
    fn test_parse_target_full_ip_range() {
        let ips = parse_target("10.0.0.1 - 10.0.0.3").unwrap();
        assert_eq!(ips, vec!["10.0.0.1", "10.0.0.2", "10.0.0.3"]);
    }

    #[test]
    fn test_parse_target_cidr_subnet() {
        let ips = parse_target("192.168.1.0/29").unwrap();
        assert_eq!(ips.len(), 6);
        assert_eq!(ips[0], "192.168.1.1");
        assert_eq!(ips[5], "192.168.1.6");
    }

    #[test]
    fn test_parse_target_invalid_inputs() {
        assert!(parse_target("192.168.1.10-5").is_err());
        assert!(parse_target("invalid_ip").is_err());
        assert!(parse_target("192.168.1.0/12").is_err());
    }

    #[test]
    fn test_oui_cache_key_formatting() {
        let mut cache = HashMap::new();
        cache.insert("00:1A:2B".to_string(), "Cisco Systems".to_string());

        let mac = "00-1A-2B-3C-4D-5E";
        let prefix = mac.replace('-', ":")[0..8].to_uppercase();
        assert_eq!(cache.get(&prefix).unwrap(), "Cisco Systems");
    }

    #[test]
    fn test_guess_vendor_static_map() {
        assert_eq!(guess_vendor("00:50:56:12:34:56"), "VMware");
        assert_eq!(guess_vendor("00:15:5D:AA:BB:CC"), "Hyper-V");
        assert_eq!(guess_vendor("B8:27:EB:11:22:33"), "Raspberry Pi");
        assert_eq!(guess_vendor("E4:5F:01:00:11:22"), "Raspberry Pi");
        assert_eq!(guess_vendor("00:11:32:AA:BB:CC"), "Synology");
        assert_eq!(guess_vendor("00:08:9B:DD:EE:FF"), "QNAP");
        assert_eq!(guess_vendor("00:0C:29:12:34:56"), "VMware");
        assert_eq!(guess_vendor("0C:00:00:DD:EE:FF"), "");
        assert_eq!(
            guess_vendor("AA:BB:CC:DD:EE:FF"),
            "Private MAC (zufällig/virtuell)"
        );
    }

    #[test]
    fn test_get_port_name_well_known() {
        assert_eq!(get_port_name(21), "21 (FTP)");
        assert_eq!(get_port_name(22), "22 (SSH)");
        assert_eq!(get_port_name(80), "80 (HTTP)");
        assert_eq!(get_port_name(443), "443 (HTTPS)");
        assert_eq!(get_port_name(3389), "3389 (RDP)");
        assert_eq!(get_port_name(445), "445 (SMB)");
        assert_eq!(get_port_name(9999), "9999 (Unknown)");
    }

    #[test]
    fn test_parse_ping_a_stdout() {
        let stdout_sample = "Pinging host.local [192.168.1.1] with 32 bytes of data:\nReply from 192.168.1.1: bytes=32 time=1ms TTL=64";
        assert_eq!(
            parse_ping_a_stdout(stdout_sample, "192.168.1.1"),
            Some("host.local".to_string())
        );

        let stdout_ip_fallback = "Pinging 192.168.1.1 with 32 bytes of data:\nReply from 192.168.1.1: bytes=32 time=1ms TTL=64";
        assert_eq!(parse_ping_a_stdout(stdout_ip_fallback, "192.168.1.1"), None);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_reverse_dns_win32_invalid_ip() {
        assert_eq!(reverse_dns_win32("invalid-ip"), None);
        assert_eq!(reverse_dns_win32("999.999.999.999"), None);
    }
}
