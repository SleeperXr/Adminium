//! Rendering of `releases/latest.json`.
//!
//! Kept free of build-only crates (no `regex`, no `super::` imports) so the
//! library can include this file under `#[cfg(test)]`: code that only belongs
//! to the build script is never compiled by `cargo test`, which is why the
//! escaping below had no test that actually ran.

/// One release entry as the updater reads it. Field order is the file order.
#[derive(serde::Serialize)]
pub struct ManifestRecord<'a> {
    pub version: &'a str,
    pub release_date: &'a str,
    pub filename: &'a str,
    pub sha256: &'a str,
    pub changelog: &'a str,
}

/// Serializes the record with serde_json, so quotes, backslashes and line
/// breaks in `changelog` or `filename` are escaped instead of ending the
/// string early. There is deliberately no `format!` fallback: on an error
/// the caller keeps the old file rather than writing broken JSON.
pub fn render_manifest(record: &ManifestRecord) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(record).map(|json| format!("{json}\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record<'a>(filename: &'a str, changelog: &'a str) -> ManifestRecord<'a> {
        ManifestRecord {
            version: "9.9.9",
            release_date: "2026-01-02",
            filename,
            sha256: "ABC123",
            changelog,
        }
    }

    #[test]
    fn quotes_newlines_and_backslashes_survive_a_round_trip() {
        let changelog = "v9.9.9: \"Netzwerk\"-Scanner\nZweite Zeile\tmit Tab \\ und Backslash";
        let filename = "Mein \"Admin\" Tool\\v9.exe";
        let json = render_manifest(&record(filename, changelog)).unwrap();

        // The raw control characters must not appear inside the string literal.
        assert!(!json.contains("Netzwerk\"-Scanner\nZweite"));
        assert!(json.contains(r#"\"Netzwerk\"-Scanner\nZweite Zeile\tmit Tab \\ und Backslash"#));

        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["changelog"], changelog);
        assert_eq!(parsed["filename"], filename);
    }

    #[test]
    fn keeps_the_field_order_and_a_trailing_newline() {
        let json = render_manifest(&record("a.exe", "x")).unwrap();
        let keys: Vec<usize> = ["version", "release_date", "filename", "sha256", "changelog"]
            .iter()
            .map(|key| json.find(&format!("\"{key}\"")).unwrap())
            .collect();
        assert!(keys.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(json.ends_with("}\n"));
    }
}
