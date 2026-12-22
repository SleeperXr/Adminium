//! Network download and integrity verification for Web Setup.

use super::cli::print_download_progress;
use super::updater_core;
use std::path::Path;

pub async fn connect_to_update_server(
    client: &reqwest::Client,
) -> Result<updater_core::Manifest, String> {
    if let Some(m) = updater_core::fetch_manifest(client).await {
        println!("\x1b[32m✓ Verbindung zum Update-Server hergestellt.\x1b[0m");
        return Ok(m);
    }

    Err(
        "\x1b[31m❌ Verbindung zum Server fehlgeschlagen. Bitte prüfen Sie Ihre Internetverbindung.\x1b[0m"
            .to_string(),
    )
}

pub async fn download_file_with_progress(
    client: &reqwest::Client,
    url: &str,
    target_path: &Path,
) -> Result<bool, Box<dyn std::error::Error>> {
    let options = updater_core::DownloadOptions {
        client,
        url,
        target_path,
    };

    match updater_core::download_file(&options, |downloaded, total| {
        print_download_progress(downloaded, total);
    })
    .await
    {
        Ok(()) => {
            println!();
            Ok(true)
        }
        Err(err_msg) => {
            println!();
            println!("\x1b[31m❌ {}\x1b[0m", err_msg);
            Ok(false)
        }
    }
}

pub async fn download_and_verify_latest(
    client: &reqwest::Client,
    manifest: &updater_core::Manifest,
) -> Result<bool, Box<dyn std::error::Error>> {
    let download_url = format!("{}/{}", updater_core::BASE_URL, manifest.filename);

    println!(
        "\x1b[36mLade Adminium v{} herunter...\x1b[0m",
        manifest.version
    );

    // Saved under the fixed name, not the versioned one on the server: the
    // in-app updater replaces the file in place, so a version in the name
    // would soon be wrong.
    let exe_dir = updater_core::get_executable_dir();
    let target_path = exe_dir.join(updater_core::APP_EXE_NAME);
    // An installed version is only replaced by a verified download.
    let new_path = target_path.with_extension("exe.new");

    if download_file_with_progress(client, &download_url, &new_path).await? {
        println!("\x1b[36mVerifiziere SHA-256 Integrität...\x1b[0m");
        if updater_core::verify_sha256_async(&new_path, &manifest.sha256).await {
            if let Err(e) = tokio::fs::rename(&new_path, &target_path).await {
                let _ = tokio::fs::remove_file(&new_path).await;
                println!(
                    "\x1b[31m❌ {} konnte nicht ersetzt werden ({}). Bitte das laufende Programm beenden und erneut versuchen.\x1b[0m",
                    updater_core::APP_EXE_NAME,
                    e
                );
                return Ok(false);
            }
            println!("\x1b[32m✓ Verifikation erfolgreich! Starte Anwendung...\x1b[0m");
            updater_core::spawn_detached_process(&target_path)?;
            Ok(true)
        } else {
            println!(
                "\x1b[31m❌ Sicherheitsfehler: SHA-256 Prüfsumme stimmt nicht überein!\x1b[0m"
            );
            let _ = tokio::fs::remove_file(&new_path).await;
            Ok(false)
        }
    } else {
        println!("\x1b[31m❌ Fehler beim Herunterladen der aktuellen Version.\x1b[0m");
        Ok(false)
    }
}
