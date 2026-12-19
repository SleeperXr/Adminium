use std::collections::HashMap;
use std::time::Duration;

const OUI_MAP: &[(&str, &str)] = &[
    ("00000C", "Cisco"),
    ("000142", "Cisco"),
    ("000CCE", "Cisco"),
    ("001EC9", "Cisco"),
    ("000569", "VMware"),
    ("000C29", "VMware"),
    ("005056", "VMware"),
    ("080027", "VirtualBox"),
    ("000D3A", "Microsoft"),
    ("001DD8", "Microsoft"),
    ("00155D", "Hyper-V"),
    ("001422", "Dell"),
    ("001D09", "Dell"),
    ("002170", "Dell"),
    ("0026B9", "Dell"),
    ("F8BC12", "Dell"),
    ("000F61", "HP"),
    ("001083", "HP"),
    ("0017A4", "HP"),
    ("001F29", "HP"),
    ("2C2172", "HP"),
    ("D8CB8A", "HP"),
    ("001132", "Synology"),
    ("00089B", "QNAP"),
    ("001E8C", "Sophos"),
    ("001A8C", "Sophos"),
    ("000413", "Snom"),
    ("000E08", "Gigaset"),
    ("0026AB", "Gigaset"),
    ("001A11", "Google"),
    ("0024E8", "Apple"),
    ("002500", "Apple"),
    ("001C10", "Fujitsu"),
    ("001999", "Fujitsu"),
    ("001B21", "Intel/ASUS"),
    ("00224D", "ASUS"),
    ("00E04C", "Realtek"),
    ("0013E8", "Intel"),
    ("001517", "Intel"),
    ("0019D1", "Intel"),
    ("B827EB", "Raspberry Pi"),
    ("DC2632", "Raspberry Pi"),
    ("E45F01", "Raspberry Pi"),
    ("00D02D", "Ubiquiti"),
    ("0418D6", "Ubiquiti"),
    ("24A43C", "Ubiquiti"),
    ("44D9E7", "Ubiquiti"),
    ("68D79A", "Ubiquiti"),
    ("7483C2", "Ubiquiti"),
    ("788A20", "Ubiquiti"),
    ("802AA8", "Ubiquiti"),
];

/// Returns the path to this session's MAC vendor cache (see `mac_cache_path_in`).
pub fn get_mac_cache_path() -> std::path::PathBuf {
    mac_cache_path_in(&crate::portable::get_temp_base_dir())
}

/// The cache lives in this run's temp folder (`%TEMP%\Adminium_<PID>`),
/// which is removed when the tool exits and swept on the next start. Next to
/// the EXE it left a `cache` folder on every machine the tool was started
/// from. Vendors resolve offline from the IEEE table now, so the online
/// lookups only need to last for the session.
fn mac_cache_path_in(temp_base: &std::path::Path) -> std::path::PathBuf {
    temp_base.join("cache").join("mac_cache.json")
}

/// Removes the `cache\mac_cache.json` that older versions wrote next to the
/// EXE, and the folder once it is empty. Anything else in there is not ours
/// and stays.
pub fn remove_legacy_cache_dir() {
    remove_legacy_cache_in(&crate::portable::get_app_base_dir());
}

fn remove_legacy_cache_in(app_base: &std::path::Path) {
    let dir = app_base.join("cache");
    let _ = std::fs::remove_file(dir.join("mac_cache.json"));
    // remove_dir only succeeds on an empty directory.
    let _ = std::fs::remove_dir(&dir);
}

/// Load the on-disk vendor cache (OUI key → vendor string).
pub async fn load_mac_cache() -> HashMap<String, String> {
    let path = get_mac_cache_path();
    if !path.exists() {
        return HashMap::new();
    }
    let Ok(content) = tokio::fs::read_to_string(&path).await else {
        return HashMap::new();
    };
    serde_json::from_str(&content).unwrap_or_default()
}

/// Writes the vendor cache to this session's temp folder.
pub async fn save_mac_cache(cache: &HashMap<String, String>) {
    let path = get_mac_cache_path();
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(content) = serde_json::to_string_pretty(cache) {
        let _ = tokio::fs::write(path, content).await;
    }
}

/// Build the OUI cache key from a MAC address.
pub fn oui_cache_key(mac: &str) -> Option<String> {
    let clean = mac.replace('-', ":").to_uppercase();
    if clean.len() < 8 {
        return None;
    }
    Some(clean[..8].to_string())
}

#[allow(dead_code)]
pub fn guess_vendor(mac: &str) -> String {
    guess_vendor_with_cache(mac, &HashMap::new())
}

fn is_invalid_mac(mac: &str) -> bool {
    mac.is_empty() || mac == "-" || mac.to_uppercase().contains("N/A")
}

/// The IEEE MA-L/MA-M/MA-S registries, built by `scripts/build-oui-table.cjs`.
/// Compiled in so vendors resolve offline; the hand-picked `OUI_MAP` above
/// still wins because its short names ("Hyper-V", "VMware") read better.
const IEEE_OUI_TABLE: &str = include_str!("oui_table.tsv");

fn ieee_index() -> &'static HashMap<&'static str, &'static str> {
    static INDEX: std::sync::OnceLock<HashMap<&'static str, &'static str>> =
        std::sync::OnceLock::new();
    INDEX.get_or_init(|| {
        IEEE_OUI_TABLE
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .collect()
    })
}

/// Looks the address up in the IEEE registries, longest assignment first:
/// MA-M (28 bit) and MA-S (36 bit) blocks sit inside MA-L blocks that are
/// registered to the "IEEE Registration Authority" itself.
pub fn ieee_vendor(clean_mac: &str) -> Option<&'static str> {
    let index = ieee_index();
    [9, 7, 6]
        .into_iter()
        .filter(|&len| clean_mac.len() >= len)
        .find_map(|len| index.get(&clean_mac[..len]).copied())
        .filter(|vendor| !vendor.eq_ignore_ascii_case("Private"))
}

/// Bit 1 of the first octet marks an address the device made up itself:
/// randomized WLAN MACs of phones and laptops, VMs, containers. No registry
/// knows those, so say what they are instead of leaving the column empty.
pub fn is_locally_administered(clean_mac: &str) -> bool {
    u8::from_str_radix(clean_mac.get(..2).unwrap_or(""), 16)
        .map(|first| first & 0x02 != 0)
        .unwrap_or(false)
}

pub fn guess_vendor_with_cache(mac: &str, disk_cache: &HashMap<String, String>) -> String {
    if is_invalid_mac(mac) {
        return String::new();
    }

    let clean_mac = mac.replace([':', '-'], "").trim().to_uppercase();
    if clean_mac.len() < 6 {
        return String::new();
    }

    let prefix = &clean_mac[0..6];
    for &(oui, vendor) in OUI_MAP {
        if oui == prefix {
            return vendor.to_string();
        }
    }

    if let Some(vendor) = ieee_vendor(&clean_mac) {
        return vendor.to_string();
    }

    if let Some(key) = oui_cache_key(mac) {
        if let Some(vendor) = disk_cache.get(&key) {
            if !vendor.is_empty() {
                return vendor.clone();
            }
        }
    }

    if prefix == "525400" {
        return "QEMU/KVM (virtuell)".to_string();
    }
    if is_locally_administered(&clean_mac) {
        return "Private MAC (zufällig/virtuell)".to_string();
    }

    String::new()
}

pub async fn api_lookup_vendor(mac_oui_prefix: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        let url = format!("https://api.macvendors.com/{}", mac_oui_prefix);
        let output = tokio::process::Command::new("curl")
            .args([
                "-s",
                "-m",
                "3",
                "-H",
                "Accept: text/plain",
                "-A",
                "AdminToolkit/1.0",
                &url,
            ])
            .creation_flags(0x08000000)
            .output()
            .await;

        if let Ok(out) = output {
            if out.status.success() {
                let vendor = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let v_lower = vendor.to_lowercase();
                let is_error = v_lower.contains("errors")
                    || v_lower.contains("not found")
                    || v_lower.contains("too many");
                if !vendor.is_empty() && !is_error && vendor.len() < 120 {
                    return vendor;
                }
            }
        }
    }
    String::new()
}

fn extract_pending_oui(mac: &str) -> Option<(String, String)> {
    let cache_key = oui_cache_key(mac)?;
    let hex_prefix = mac.replace([':', '-'], "").to_uppercase();
    if hex_prefix.len() >= 6 {
        Some((cache_key, hex_prefix[..6].to_string()))
    } else {
        None
    }
}

fn collect_pending_ouis(
    macs: &[String],
    disk_cache: &HashMap<String, String>,
    result: &mut HashMap<String, String>,
) -> Vec<(String, String)> {
    let mut pending_ouis = Vec::new();
    for mac in macs {
        if is_invalid_mac(mac) {
            continue;
        }

        let known = guess_vendor_with_cache(mac, disk_cache);
        if !known.is_empty() {
            result.insert(mac.clone(), known);
            continue;
        }

        if let Some((cache_key, hex_prefix)) = extract_pending_oui(mac) {
            if !pending_ouis.iter().any(|(k, _)| k == &cache_key) {
                pending_ouis.push((cache_key, hex_prefix));
            }
        }
    }
    pending_ouis
}

async fn fetch_and_cache_pending_ouis(
    pending_ouis: Vec<(String, String)>,
    disk_cache: &mut HashMap<String, String>,
) {
    let mut cache_dirty = false;
    for (cache_key, hex_prefix) in pending_ouis {
        let vendor = api_lookup_vendor(&hex_prefix).await;
        if !vendor.is_empty() {
            disk_cache.insert(cache_key, vendor);
            cache_dirty = true;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }

    if cache_dirty {
        save_mac_cache(disk_cache).await;
    }
}

fn resolve_mac_vendors(
    macs: &[String],
    disk_cache: &HashMap<String, String>,
    result: &mut HashMap<String, String>,
) {
    for mac in macs {
        if is_invalid_mac(mac) {
            continue;
        }
        let vendor = guess_vendor_with_cache(mac, disk_cache);
        if !vendor.is_empty() {
            result.insert(mac.clone(), vendor);
        }
    }
}

#[tauri::command]
pub async fn refresh_mac_vendors(macs: Vec<String>) -> Result<HashMap<String, String>, String> {
    let mut disk_cache = load_mac_cache().await;
    let mut result: HashMap<String, String> = HashMap::new();

    let pending_ouis = collect_pending_ouis(&macs, &disk_cache, &mut result);
    if !pending_ouis.is_empty() {
        fetch_and_cache_pending_ouis(pending_ouis, &mut disk_cache).await;
        resolve_mac_vendors(&macs, &disk_cache, &mut result);
    }

    Ok(result)
}

#[tauri::command]
pub async fn clear_mac_cache() -> Result<(), String> {
    let path = get_mac_cache_path();
    if path.exists() {
        let _ = tokio::fs::remove_file(path).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let dir = std::env::temp_dir().join(format!(
            "admintool-vendor-test-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn mac_cache_lives_in_the_session_temp_folder_not_next_to_the_exe() {
        let path = get_mac_cache_path();
        assert!(path.starts_with(crate::portable::get_temp_base_dir()));
        assert!(path.ends_with(std::path::Path::new("cache").join("mac_cache.json")));
        assert!(!path.starts_with(crate::portable::get_app_base_dir().join("cache")));
    }

    #[test]
    fn legacy_cache_next_to_the_exe_is_removed() {
        let base = scratch_dir("legacy");
        let cache = base.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(cache.join("mac_cache.json"), "{}").unwrap();

        remove_legacy_cache_in(&base);

        assert!(!cache.exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn foreign_files_in_a_cache_folder_are_left_alone() {
        let base = scratch_dir("foreign");
        let cache = base.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(cache.join("mac_cache.json"), "{}").unwrap();
        std::fs::write(cache.join("someone-elses.txt"), "keep").unwrap();

        remove_legacy_cache_in(&base);

        assert!(!cache.join("mac_cache.json").exists());
        assert!(cache.join("someone-elses.txt").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_oui_cache_key() {
        assert_eq!(
            oui_cache_key("00:15:5D:12:34:56"),
            Some("00:15:5D".to_string())
        );
        assert_eq!(
            oui_cache_key("00-15-5d-12-34-56"),
            Some("00:15:5D".to_string())
        );
        assert_eq!(oui_cache_key("short"), None);
    }

    #[test]
    fn test_guess_vendor_with_cache() {
        let cache = HashMap::new();
        assert_eq!(
            guess_vendor_with_cache("00:15:5D:AA:BB:CC", &cache),
            "Hyper-V"
        );
        assert_eq!(
            guess_vendor_with_cache("08:00:27:11:22:33", &cache),
            "VirtualBox"
        );
        assert_eq!(guess_vendor_with_cache("-", &cache), "");
        assert_eq!(guess_vendor_with_cache("N/A", &cache), "");

        let mut custom_cache = HashMap::new();
        custom_cache.insert("AA:BB:CC".to_string(), "CustomVendor".to_string());
        assert_eq!(
            guess_vendor_with_cache("AA:BB:CC:11:22:33", &custom_cache),
            "CustomVendor"
        );
    }

    #[test]
    fn ieee_table_resolves_vendors_offline() {
        let cache = HashMap::new();
        assert_eq!(
            guess_vendor_with_cache("04:92:26:4F:1E:F3", &cache),
            "ASUSTek COMPUTER INC."
        );
        assert_eq!(
            guess_vendor_with_cache("BC:24:11:1A:9B:51", &cache),
            "Proxmox Server Solutions GmbH"
        );
    }

    #[test]
    fn ieee_lookup_prefers_the_longest_assignment() {
        // 94:CC:04 is an MA-L of the IEEE RA itself, split into MA-M blocks.
        let vendor = ieee_vendor("94CC04114BBD").unwrap();
        assert_ne!(vendor, "IEEE Registration Authority");
    }

    #[test]
    fn made_up_addresses_are_labelled_instead_of_left_blank() {
        let cache = HashMap::new();
        assert_eq!(
            guess_vendor_with_cache("52:54:00:3C:81:EA", &cache),
            "QEMU/KVM (virtuell)"
        );
        assert_eq!(
            guess_vendor_with_cache("02:31:84:51:AD:1C", &cache),
            "Private MAC (zufällig/virtuell)"
        );
        assert!(!is_locally_administered("049226000000"));
    }

    #[test]
    fn test_extract_pending_oui() {
        assert_eq!(
            extract_pending_oui("00:11:22:33:44:55"),
            Some(("00:11:22".to_string(), "001122".to_string()))
        );
        assert_eq!(extract_pending_oui("short"), None);
    }

    #[test]
    fn test_collect_pending_ouis() {
        let cache = HashMap::new();
        let mut result = HashMap::new();
        let macs = vec![
            "00:15:5D:01:02:03".to_string(), // known static
            "11:22:33:44:55:66".to_string(), // unknown -> pending
            "-".to_string(),                 // invalid
            "".to_string(),                  // invalid
        ];
        let pending = collect_pending_ouis(&macs, &cache, &mut result);
        assert_eq!(
            result.get("00:15:5D:01:02:03"),
            Some(&"Hyper-V".to_string())
        );
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].0, "11:22:33");
        assert_eq!(pending[0].1, "112233");
    }

    #[test]
    fn test_resolve_mac_vendors() {
        let mut cache = HashMap::new();
        cache.insert("11:22:33".to_string(), "CachedVendor".to_string());
        let mut result = HashMap::new();
        let macs = vec!["11:22:33:44:55:66".to_string(), "-".to_string()];
        resolve_mac_vendors(&macs, &cache, &mut result);
        assert_eq!(
            result.get("11:22:33:44:55:66"),
            Some(&"CachedVendor".to_string())
        );
    }
}
