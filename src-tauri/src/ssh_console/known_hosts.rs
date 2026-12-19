//! # Host Keys the Technician Has Confirmed
//!
//! Trust on first use, like `ssh.exe`, but in the tool's own file
//! (`config/ssh_known_hosts.json` next to the EXE) instead of the user's
//! `~/.ssh/known_hosts`: a customer's devices have no business in the
//! technician's personal file, and a portable tool keeps its state with it.
//!
//! The file maps `host:port` to the SHA-256 fingerprint as `ssh-keygen -l`
//! prints it, e.g. `{"192.168.1.20:22": "SHA256:w59YsXy+k4…"}`.

use serde::Serialize;
use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

/// What the stored entry says about the key a server just presented.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, rename = "HostKeyStatus"))]
pub enum HostKeyStatus {
    /// Same key as last time.
    Known,
    /// Never connected to this address and port before.
    New,
    /// A different key than the confirmed one: device reset or replaced, or
    /// someone in between.
    Changed { previous: String },
}

pub struct KnownHosts {
    path: PathBuf,
    entries: BTreeMap<String, String>,
    /// Set when the file existed but could not be used. Shown with the next
    /// host key question, because every key then looks new.
    warning: Option<String>,
    /// The file could not be read and not be set aside either: writing would
    /// destroy whatever is in it, so confirmations stay in memory only.
    frozen: bool,
}

pub fn host_entry(address: SocketAddr) -> String {
    address.to_string()
}

impl KnownHosts {
    /// A missing file counts as empty. A damaged one is set aside under a new
    /// name before anything is written, so no confirmed key is lost silently;
    /// the session still starts, with the warning shown to the technician.
    pub fn load(path: &Path) -> Self {
        let mut hosts = Self {
            path: path.to_path_buf(),
            entries: BTreeMap::new(),
            warning: None,
            frozen: false,
        };
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return hosts,
            Err(err) => {
                hosts.frozen = true;
                hosts.warning = Some(format!(
                    "Die Liste bestätigter Host-Schlüssel ({}) ist nicht lesbar: {err}. \
                     Alle Schlüssel gelten deshalb als neu und werden nicht gespeichert.",
                    path.display()
                ));
                return hosts;
            }
        };
        match serde_json::from_str(&text) {
            Ok(entries) => hosts.entries = entries,
            Err(_) => {
                let aside = set_aside_name(path);
                match std::fs::rename(path, &aside) {
                    Ok(()) => {
                        hosts.warning = Some(format!(
                            "Die Liste bestätigter Host-Schlüssel war beschädigt und wurde als {} \
                             gesichert. Alle Schlüssel gelten deshalb als neu: einen \
                             Fingerabdruck vor dem Bestätigen am Gerät prüfen.",
                            aside.display()
                        ))
                    }
                    Err(err) => {
                        hosts.frozen = true;
                        hosts.warning = Some(format!(
                            "Die Liste bestätigter Host-Schlüssel ({}) ist beschädigt und konnte \
                             nicht gesichert werden: {err}. Alle Schlüssel gelten als neu und \
                             werden nicht gespeichert.",
                            path.display()
                        ));
                    }
                }
            }
        }
        hosts
    }

    /// Why the stored keys could not be used, if they could not.
    pub fn warning(&self) -> Option<&str> {
        self.warning.as_deref()
    }

    pub fn check(&self, address: SocketAddr, fingerprint: &str) -> HostKeyStatus {
        match self.entries.get(&host_entry(address)) {
            None => HostKeyStatus::New,
            Some(known) if known == fingerprint => HostKeyStatus::Known,
            Some(known) => HostKeyStatus::Changed {
                previous: known.clone(),
            },
        }
    }

    /// Stores the key and writes the file at once. The new content goes to a
    /// temporary file first and replaces the old one in a single rename, so
    /// an interrupted write leaves the previous list intact.
    pub fn remember(&mut self, address: SocketAddr, fingerprint: &str) -> std::io::Result<()> {
        self.entries
            .insert(host_entry(address), fingerprint.to_string());
        if self.frozen {
            return Err(std::io::Error::other(
                "Liste bestätigter Host-Schlüssel ist nicht beschreibbar",
            ));
        }
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let text = serde_json::to_string_pretty(&self.entries).map_err(std::io::Error::other)?;
        let temp = self.path.with_extension("json.tmp");
        std::fs::write(&temp, text)?;
        std::fs::rename(&temp, &self.path).map_err(|err| {
            let _ = std::fs::remove_file(&temp);
            err
        })
    }
}

/// `ssh_known_hosts.json` → `ssh_known_hosts.broken-<unix seconds>.json`.
fn set_aside_name(path: &Path) -> PathBuf {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    path.with_extension(format!("broken-{stamp}.json"))
}

/// `config/ssh_known_hosts.json` in the tool's base directory.
pub fn default_path() -> PathBuf {
    crate::portable::get_app_base_dir()
        .join("config")
        .join("ssh_known_hosts.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "admintool-known-hosts-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir.join("config").join("ssh_known_hosts.json")
    }

    const AP: &str = "192.168.1.20:22";

    #[test]
    fn a_new_host_is_new_then_known_after_confirmation() {
        let path = temp_file("new");
        let address: SocketAddr = AP.parse().unwrap();
        let mut hosts = KnownHosts::load(&path);
        assert_eq!(hosts.check(address, "SHA256:aaa"), HostKeyStatus::New);

        hosts.remember(address, "SHA256:aaa").unwrap();

        // Read back from disk: the confirmation survives a restart.
        let reloaded = KnownHosts::load(&path);
        assert_eq!(reloaded.check(address, "SHA256:aaa"), HostKeyStatus::Known);
    }

    #[test]
    fn a_different_key_is_reported_with_the_old_one() {
        let path = temp_file("changed");
        let address: SocketAddr = AP.parse().unwrap();
        let mut hosts = KnownHosts::load(&path);
        hosts.remember(address, "SHA256:aaa").unwrap();

        assert_eq!(
            hosts.check(address, "SHA256:bbb"),
            HostKeyStatus::Changed {
                previous: "SHA256:aaa".to_string()
            }
        );
    }

    #[test]
    fn the_port_is_part_of_the_entry() {
        let path = temp_file("port");
        let mut hosts = KnownHosts::load(&path);
        hosts.remember(AP.parse().unwrap(), "SHA256:aaa").unwrap();

        let other_port: SocketAddr = "192.168.1.20:2222".parse().unwrap();
        assert_eq!(hosts.check(other_port, "SHA256:zzz"), HostKeyStatus::New);
    }

    #[test]
    fn a_missing_file_is_empty_without_a_warning() {
        let hosts = KnownHosts::load(&temp_file("missing"));
        assert_eq!(
            hosts.check(AP.parse().unwrap(), "SHA256:aaa"),
            HostKeyStatus::New
        );
        assert_eq!(hosts.warning(), None);
    }

    #[test]
    fn a_broken_file_is_set_aside_not_overwritten() {
        let path = temp_file("broken");
        let dir = path.parent().unwrap().to_path_buf();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, "{kaputt").unwrap();

        let mut hosts = KnownHosts::load(&path);
        assert_eq!(
            hosts.check(AP.parse().unwrap(), "SHA256:aaa"),
            HostKeyStatus::New
        );
        assert!(hosts.warning().unwrap().contains("gesichert"));

        hosts.remember(AP.parse().unwrap(), "SHA256:aaa").unwrap();
        let aside: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("broken-"))
            .collect();
        assert_eq!(aside.len(), 1);
        assert_eq!(std::fs::read_to_string(aside[0].path()).unwrap(), "{kaputt");
        assert_eq!(
            KnownHosts::load(&path).check(AP.parse().unwrap(), "SHA256:aaa"),
            HostKeyStatus::Known
        );
    }

    #[test]
    fn an_unreadable_file_is_never_written() {
        // A directory where the file should be: reading fails, not with NotFound.
        let path = temp_file("unreadable");
        std::fs::create_dir_all(&path).unwrap();

        let mut hosts = KnownHosts::load(&path);
        assert!(hosts.warning().unwrap().contains("nicht lesbar"));
        assert!(hosts.remember(AP.parse().unwrap(), "SHA256:aaa").is_err());
        assert!(path.is_dir());
    }

    #[test]
    fn writing_leaves_no_temporary_file_behind() {
        let path = temp_file("atomic");
        let mut hosts = KnownHosts::load(&path);
        hosts.remember(AP.parse().unwrap(), "SHA256:aaa").unwrap();
        hosts.remember(AP.parse().unwrap(), "SHA256:bbb").unwrap();

        assert!(!path.with_extension("json.tmp").exists());
        assert_eq!(
            KnownHosts::load(&path).check(AP.parse().unwrap(), "SHA256:bbb"),
            HostKeyStatus::Known
        );
    }
}
