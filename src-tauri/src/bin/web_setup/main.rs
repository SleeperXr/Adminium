//! This binary provides a standalone web‑setup installer for Adminium.
//! It downloads the latest release from GitHub Releases, verifies the SHA‑256 hash, and launches the executable.
//! The binary is intended to be run without arguments; it presents an interactive menu.

//!
//! Autonomous, single-file installer binary for downloading and launching the latest
//! release of `Adminium.exe` directly from GitHub Releases.
//!
//! ## Execution Steps
//! 1. Enables Windows Console ANSI virtual terminal color output.
//! 2. Fetches latest release manifest (`latest.json`), downloads executable, and verifies SHA-256 hash.
//! 3. Launches new executable detached (`DETACHED_PROCESS`).

use std::io;

#[path = "../../updater_core.rs"]
pub mod updater_core;

pub mod cli;
pub mod downloader;

use cli::{print_banner, prompt_menu_choice, MenuChoice};
use downloader::{connect_to_update_server, download_and_verify_latest};

/// Runs the interactive menu loop, handling user choices for downloading or quitting.
/// Returns `Ok(())` on successful completion or an error if any step fails.
pub async fn run_interactive_menu(
    client: &reqwest::Client,
    manifest: &updater_core::Manifest,
) -> Result<(), Box<dyn std::error::Error>> {
    loop {
        let choice = prompt_menu_choice(&manifest.version)?;
        match choice {
            MenuChoice::DownloadLatest => {
                if download_and_verify_latest(client, manifest).await? {
                    break;
                }
            }
            MenuChoice::Quit => {
                println!("Setup wird beendet.");
                break;
            }
            MenuChoice::Invalid => {
                println!("\x1b[31mUngültige Auswahl. Bitte wählen Sie 1 oder 2.\x1b[0m\n");
            }
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "windows")]
    let _ = cli::enable_ansi_support();

    print_banner();

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()?;

    println!("\x1b[36mVerbindung zum Update-Server wird hergestellt...\x1b[0m");

    let manifest = match connect_to_update_server(&client).await {
        Ok(res) => res,
        Err(err_msg) => {
            println!("{}", err_msg);
            println!("Drücken Sie Enter zum Beenden...");
            let mut tmp = String::new();
            let _ = io::stdin().read_line(&mut tmp);
            return Ok(());
        }
    };

    println!();
    run_interactive_menu(&client, &manifest).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use cli::{parse_menu_choice, MenuChoice};
    use sha2::{Digest, Sha256};
    use std::fs::{self, File};
    use std::io::Write;

    #[test]
    fn test_web_setup_manifest_parsing() {
        let json_str = r#"{
            "version": "0.5.1",
            "filename": "Adminium_v0.5.1.exe",
            "sha256": "1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF"
        }"#;

        let manifest: updater_core::Manifest = serde_json::from_str(json_str).unwrap();
        assert_eq!(manifest.version, "0.5.1");
        assert_eq!(manifest.filename, "Adminium_v0.5.1.exe");
    }

    #[test]
    fn test_get_executable_dir_returns_valid_path() {
        let dir = updater_core::get_executable_dir();
        assert!(!dir.as_os_str().is_empty());
    }

    #[test]
    fn test_verify_sha256_temp_file() {
        let temp_dir = std::env::temp_dir().join("adminium_test_web_setup_sub");
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();

        let file_path = temp_dir.join("dummy.bin");
        {
            let mut f = File::create(&file_path).unwrap();
            f.write_all(b"Adminium Web Setup Test Payload").unwrap();
        }

        let mut hasher = Sha256::new();
        hasher.update(b"Adminium Web Setup Test Payload");
        let expected = format!("{:x}", hasher.finalize());

        assert!(updater_core::verify_sha256(&file_path, &expected));
        assert!(!updater_core::verify_sha256(
            &file_path,
            "0000000000000000000000000000000000000000000000000000000000000000"
        ));

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_parse_menu_choice_latest() {
        assert_eq!(parse_menu_choice("1"), MenuChoice::DownloadLatest);
        assert_eq!(parse_menu_choice(" 1 \n"), MenuChoice::DownloadLatest);
    }

    #[test]
    fn test_parse_menu_choice_quit() {
        assert_eq!(parse_menu_choice("2"), MenuChoice::Quit);
        assert_eq!(parse_menu_choice(" 2\r\n"), MenuChoice::Quit);
    }

    #[test]
    fn test_parse_menu_choice_invalid() {
        assert_eq!(parse_menu_choice("3"), MenuChoice::Invalid);
        assert_eq!(parse_menu_choice("abc"), MenuChoice::Invalid);
        assert_eq!(parse_menu_choice(""), MenuChoice::Invalid);
    }
}
