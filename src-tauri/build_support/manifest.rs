//! Release manifest generator with SHA-256 hash calculation and release date computation.

use super::manifest_json::{render_manifest, ManifestRecord};
use super::version::parse_simple_json_field;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

pub fn calculate_sha256(path: &Path) -> Result<String, std::io::Error> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher)?;
    let hash = hasher.finalize();
    Ok(format!("{:x}", hash))
}

pub fn locate_release_sha256(version: &str) -> Option<String> {
    let possible_paths = [
        format!("../releases/Adminium_v{}.exe", version),
        "../releases/adminium.exe".to_string(),
        "target/release/adminium.exe".to_string(),
    ];

    for path_str in &possible_paths {
        let path = Path::new(path_str);
        if path.exists() {
            if let Ok(hash) = calculate_sha256(path) {
                return Some(hash.to_uppercase());
            }
        }
    }
    None
}

pub fn compute_today_release_date() -> String {
    let Ok(elapsed) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) else {
        return "2026-07-25".to_string();
    };

    let secs = elapsed.as_secs();
    let days = secs / 86400;
    let mut year = 1970;
    let mut days_left = days;

    loop {
        let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
        let days_in_year = if leap { 366 } else { 365 };
        if days_left >= days_in_year {
            days_left -= days_in_year;
            year += 1;
        } else {
            break;
        }
    }

    let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let month_days = if leap {
        [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    } else {
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    };

    let mut month = 1;
    for &d in &month_days {
        if days_left >= d {
            days_left -= d;
            month += 1;
        } else {
            break;
        }
    }
    let day = days_left + 1;
    format!("{:04}-{:02}-{:02}", year, month, day)
}

pub fn read_existing_manifest(manifest_path: &Path) -> (String, String, String, String) {
    let mut filename = "adminium.exe".to_string();
    let mut changelog = "Automatisches Update.".to_string();
    let mut sha256 = String::new();
    let mut release_date = String::new();

    if let Ok(content) = fs::read_to_string(manifest_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
            if let Some(s) = val.get("sha256").and_then(|v| v.as_str()) {
                sha256 = s.to_string();
            }
            if let Some(f) = val.get("filename").and_then(|v| v.as_str()) {
                filename = f.to_string();
            }
            if let Some(c) = val.get("changelog").and_then(|v| v.as_str()) {
                changelog = c.to_string();
            }
            if let Some(d) = val.get("release_date").and_then(|v| v.as_str()) {
                release_date = d.to_string();
            }
        } else {
            // Fallback to simple parser if json parse fails
            if let Some(s) = parse_simple_json_field(&content, "sha256") {
                sha256 = s;
            }
            if let Some(f) = parse_simple_json_field(&content, "filename") {
                filename = f;
            }
            if let Some(c) = parse_simple_json_field(&content, "changelog") {
                changelog = c;
            }
            if let Some(d) = parse_simple_json_field(&content, "release_date") {
                release_date = d;
            }
        }
    }

    (filename, changelog, sha256, release_date)
}

pub fn write_release_manifest(version: &str) {
    let manifest_path = Path::new("../releases/latest.json");
    let (filename, changelog, mut sha256, mut release_date) = read_existing_manifest(manifest_path);

    let maybe_sha256 = locate_release_sha256(version);
    let found_exe = maybe_sha256.is_some();
    if let Some(hash) = maybe_sha256 {
        sha256 = hash;
    }

    if sha256.is_empty() {
        sha256 = "PENDING_BUILD".to_string();
    }

    if release_date.is_empty() || found_exe {
        release_date = compute_today_release_date();
    }

    let releases_dir = Path::new("../releases");
    if !releases_dir.exists() {
        let _ = fs::create_dir_all(releases_dir);
    }

    let record = ManifestRecord {
        version,
        release_date: &release_date,
        filename: &filename,
        sha256: &sha256,
        changelog: &changelog,
    };

    // The old fallback rebuilt the JSON with format!(), unescaped: a quote or
    // line break in the changelog would have produced an unreadable manifest.
    let new_manifest = match render_manifest(&record) {
        Ok(json) => json,
        Err(err) => {
            println!("cargo:warning=releases/latest.json not updated: {err}");
            return;
        }
    };

    let must_write = fs::read_to_string(manifest_path)
        .map(|existing| existing != new_manifest)
        .unwrap_or(true);

    if must_write {
        let _ = fs::write(manifest_path, new_manifest);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compute_today_release_date_returns_valid_format() {
        let date_str = compute_today_release_date();
        let parts: Vec<&str> = date_str.split('-').collect();
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0].len(), 4);
        assert_eq!(parts[1].len(), 2);
        assert_eq!(parts[2].len(), 2);
    }
}
