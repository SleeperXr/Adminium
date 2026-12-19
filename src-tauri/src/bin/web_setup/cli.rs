//! CLI utilities for the web‑setup binary.
//! Provides banner printing, menu prompting, and progress display functionality.

use std::io::{self, Write};

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum MenuChoice {
    DownloadLatest,
    Quit,
    Invalid,
}

pub fn parse_menu_choice(input: &str) -> MenuChoice {
    match input.trim() {
        "1" => MenuChoice::DownloadLatest,
        "2" => MenuChoice::Quit,
        _ => MenuChoice::Invalid,
    }
}

pub fn print_banner() {
    println!("\x1b[1;34m==================================================\x1b[0m");
    println!("\x1b[1;36m                 ADMINIUM SETUP                   \x1b[0m");
    println!("\x1b[1;34m==================================================\x1b[0m");
    println!();
}

pub fn prompt_menu_choice(version: &str) -> io::Result<MenuChoice> {
    println!("\x1b[1mWählen Sie die Version zum Herunterladen:\x1b[0m");
    println!(" [1] Aktuelle Version (v{})", version);
    println!(" [2] Beenden");
    println!();
    print!("\x1b[1mAuswahl (1-2): \x1b[0m");
    let _ = io::stdout().flush();

    let mut input = String::new();
    io::stdin().read_line(&mut input)?;
    Ok(parse_menu_choice(&input))
}

pub fn print_download_progress(downloaded: u64, total_size: u64) {
    if total_size > 0 {
        let mut percent = (downloaded as f64 / total_size as f64) * 100.0;
        if percent.is_nan() || percent.is_infinite() {
            percent = 0.0;
        }
        let percent_clamped = percent.clamp(0.0, 100.0);
        let bar_len = 20;
        let filled = ((percent_clamped / 100.0) * bar_len as f64) as usize;
        let empty = bar_len - filled;

        print!(
            "\rLadevorgang: [\x1b[32m{}{}\x1b[0m] {:.1}% ({:.2} MB / {:.2} MB)",
            "=".repeat(filled),
            " ".repeat(empty),
            percent_clamped,
            downloaded as f64 / (1024.0 * 1024.0),
            total_size as f64 / (1024.0 * 1024.0)
        );
    } else {
        print!(
            "\rLadevorgang: {:.2} MB heruntergeladen...",
            downloaded as f64 / (1024.0 * 1024.0)
        );
    }
    let _ = io::stdout().flush();
}

#[cfg(target_os = "windows")]
pub fn enable_ansi_support() -> Result<(), u32> {
    use windows::Win32::System::Console::{
        GetConsoleMode, GetStdHandle, SetConsoleMode, CONSOLE_MODE,
        ENABLE_VIRTUAL_TERMINAL_PROCESSING, STD_OUTPUT_HANDLE,
    };

    unsafe {
        let handle = GetStdHandle(STD_OUTPUT_HANDLE).map_err(|e| e.code().0 as u32)?;
        let mut mode = CONSOLE_MODE(0);
        GetConsoleMode(handle, &mut mode).map_err(|e| e.code().0 as u32)?;
        mode.0 |= ENABLE_VIRTUAL_TERMINAL_PROCESSING.0;
        SetConsoleMode(handle, mode).map_err(|e| e.code().0 as u32)?;
    }
    Ok(())
}
