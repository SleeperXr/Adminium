//! Cargo and Tauri configuration version synchronization utilities.

use std::fs;

pub fn get_cargo_version() -> String {
    let Ok(cargo_toml) = fs::read_to_string("Cargo.toml") else {
        return "0.7.8".to_string();
    };

    cargo_toml
        .lines()
        .find(|l| l.trim().starts_with("version ="))
        .and_then(|l| l.split('"').nth(1))
        .unwrap_or("0.7.8")
        .to_string()
}

pub fn sync_tauri_config_version(version: &str) {
    let conf_path = "tauri.conf.json";
    if let Ok(conf) = fs::read_to_string(conf_path) {
        let updated = update_json_field(&conf, "version", &format!("\"{}\"", version));
        if updated != conf {
            let _ = fs::write(conf_path, updated);
        }
    }
}

pub fn update_json_field(json: &str, field: &str, new_value: &str) -> String {
    let re_pattern = format!(r#""{}":\s*"[^"]*""#, field);
    if let Ok(re) = regex::Regex::new(&re_pattern) {
        re.replace(json, &format!("\"{}\": {}", field, new_value))
            .into_owned()
    } else {
        json.to_string()
    }
}

pub fn parse_simple_json_field(json: &str, field: &str) -> Option<String> {
    let re_pattern = format!(r#""{}":\s*"([^"]*)""#, field);
    if let Ok(re) = regex::Regex::new(&re_pattern) {
        if let Some(caps) = re.captures(json) {
            return Some(caps.get(1)?.as_str().to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_simple_json_field_extracts_value() {
        let json = r#"{"version": "0.8.5", "sha256": "ABCDEF123456"}"#;
        assert_eq!(
            parse_simple_json_field(json, "version"),
            Some("0.8.5".to_string())
        );
        assert_eq!(
            parse_simple_json_field(json, "sha256"),
            Some("ABCDEF123456".to_string())
        );
        assert_eq!(parse_simple_json_field(json, "missing"), None);
    }

    #[test]
    fn test_update_json_field_replaces_target_field() {
        let json = r#"{"name": "test", "version": "0.1.0"}"#;
        let updated = update_json_field(json, "version", "\"0.8.5\"");
        assert!(updated.contains(r#""version": "0.8.5""#));
    }
}
