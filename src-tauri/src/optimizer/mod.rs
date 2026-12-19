//! # System Optimizer & Maintenance Engine
//!
//! Provides Windows disk cleanup targeting (system temp, user temp, all user profiles),
//! icon and thumbnail cache flushing, and WMI Antivirus orphan entry remediation.

pub mod av;
pub mod cleanup;

#[allow(unused_imports)]
pub use av::{list_wmi_avs, parse_wmi_av_json, remove_wmi_av, WmiAvProduct};
#[allow(unused_imports)]
pub use cleanup::{
    clear_icon_cache, get_cleanup_targets, get_target_stats, scan_user_profile_temp_dirs,
    CleanupTarget, TargetStats,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_wmi_av_json_array() {
        let json =
            r#"[{"displayName":"Windows Defender","instanceGuid":"{123}","productState":397568}]"#;
        let products = parse_wmi_av_json(json);
        assert_eq!(products.len(), 1);
        assert_eq!(products[0].name, "Windows Defender");
        assert_eq!(products[0].guid, "{123}");
        assert_eq!(products[0].status, "Aktiv");
    }

    #[test]
    fn test_parse_wmi_av_json_single() {
        let json = r#"{"displayName":"ESET Endpoint Security","instanceGuid":"{456}","productState":262144}"#;
        let products = parse_wmi_av_json(json);
        assert_eq!(products.len(), 1);
        assert_eq!(products[0].name, "ESET Endpoint Security");
        assert_eq!(products[0].status, "Inaktiv");
    }

    #[test]
    fn test_parse_wmi_av_json_empty() {
        let products = parse_wmi_av_json("");
        assert!(products.is_empty());
    }

    #[test]
    fn test_scan_user_profile_temp_dirs_skips_system_and_current_user() {
        let temp_dir = std::env::temp_dir().join("test_optimizer_profiles_mod");
        let _ = std::fs::create_dir_all(&temp_dir);

        let user1_temp = temp_dir
            .join("user1")
            .join("AppData")
            .join("Local")
            .join("Temp");
        let _ = std::fs::create_dir_all(&user1_temp);

        let public_temp = temp_dir
            .join("public")
            .join("AppData")
            .join("Local")
            .join("Temp");
        let _ = std::fs::create_dir_all(&public_temp);

        let current_temp = temp_dir
            .join("current")
            .join("AppData")
            .join("Local")
            .join("Temp");
        let _ = std::fs::create_dir_all(&current_temp);

        let targets = scan_user_profile_temp_dirs(&temp_dir, "current");
        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].id, "user_user1");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
