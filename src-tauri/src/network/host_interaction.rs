//! # Host Remote Interaction & Power Management

use crate::error::AppError;
use std::net::IpAddr;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

pub async fn reboot_system() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("shutdown.exe")
            .args(["/r", "/t", "0"])
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Only supported on Windows".to_string())
    }
}

/// Opens a remote tool for a scanned host. `ip` is typed so that nothing but
/// an address can reach the `cmd /c start` command lines below.
pub async fn interact_with_host(ip: IpAddr, action: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;

        match action.as_str() {
            "rdp" => {
                Command::new("mstsc.exe")
                    .arg(format!("/v:{}", ip))
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            // "ssh" lives in `open_ssh_terminal`: without a user, ssh.exe
            // logs in with the Windows account name.
            "powershell" => {
                Command::new("cmd.exe")
                    .args([
                        "/c",
                        "start",
                        "powershell",
                        "-NoExit",
                        "-Command",
                        &format!("Enter-PSSession -ComputerName {}", ip),
                    ])
                    .creation_flags(0x08000000)
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            "share" => {
                Command::new("explorer.exe")
                    .arg(format!("\\\\{}", ip))
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            "ping" => {
                Command::new("cmd.exe")
                    .args(["/c", "start", "cmd", "/k", &format!("ping {} -t", ip)])
                    .creation_flags(0x08000000)
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            _ => return Err("Ungültige Aktion".to_string()),
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (ip, action);
        Err("Only supported on Windows".to_string())
    }
}

const DEFAULT_SSH_PORT: u16 = 22;

/// The `ssh.exe` call for a scanned host. Host key checking stays on here: a
/// server or NAS keeps its key, and a changed one is worth the warning.
pub fn ssh_command_line(host: &str, username: &str, port: u16) -> String {
    if port == DEFAULT_SSH_PORT {
        format!("ssh {username}@{host}")
    } else {
        format!("ssh -p {port} {username}@{host}")
    }
}

/// An IP address or a DNS name as typed into the dialog, trimmed. Anything
/// else (spaces, `user@host`, URLs, a leading `-`) is refused before it can
/// reach a resolver.
pub fn validate_host(raw: &str) -> Result<&str, AppError> {
    let host = raw.trim();
    let invalid = || {
        AppError::InvalidInput(format!(
            "Host ungültig: „{host}“. Erlaubt sind eine IP-Adresse oder ein Name wie switch01.firma.local."
        ))
    };
    if host.is_empty() {
        return Err(AppError::InvalidInput(
            "Bitte einen Host angeben (IP-Adresse oder Name).".to_string(),
        ));
    }
    if host.parse::<IpAddr>().is_ok() {
        return Ok(host);
    }
    let label_ok = |label: &str| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    };
    let name = host.strip_suffix('.').unwrap_or(host);
    if host.len() > 253 || !name.split('.').all(label_ok) {
        return Err(invalid());
    }
    Ok(host)
}

/// A plain account name: letters, digits, `.`, `_`, `-`, not starting with
/// `-` (that would be read as an ssh option), at most 32 characters. It ends
/// up on a `cmd.exe` command line, so nothing else gets through.
pub fn validate_ssh_user(username: &str) -> Result<&str, AppError> {
    let username = username.trim();
    let valid = !username.is_empty()
        && username.chars().count() <= 32
        && !username.starts_with('-')
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if valid {
        Ok(username)
    } else {
        Err(AppError::InvalidInput(
            "SSH-Benutzer ungültig. Erlaubt sind Buchstaben, Ziffern, Punkt, Unterstrich und \
             Bindestrich (höchstens 32 Zeichen)."
                .to_string(),
        ))
    }
}

/// Opens a console window with an SSH session as `username`.
pub fn open_ssh_terminal(host: &str, username: &str, port: u16) -> Result<(), AppError> {
    let host = validate_host(host)?;
    let username = validate_ssh_user(username)?;
    if port == 0 {
        return Err(AppError::InvalidInput(
            "Port muss eine Zahl von 1 bis 65535 sein.".to_string(),
        ));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd.exe")
            .args([
                "/c",
                "start",
                "cmd",
                "/k",
                &ssh_command_line(host, username, port),
            ])
            .creation_flags(0x08000000)
            .spawn()
            .map(|_| ())
            .map_err(|e| AppError::Command(format!("Terminal konnte nicht geöffnet werden: {e}")))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (host, username, port);
        Err(AppError::Command("Only supported on Windows".to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOST: &str = "192.168.1.20";

    #[test]
    fn host_accepts_addresses_and_names() {
        assert_eq!(validate_host(" 192.168.100.2 ").unwrap(), "192.168.100.2");
        assert_eq!(validate_host("fe80::1").unwrap(), "fe80::1");
        assert_eq!(validate_host("switch01").unwrap(), "switch01");
        assert_eq!(
            validate_host("nas-01.firma.local.").unwrap(),
            "nas-01.firma.local."
        );
    }

    #[test]
    fn host_refuses_everything_else() {
        for bad in [
            "",
            "  ",
            "-oProxyCommand=x",
            "root@10.0.0.1",
            "ssh://10.0.0.1",
            "a b",
            "host..local",
            "-host",
            "host-",
            &"a".repeat(64),
        ] {
            assert!(validate_host(bad).is_err(), "{bad:?} should be refused");
        }
    }

    #[test]
    fn the_session_logs_in_as_the_given_user() {
        assert_eq!(ssh_command_line(HOST, "pi", 22), "ssh pi@192.168.1.20");
    }

    #[test]
    fn a_port_other_than_22_is_passed_on() {
        assert_eq!(
            ssh_command_line(HOST, "root", 2222),
            "ssh -p 2222 root@192.168.1.20"
        );
    }

    #[test]
    fn user_names_with_shell_characters_and_port_zero_are_refused() {
        for (user, port) in [
            ("pi & calc", 22),
            ("", 22),
            ("-oProxyCommand=x", 22),
            ("pi", 0),
        ] {
            assert_eq!(
                open_ssh_terminal(HOST, user, port).unwrap_err().kind(),
                "InvalidInput",
                "{user:?} {port}"
            );
        }
    }

    #[test]
    fn plain_account_names_pass_trimmed() {
        assert_eq!(
            validate_ssh_user(" site-admin_1.x ").unwrap(),
            "site-admin_1.x"
        );
        assert!(validate_ssh_user(&"a".repeat(32)).is_ok());
        assert!(validate_ssh_user(&"a".repeat(33)).is_err());
        for bad in ["a b", "a@b", "a\"b", "a;b", "a|b", "%USERNAME%"] {
            assert!(validate_ssh_user(bad).is_err(), "{bad:?}");
        }
    }

    #[tokio::test]
    async fn ssh_is_no_longer_a_host_action_without_a_user() {
        assert!(interact_with_host(HOST.parse().unwrap(), "ssh".to_string())
            .await
            .is_err());
    }
}
