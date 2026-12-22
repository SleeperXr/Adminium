//! # Updater Core Module
//!
//! Shared infrastructure for updates from GitHub Releases across the application.
//! Used by both the Tauri auto-updater (`app_updates`) and the standalone
//! web setup binary (`web_setup`).
//!
//! Centralizing these types and functions eliminates the shotgun-surgery
//! anti-pattern where changes to download logic, credentials, or manifest
//! format had to be applied in multiple files.

// This module is intentionally shared across compilation units (lib + bin)
// via `#[path]`. Items may appear unused in one unit but are used in the other.
#![allow(dead_code)]

use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use tokio::io::AsyncWriteExt;

// =============================================================================
// Configuration
// =============================================================================

/// Assets of the newest GitHub release: `latest.json` and the EXE it names.
/// Public, so no credentials are needed.
pub const BASE_URL: &str = "https://github.com/SleeperXr/Adminium/releases/latest/download";

/// File name the app keeps on the technician's machine. The version lives in
/// the file properties and in the app, so the name stays correct when an
/// in-app update replaces the file in place.
pub const APP_EXE_NAME: &str = "Adminium.exe";

/// For an earlier name of the app such as `Adminium_v1.0.0.exe`,
/// `Adminium_latest.exe` or `Adminium (1).exe`, the path of
/// [`APP_EXE_NAME`] in the same folder. `None` for the canonical name, the web
/// setup and anything else, e.g. `Setup.exe`.
pub fn canonical_exe_path(current: &Path) -> Option<PathBuf> {
    let name = current.file_name()?.to_str()?.to_ascii_lowercase();
    let earlier_name = name.starts_with("adminium")
        && name.ends_with(".exe")
        && name != APP_EXE_NAME.to_ascii_lowercase()
        && !name.contains("websetup");
    earlier_name.then(|| current.with_file_name(APP_EXE_NAME))
}

// =============================================================================
// Data Types
// =============================================================================

#[derive(Deserialize, Debug, Clone)]
pub struct Manifest {
    pub version: String,
    pub filename: String,
    pub sha256: String,
    pub changelog: Option<String>,
}

// =============================================================================
// SHA-256 Verification
// =============================================================================

/// Verify the SHA-256 checksum of a file against an expected hex string.
///
/// Returns `false` on any IO error or mismatch.
pub fn verify_sha256(path: &Path, expected_hex: &str) -> bool {
    let mut file = match File::open(path) {
        Ok(f) => f,
        Err(_) => return false,
    };

    let mut hasher = Sha256::new();
    if io::copy(&mut file, &mut hasher).is_err() {
        return false;
    }

    let result = hasher.finalize();
    let calculated_hex = format!("{:x}", result);

    calculated_hex.eq_ignore_ascii_case(expected_hex)
}

/// Async wrapper around [`verify_sha256`] that runs the blocking IO on a
/// dedicated thread pool.
pub async fn verify_sha256_async(path: &Path, expected_hex: &str) -> bool {
    let path_buf = path.to_path_buf();
    let expected = expected_hex.to_string();
    tokio::task::spawn_blocking(move || verify_sha256(&path_buf, &expected))
        .await
        .unwrap_or(false)
}

// =============================================================================
// Download Options & Operations
// =============================================================================

/// Options for downloading a file via HTTP.
pub struct DownloadOptions<'a> {
    pub client: &'a reqwest::Client,
    pub url: &'a str,
    pub target_path: &'a Path,
}

/// Download a file with a caller-supplied progress callback.
///
/// The callback is invoked for every chunk with the current byte counts.
/// This keeps the core generic and free of Tauri / UI dependencies.
///
/// # Errors
/// Returns an error if the HTTP request fails, the server returns a non-2xx
/// status, or file IO fails.
pub async fn download_file<F>(
    options: &DownloadOptions<'_>,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(u64, u64),
{
    use futures_util::StreamExt;

    let res = options
        .client
        .get(options.url)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !res.status().is_success() {
        return Err(format!("Server antwortete mit Status: {}", res.status()));
    }

    let total_size = res.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut stream = res.bytes_stream();

    let temp_path = options.target_path.with_extension("tmp");
    let written = async {
        let mut out_file = tokio::fs::File::create(&temp_path)
            .await
            .map_err(|e| e.to_string())?;

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| e.to_string())?;
            out_file
                .write_all(&chunk)
                .await
                .map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;

            on_progress(downloaded, total_size);
        }

        out_file.flush().await.map_err(|e| e.to_string())
    }
    .await;

    // `rename` replaces an existing target in one step, on Windows too.
    let moved = match written {
        Ok(()) => tokio::fs::rename(&temp_path, options.target_path)
            .await
            .map_err(|e| e.to_string()),
        Err(e) => Err(e),
    };
    if moved.is_err() {
        let _ = tokio::fs::remove_file(&temp_path).await;
    }
    moved
}

/// Puts the verified `new` file in the place of the running `current` EXE and
/// returns the path the old one was moved to.
///
/// Windows refuses to overwrite a running EXE but allows renaming it. If the
/// second rename fails, the first is undone, so `current` always exists.
pub fn swap_in_new_exe(current: &Path, new: &Path) -> io::Result<PathBuf> {
    let old = current.with_extension("exe.old");
    if old.exists() {
        let _ = std::fs::remove_file(&old);
    }
    std::fs::rename(current, &old)?;
    if let Err(e) = std::fs::rename(new, current) {
        let _ = std::fs::rename(&old, current);
        return Err(e);
    }
    Ok(old)
}

// =============================================================================
// Manifest Fetching
// =============================================================================

/// Fetch the release manifest (`latest.json`) of the newest release.
pub async fn fetch_manifest(client: &reqwest::Client) -> Option<Manifest> {
    let manifest_url = format!("{}/latest.json", BASE_URL);
    let response = client.get(&manifest_url).send().await.ok()?;

    if !response.status().is_success() {
        return None;
    }

    let body = response.text().await.ok()?;
    serde_json::from_str::<Manifest>(&body).ok()
}

// =============================================================================
// Process / Path Helpers
// =============================================================================

/// Returns the directory of the currently running executable, or `"."` as
/// a fallback.
pub fn get_executable_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Spawn a detached process (Windows: `DETACHED_PROCESS`, unix: normal spawn).
pub fn spawn_detached_process(path: &Path) -> Result<(), io::Error> {
    spawn_detached_process_with_args(path, &[])
}

/// Spawn a detached process with additional command-line arguments.
pub fn spawn_detached_process_with_args(path: &Path, args: &[String]) -> Result<(), io::Error> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new(path);
        for arg in args {
            cmd.arg(arg);
        }
        cmd.creation_flags(0x00000008) // DETACHED_PROCESS
            .spawn()?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = std::process::Command::new(path);
        for arg in args {
            cmd.arg(arg);
        }
        cmd.spawn()?;
    }
    Ok(())
}

// =============================================================================
// Version Comparison
// =============================================================================

/// Compare two semver-like version strings (`"0.5.1"`).
///
/// Returns `true` if `latest` is newer than `current`.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let current_parts: Vec<&str> = current.split('.').collect();
    let latest_parts: Vec<&str> = latest.split('.').collect();
    for i in 0..std::cmp::max(current_parts.len(), latest_parts.len()) {
        let c = current_parts
            .get(i)
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(0);
        let l = latest_parts
            .get(i)
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(0);
        if l > c {
            return true;
        } else if c > l {
            return false;
        }
    }
    false
}

// =============================================================================
// Tests
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn test_is_newer_version() {
        assert!(is_newer_version("0.5.0", "0.5.1"));
        assert!(is_newer_version("0.5.0", "0.6.0"));
        assert!(is_newer_version("0.5.0", "1.0.0"));
        assert!(!is_newer_version("0.5.1", "0.5.0"));
        assert!(!is_newer_version("0.5.1", "0.5.1"));
        assert!(!is_newer_version("1.0.0", "0.9.9"));
        // Two-digit parts compare as numbers, not as text: after 0.9.9 comes 0.9.10.
        assert!(is_newer_version("0.9.9", "0.9.10"));
        assert!(!is_newer_version("0.9.10", "0.9.9"));
    }

    #[test]
    fn test_manifest_deserialization() {
        let json_data = r#"{
            "version": "0.5.1",
            "filename": "adminium.exe",
            "sha256": "ABCDEF1234567890",
            "changelog": "Fixes and stability"
        }"#;

        let manifest: Manifest = serde_json::from_str(json_data).unwrap();
        assert_eq!(manifest.version, "0.5.1");
        assert_eq!(manifest.filename, "adminium.exe");
        assert_eq!(manifest.sha256, "ABCDEF1234567890");
        assert_eq!(manifest.changelog.as_deref(), Some("Fixes and stability"));
    }

    #[test]
    fn test_get_executable_dir_returns_valid_path() {
        let dir = get_executable_dir();
        assert!(!dir.as_os_str().is_empty());
    }

    #[test]
    fn test_verify_sha256_temp_file() {
        let temp_dir = std::env::temp_dir().join("adminium_test_updater_core");
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let file_path = temp_dir.join("dummy.bin");
        {
            let mut f = File::create(&file_path).unwrap();
            f.write_all(b"Adminium Web Setup Test Payload").unwrap();
        }

        let mut hasher = Sha256::new();
        hasher.update(b"Adminium Web Setup Test Payload");
        let expected = format!("{:x}", hasher.finalize());

        assert!(verify_sha256(&file_path, &expected));
        assert!(!verify_sha256(
            &file_path,
            "0000000000000000000000000000000000000000000000000000000000000000"
        ));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn swap_keeps_the_old_exe_and_undoes_a_failed_swap() {
        let dir = std::env::temp_dir().join(format!("updater_swap_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let current = dir.join("App.exe");
        let new = dir.join("App.exe.new");
        std::fs::write(&current, b"v1").unwrap();

        // Nothing downloaded: the running version stays where it is.
        assert!(swap_in_new_exe(&current, &new).is_err());
        assert_eq!(std::fs::read(&current).unwrap(), b"v1");

        std::fs::write(&new, b"v2").unwrap();
        let old = swap_in_new_exe(&current, &new).unwrap();
        assert_eq!(std::fs::read(&current).unwrap(), b"v2");
        assert_eq!(std::fs::read(&old).unwrap(), b"v1");
        assert!(!new.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn earlier_app_names_map_to_the_canonical_name() {
        let dir = Path::new(r"C:\Users\tech\Desktop");
        for earlier in [
            "Adminium_v1.0.0.exe",
            "Adminium_latest.exe",
            "Adminium (1).exe",
            "adminium_V1.0.11.EXE",
        ] {
            assert_eq!(
                canonical_exe_path(&dir.join(earlier)),
                Some(dir.join(APP_EXE_NAME)),
                "{earlier}"
            );
        }
    }

    #[test]
    fn canonical_web_setup_and_foreign_names_stay() {
        let dir = Path::new(r"C:\Users\tech\Desktop");
        for name in [
            "Adminium.exe",
            "adminium.EXE",
            "Adminium_WebSetup.exe",
            "Adminium_v1.0.0.exe.old",
            "Setup.exe",
        ] {
            assert_eq!(canonical_exe_path(&dir.join(name)), None, "{name}");
        }
    }
}
