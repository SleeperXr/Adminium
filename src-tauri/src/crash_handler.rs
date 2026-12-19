//! Panic hooks and diagnostic crash logging for Adminium.

use std::path::{Path, PathBuf};

/// Removes what an update left behind: the file named by `--cleanup-old
/// <path>` and every other `Adminium*.exe.old` next to this EXE.
///
/// A `.old` stays locked while an instance still runs from it: with "Beide
/// Versionen geöffnet lassen" (no `--cleanup-old` at all) or when other
/// windows of the old version are still open. Such files are retried for
/// about 10 s and otherwise removed on a later start, instead of never.
pub fn handle_cleanup_old_exe_arg() {
    let args: Vec<String> = std::env::args().collect();
    let mut stale: Vec<PathBuf> = args
        .iter()
        .position(|arg| arg == "--cleanup-old")
        .and_then(|pos| args.get(pos + 1))
        .map(PathBuf::from)
        .into_iter()
        .collect();
    if let Some(dir) = std::env::current_exe()
        .ok()
        .as_deref()
        .and_then(Path::parent)
    {
        stale.extend(leftover_old_exes(dir));
    }
    stale.sort();
    stale.dedup();
    if stale.is_empty() {
        return;
    }

    std::thread::spawn(move || {
        for _ in 0..20 {
            std::thread::sleep(std::time::Duration::from_millis(500));
            stale.retain(|path| path.exists() && std::fs::remove_file(path).is_err());
            if stale.is_empty() {
                break;
            }
        }
    });
}

/// The `Adminium*.exe.old` files in `dir`; only the updater creates them.
fn leftover_old_exes(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| is_leftover_old_exe(path))
        .collect()
}

fn is_leftover_old_exe(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_ascii_lowercase)
        .is_some_and(|name| name.starts_with("adminium") && name.ends_with(".exe.old"))
}

/// Configures custom panic handler to write crash reports to app data and desktop.
pub fn setup_panic_hook() {
    std::panic::set_hook(Box::new(|panic_info| {
        let timestamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
        let log_name = format!("crash-report-{}.txt", timestamp);

        let mut report = String::new();
        report.push_str("=========================================\n");
        report.push_str("   ADMINIUM - ABSTURZBERICHT   \n");
        report.push_str("=========================================\n\n");
        report.push_str(&format!(
            "Zeitpunkt: {}\n",
            chrono::Local::now().to_rfc3339()
        ));
        report.push_str(&format!("Version: {}\n\n", env!("CARGO_PKG_VERSION")));

        if let Some(s) = panic_info.payload().downcast_ref::<&str>() {
            report.push_str(&format!("Fehlerursache (str): {}\n", s));
        } else if let Some(s) = panic_info.payload().downcast_ref::<String>() {
            report.push_str(&format!("Fehlerursache (String): {}\n", s));
        } else {
            report.push_str("Fehlerursache: Unbekannter Fehler-Typ\n");
        }

        if let Some(location) = panic_info.location() {
            report.push_str(&format!(
                "Ort: {}:{}:{}\n",
                location.file(),
                location.line(),
                location.column()
            ));
        }

        report.push_str("\nStack-Backtrace:\n");
        let backtrace = std::backtrace::Backtrace::capture();
        report.push_str(&format!("{}", backtrace));

        let base_dir = crate::portable::get_app_base_dir();
        let log_file = base_dir.join(&log_name);
        let _ = std::fs::write(log_file, &report);

        #[cfg(target_os = "windows")]
        {
            if let Ok(profile) = std::env::var("USERPROFILE") {
                let desktop_file = std::path::Path::new(&profile)
                    .join("Desktop")
                    .join(&log_name);
                let _ = std::fs::write(desktop_file, &report);
            }
        }
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_old_app_exes_count_as_leftovers() {
        for name in [
            "Adminium_v0.8.7.exe.old",
            "Adminium.exe.old",
            "adminium_latest.EXE.OLD",
        ] {
            assert!(is_leftover_old_exe(Path::new(name)), "{name}");
        }
        for name in [
            "Adminium.exe",
            "Adminium_v0.8.7.exe",
            "Setup.exe.old",
            "Adminium_notes.old",
        ] {
            assert!(!is_leftover_old_exe(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn leftovers_are_found_next_to_the_exe() {
        let dir = std::env::temp_dir().join(format!("sat_leftovers_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["Adminium_v0.8.7.exe.old", "Adminium.exe", "other.exe.old"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }

        assert_eq!(
            leftover_old_exes(&dir),
            vec![dir.join("Adminium_v0.8.7.exe.old")]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
