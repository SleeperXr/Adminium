//! # Typed IPv4 Input for the IP Profile Commands
//!
//! Addresses and masks arrive from the frontend as free text and end up in
//! elevated PowerShell scripts (`New-NetIPAddress`, `Set-DnsClientServerAddress`).
//! Parsing them during deserialization means the script builders in
//! [`super::profiles`] only ever see well-formed values: a bypassed frontend
//! check or a hand-edited profile can no longer smuggle script text into
//! `-IPAddress` or `-PrefixLength`.

use serde::{de, Deserialize, Deserializer, Serializer};
use std::fmt;
use std::net::Ipv4Addr;

/// IPv4 prefix length (0–32), accepted as `24`, `/24` or `255.255.255.0`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PrefixLength(u8);

impl PrefixLength {
    /// Parses a prefix or a dotted mask.
    ///
    /// Non-contiguous masks such as `255.0.255.0` are rejected. The previous
    /// `mask_to_prefix` counted their leading ones and silently applied /8,
    /// and passed anything that was not a dotted mask through unchanged, which
    /// then landed unquoted after `-PrefixLength`.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let text = raw.trim();
        let text = text.strip_prefix('/').unwrap_or(text);
        let prefix = if text.contains('.') {
            text.parse::<Ipv4Addr>().ok().and_then(|mask| {
                let bits = u32::from(mask);
                let ones = bits.leading_ones();
                // Contiguous: nothing may remain once the leading ones are shifted out.
                (bits.checked_shl(ones).unwrap_or(0) == 0).then_some(ones as u8)
            })
        } else {
            text.parse::<u8>().ok().filter(|&prefix| prefix <= 32)
        };
        prefix
            .map(Self)
            .ok_or_else(|| format!("Ungültige Subnetzmaske: {}", raw.trim()))
    }

    /// The network mask as a 32-bit value, e.g. `0xFFFF_FF00` for /24.
    pub fn mask_bits(self) -> u32 {
        u32::MAX.checked_shl(32 - self.0 as u32).unwrap_or(0)
    }
}

impl fmt::Display for PrefixLength {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl<'de> Deserialize<'de> for PrefixLength {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).map_err(de::Error::custom)
    }
}

/// Parses an IPv4 address, with the error worded for the UI.
pub fn parse_ipv4(raw: &str) -> Result<Ipv4Addr, String> {
    raw.trim()
        .parse()
        .map_err(|_| format!("Ungültige IPv4-Adresse: {}", raw.trim()))
}

/// `#[serde(with)]` adapter for optional address fields. The frontend sends
/// `""` for a field that is not set (DHCP profiles, no gateway, no second DNS).
pub mod optional_ipv4 {
    use super::*;

    pub fn serialize<S: Serializer>(
        value: &Option<Ipv4Addr>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(ip) => serializer.collect_str(ip),
            None => serializer.serialize_str(""),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<Ipv4Addr>, D::Error> {
        non_empty(deserializer)?
            .map(|text| parse_ipv4(&text).map_err(de::Error::custom))
            .transpose()
    }
}

/// `#[serde(with)]` adapter for optional subnet masks, see [`optional_ipv4`].
pub mod optional_prefix {
    use super::*;

    pub fn serialize<S: Serializer>(
        value: &Option<PrefixLength>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(prefix) => serializer.collect_str(prefix),
            None => serializer.serialize_str(""),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<PrefixLength>, D::Error> {
        non_empty(deserializer)?
            .map(|text| PrefixLength::parse(&text).map_err(de::Error::custom))
            .transpose()
    }
}

/// Reads an optional string field, treating `null`, `""` and whitespace as unset.
fn non_empty<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    let raw = Option::<String>::deserialize(deserializer)?;
    Ok(raw.filter(|text| !text.trim().is_empty()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::types::IpProfile;
    use serde_json::json;

    fn static_profile_json(ip: &str, mask: &str) -> serde_json::Value {
        json!({
            "name": "Test",
            "dhcp": false,
            "alias_only": false,
            "ip": ip,
            "subnetmask": mask,
            "gateway": "10.0.0.1",
            "dns1": "1.1.1.1",
            "dns2": "",
            "extra_ips": [{ "ip": "10.0.0.51", "mask": "24" }]
        })
    }

    #[test]
    fn prefix_accepts_bare_slash_and_dotted_forms() {
        for (raw, expected) in [
            ("24", 24),
            ("/24", 24),
            (" 16 ", 16),
            ("0", 0),
            ("32", 32),
            ("255.255.255.0", 24),
            ("255.255.254.0", 23),
            ("255.255.255.255", 32),
            ("0.0.0.0", 0),
        ] {
            assert_eq!(
                PrefixLength::parse(raw),
                Ok(PrefixLength(expected)),
                "{raw}"
            );
        }
    }

    #[test]
    fn prefix_rejects_out_of_range_non_contiguous_and_script_text() {
        for raw in [
            "",
            "33",
            "-1",
            "abc",
            "255.0.255.0",
            "255.255.255.1",
            "24; Stop-Computer",
            "24 -DefaultGateway 10.6.6.6",
        ] {
            assert!(
                PrefixLength::parse(raw).is_err(),
                "{raw:?} should be rejected"
            );
        }
    }

    #[test]
    fn dhcp_profile_with_empty_fields_has_no_addresses() {
        let profile: IpProfile = serde_json::from_value(json!({
            "name": "DHCP",
            "dhcp": true,
            "alias_only": false,
            "ip": "",
            "subnetmask": "",
            "gateway": "",
            "dns1": "",
            "dns2": "",
            "extra_ips": []
        }))
        .unwrap();

        assert_eq!(profile.ip, None);
        assert_eq!(profile.subnetmask, None);
        assert_eq!(profile.gateway, None);
        assert_eq!(profile.dns1, None);
    }

    #[test]
    fn static_profile_fields_are_parsed() {
        let profile: IpProfile =
            serde_json::from_value(static_profile_json("10.0.0.50", "255.255.255.0")).unwrap();

        assert_eq!(profile.ip, Some(Ipv4Addr::new(10, 0, 0, 50)));
        assert_eq!(profile.subnetmask, Some(PrefixLength(24)));
        assert_eq!(profile.dns2, None);
        assert_eq!(profile.extra_ips[0].mask, Some(PrefixLength(24)));
    }

    #[test]
    fn script_text_in_address_or_mask_is_rejected() {
        let err = serde_json::from_value::<IpProfile>(static_profile_json(
            "10.0.0.5'; Stop-Computer; '",
            "24",
        ))
        .unwrap_err();
        assert!(err.to_string().contains("Ungültige IPv4-Adresse"), "{err}");

        let err = serde_json::from_value::<IpProfile>(static_profile_json(
            "10.0.0.5",
            "24; Stop-Computer",
        ))
        .unwrap_err();
        assert!(err.to_string().contains("Ungültige Subnetzmaske"), "{err}");
    }
}
