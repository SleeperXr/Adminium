//! # USB Devices & Peripheral Discovery

use super::cache::TimedCache;
use super::powershell::run_powershell;
use super::types::UsbDevice;
use std::time::Duration;

static USB_DEVICES_CACHE: TimedCache<Vec<UsbDevice>> = TimedCache::new(Duration::from_secs(60));

fn get_cached_usb_devices() -> Option<Vec<UsbDevice>> {
    USB_DEVICES_CACHE.get()
}

fn set_cached_usb_devices(devices: Vec<UsbDevice>) {
    USB_DEVICES_CACHE.set(devices);
}

fn parse_usb_devices_json(json_str: &str) -> Result<Vec<UsbDevice>, String> {
    if json_str.is_empty() || json_str == "null" {
        return Ok(Vec::new());
    }

    if json_str.starts_with('{') {
        let single: UsbDevice = serde_json::from_str(json_str)
            .map_err(|e| format!("Failed to parse single USB JSON: {}, Raw: {}", e, json_str))?;
        Ok(vec![single])
    } else {
        serde_json::from_str(json_str)
            .map_err(|e| format!("Failed to parse USB array JSON: {}, Raw: {}", e, json_str))
    }
}

pub async fn get_usb_devices(force: Option<bool>) -> Result<Vec<UsbDevice>, String> {
    let bypass_cache = force.unwrap_or(false);
    if !bypass_cache {
        if let Some(cached) = get_cached_usb_devices() {
            return Ok(cached);
        }
    }

    let script = include_str!("../scripts/get_usb_devices.ps1");
    let json_str = run_powershell(script).await?;
    let devices = parse_usb_devices_json(&json_str)?;

    set_cached_usb_devices(devices.clone());
    Ok(devices)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_usb_devices_json_empty() {
        assert_eq!(parse_usb_devices_json("").unwrap().len(), 0);
        assert_eq!(parse_usb_devices_json("null").unwrap().len(), 0);
    }

    #[test]
    fn test_parse_usb_devices_json_single() {
        let json = r#"{"name":"USB Flash Drive","category":"Storage","type":"USB 3.0","manufacturer":"SanDisk","speed":"5 Gbps"}"#;
        let devices = parse_usb_devices_json(json).unwrap();
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].name, "USB Flash Drive");
        assert_eq!(devices[0].category, "Storage");
    }

    #[test]
    fn test_parse_usb_devices_json_array() {
        let json = r#"[{"name":"USB Mouse","category":"HID","type":"USB 2.0","manufacturer":"Logitech","speed":"480 Mbps"}]"#;
        let devices = parse_usb_devices_json(json).unwrap();
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].name, "USB Mouse");
        assert_eq!(devices[0].manufacturer, "Logitech");
    }
}
