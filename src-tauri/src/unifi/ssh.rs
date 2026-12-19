//! # SSH Access to UniFi Devices
//!
//! Runs one command per connection with user name and password, which is how
//! a technician talks to an access point or switch that is not (or no longer)
//! reachable through its controller. `set-inform` is the main use: it tells a
//! device which controller to report to.
//!
//! Windows' own `ssh.exe` cannot be handed a password, hence the built-in
//! client (`russh`).
//!
//! ## Host keys are not verified
//! A UniFi device generates a new host key on every factory reset and there is
//! no place a technician could have learned the right one beforehand, so the
//! key is accepted and its fingerprint is reported back for display. The
//! password therefore travels to whoever answers on that address; this tool is
//! meant for the local network the technician is standing in.
//!
//! ## Nothing here keeps the password
//! It is passed in per call, used for one authentication and dropped. Error
//! messages are built from the address and the library's error only.

use crate::error::AppError;
use russh::client;
use russh::keys::ssh_key::HashAlg;
use russh::{ChannelMsg, Disconnect, Preferred};
use serde::Serialize;
use std::borrow::Cow;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpStream;

pub const SSH_PORT: u16 = 22;
const INFORM_PORT: u16 = 8080;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(25);
const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const MAX_COMMAND_CHARS: usize = 500;
const MAX_USERNAME_CHARS: usize = 32;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SshOutput {
    /// The command line that ran on the device.
    pub command: String,
    pub stdout: String,
    pub stderr: String,
    /// `None` when the device closed the channel without reporting one.
    pub exit_code: Option<u32>,
    /// SHA-256 fingerprint of the key the device presented (not verified):
    /// the SSH host key, or the TLS certificate when `via_tls` is set.
    pub host_key: Option<String>,
    /// The request went over the TLS adoption route instead of SSH (see
    /// [`super::tls_adopt`]); no command ran, so there is no exit code.
    pub via_tls: bool,
}

/// Turns what a technician types as "controller" into the inform URL.
/// A bare host or `host:port` becomes `http://host:8080/inform`; a full
/// `http(s)://host[:port]/inform` URL is kept.
///
/// The result is pasted into a shell command on the device, so only host
/// names, IPv4 addresses and a port get through.
pub fn inform_url(controller: &str) -> Result<String, AppError> {
    let invalid = || {
        AppError::InvalidInput(
            "Controller-Adresse ungültig. Erlaubt sind Hostname oder IPv4-Adresse, optional mit \
             Port, z. B. 192.168.1.5 oder unifi.firma.local:8080."
                .to_string(),
        )
    };
    let input = controller.trim();

    let (scheme, rest, has_scheme) = if let Some(rest) = input.strip_prefix("http://") {
        ("http", rest, true)
    } else if let Some(rest) = input.strip_prefix("https://") {
        ("https", rest, true)
    } else {
        ("http", input, false)
    };

    let authority = match rest.split_once('/') {
        None => rest,
        Some((authority, path)) if has_scheme && (path.is_empty() || path == "inform") => authority,
        Some(_) => return Err(invalid()),
    };

    let (host, port) = match authority.split_once(':') {
        None => (authority, None),
        Some((host, port)) => match port.parse::<u16>() {
            Ok(port) if port != 0 => (host, Some(port)),
            _ => return Err(invalid()),
        },
    };
    if !is_hostname(host) {
        return Err(invalid());
    }

    // UniFi devices report to plain HTTP on 8080 unless told otherwise.
    let port = port.or((scheme == "http").then_some(INFORM_PORT));
    Ok(match port {
        Some(port) => format!("{scheme}://{host}:{port}/inform"),
        None => format!("{scheme}://{host}/inform"),
    })
}

/// A DNS name or IPv4 address: dot-separated labels of letters, digits and
/// inner hyphens. Nothing a shell assigns a meaning to passes.
fn is_hostname(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
}

/// The name also ends up on a `cmd.exe` command line (see [`open_terminal`]).
pub fn validate_username(username: &str) -> Result<&str, AppError> {
    let username = username.trim();
    let valid = !username.is_empty()
        && username.chars().count() <= MAX_USERNAME_CHARS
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

pub fn validate_command(command: &str) -> Result<&str, AppError> {
    let command = command.trim();
    if command.is_empty() {
        return Err(AppError::InvalidInput("Kein Befehl angegeben.".to_string()));
    }
    if command.chars().count() > MAX_COMMAND_CHARS || command.chars().any(char::is_control) {
        return Err(AppError::InvalidInput(format!(
            "Befehl ungültig: eine Zeile, höchstens {MAX_COMMAND_CHARS} Zeichen."
        )));
    }
    Ok(command)
}

/// `mca-cli-op` is the form of `set-inform` that works without the
/// interactive device shell. `url` must come from [`inform_url`].
pub fn set_inform_command(url: &str) -> String {
    format!("mca-cli-op set-inform {url}")
}

/// Wraps a command so it runs with the device's shell profile loaded.
///
/// A command sent over SSH runs in a plain `sh -c` with Dropbear's minimal
/// `PATH` and without the profile. The shortcuts a technician knows from an
/// interactive session (`info`, `set-inform`, …) only exist once the profile
/// is loaded: on a U6 access point `info` answered "ash: info: not found"
/// otherwise. A login shell (`sh -lc`) fixed that but also printed the
/// Ubiquiti banner and the legal notice before every output.
///
/// So the profile is sourced with its output discarded, and the command
/// follows on its own line: the shell parses one line at a time, so aliases
/// the profile defines are known by the time the command is read. Single
/// quotes inside the command are escaped the POSIX way, so the command
/// reaches the device exactly as typed.
pub fn device_shell_command(command: &str) -> String {
    const PROFILE: &str = ". /etc/profile >/dev/null 2>&1; \
                           [ -f \"$HOME/.profile\" ] && . \"$HOME/.profile\" >/dev/null 2>&1";
    format!("sh -c '{PROFILE}\n{}'", command.replace('\'', r"'\''"))
}

/// What the device sent on port 22 before the client said anything.
#[derive(Debug, PartialEq)]
enum Greeting {
    /// The SSH identification line, as every SSH server sends right away.
    Ssh,
    /// Nothing: the service waits for the client to speak first, like the
    /// TLS service the Flex Mini runs on port 22.
    Silent,
    /// The connection was closed before anything arrived.
    Closed,
    /// Something other than SSH.
    Other,
}

/// How long a silent port is given before it counts as [`Greeting::Silent`].
/// Dropbear and OpenSSH greet within milliseconds; a Flex Mini kept quiet
/// for five seconds and then closed.
const GREETING_WAIT: Duration = Duration::from_secs(3);

/// Looks at the first bytes without consuming them, so the SSH client still
/// reads the identification line itself.
async fn read_greeting(stream: &TcpStream, wait: Duration) -> Greeting {
    let mut first = [0u8; 4];
    match tokio::time::timeout(wait, stream.peek(&mut first)).await {
        Err(_) => Greeting::Silent,
        Ok(Ok(0)) | Ok(Err(_)) => Greeting::Closed,
        Ok(Ok(len)) if b"SSH-".starts_with(&first[..len]) => Greeting::Ssh,
        Ok(Ok(_)) => Greeting::Other,
    }
}

/// Device output as display text: line endings normalised, terminal escape
/// sequences and other control characters removed.
pub fn sanitize_output(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => {
                // CSI sequence: ESC [ parameters, closed by a byte in @..~.
                // Any other escape is two characters long.
                if chars.next() == Some('[') {
                    for follow in chars.by_ref() {
                        if ('@'..='~').contains(&follow) {
                            break;
                        }
                    }
                }
            }
            '\n' | '\t' => out.push(c),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.truncate(out.trim_end().len());
    out
}

struct AcceptAnyHostKey {
    fingerprint: Arc<Mutex<Option<String>>>,
}

impl client::Handler for AcceptAnyHostKey {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        if let russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } = server_public_key {
            if let Ok(mut slot) = self.fingerprint.lock() {
                *slot = Some(key.fingerprint(HashAlg::Sha256).to_string());
            }
        }
        // See the module documentation for why every key is accepted.
        Ok(true)
    }
}

/// The library's defaults plus the older algorithms that the Dropbear builds
/// of long-unpatched UniFi firmware still require.
fn client_config() -> client::Config {
    let mut kex = Preferred::DEFAULT.kex.to_vec();
    kex.extend([russh::kex::DH_G14_SHA1, russh::kex::DH_GEX_SHA1]);
    let mut cipher = Preferred::DEFAULT.cipher.to_vec();
    cipher.extend([russh::cipher::AES_256_CBC, russh::cipher::AES_128_CBC]);
    let mut mac = Preferred::DEFAULT.mac.to_vec();
    mac.extend([russh::mac::HMAC_SHA1_ETM, russh::mac::HMAC_SHA1]);

    client::Config {
        inactivity_timeout: Some(COMMAND_TIMEOUT + CONNECT_TIMEOUT),
        preferred: Preferred {
            kex: Cow::Owned(kex),
            cipher: Cow::Owned(cipher),
            mac: Cow::Owned(mac),
            ..Preferred::DEFAULT
        },
        ..Default::default()
    }
}

/// Logs in with a password, runs `command` and returns what it printed.
pub async fn run_command(
    address: SocketAddr,
    username: &str,
    password: &str,
    command: &str,
) -> Result<SshOutput, AppError> {
    let username = validate_username(username)?;
    let command = validate_command(command)?;
    let host = address.ip();

    let fingerprint = Arc::new(Mutex::new(None));
    let handler = AcceptAnyHostKey {
        fingerprint: Arc::clone(&fingerprint),
    };

    // Three steps with their own message each, because "Disconnected" alone
    // told the technician nothing: two UniFi switches accepted the TCP
    // connection on port 22 and then hung up without ever sending the SSH
    // identification line.
    let deadline = tokio::time::Instant::now() + CONNECT_TIMEOUT;
    let stream = match tokio::time::timeout_at(deadline, TcpStream::connect(address)).await {
        Err(_) => {
            return Err(AppError::Command(format!(
                "{host} ist auf Port 22 nicht erreichbar (Zeitlimit {} s).",
                CONNECT_TIMEOUT.as_secs()
            )))
        }
        Ok(Err(err)) if err.kind() == std::io::ErrorKind::ConnectionRefused => {
            return Err(AppError::Command(format!(
                "{host} lehnt Verbindungen auf Port 22 ab: SSH ist dort nicht eingeschaltet."
            )))
        }
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "{host} ist auf Port 22 nicht erreichbar: {err}"
            )))
        }
        Ok(Ok(stream)) => stream,
    };
    let _ = stream.set_nodelay(true);

    // Decided by what the port does before the client speaks, not by how the
    // handshake fails: a reset or a slow handshake also happens on real SSH
    // servers (Dropbear over its connection limit, a busy device), and only a
    // port that waits silently is the TLS service of an SSH-less switch.
    match read_greeting(&stream, GREETING_WAIT).await {
        Greeting::Ssh => {}
        Greeting::Silent => {
            return Err(AppError::NoSsh(format!(
                "{host} nimmt die Verbindung auf Port 22 an, schweigt aber, statt sich als \
                 SSH-Server zu melden. So verhalten sich Switches ohne SSH wie der USW Flex \
                 Mini: Set-Inform funktioniert bei ihnen trotzdem, die Konsole nicht."
            )))
        }
        Greeting::Closed => {
            return Err(AppError::Command(format!(
                "{host} hat die Verbindung auf Port 22 sofort wieder geschlossen, ohne sich zu \
                 melden. Das passiert zum Beispiel, wenn noch zu viele Verbindungen offen sind: \
                 kurz warten und erneut versuchen."
            )))
        }
        Greeting::Other => {
            return Err(AppError::Command(format!(
                "{host} meldet sich auf Port 22 nicht als SSH-Server."
            )))
        }
    }
    if password.is_empty() {
        return Err(AppError::AuthFailed(format!(
            "{host} spricht SSH und braucht dafür das Passwort."
        )));
    }

    let handshake = client::connect_stream(Arc::new(client_config()), stream, handler);
    let mut session = match tokio::time::timeout_at(deadline, handshake).await {
        Err(_) => {
            return Err(AppError::Command(format!(
                "Die SSH-Aushandlung mit {host} war nicht rechtzeitig fertig (Zeitlimit {} s).",
                CONNECT_TIMEOUT.as_secs()
            )))
        }
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "SSH-Aushandlung mit {host} fehlgeschlagen: {err}"
            )))
        }
        Ok(Ok(session)) => session,
    };

    let login = authenticate(&mut session, username, password);
    let authenticated = match tokio::time::timeout_at(deadline, login).await {
        Err(_) => {
            return Err(AppError::Command(format!(
                "{host} hat die Anmeldung nicht rechtzeitig beantwortet (Zeitlimit {} s).",
                CONNECT_TIMEOUT.as_secs()
            )))
        }
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "Anmeldung an {host} fehlgeschlagen: {err}"
            )))
        }
        Ok(Ok(authenticated)) => authenticated,
    };
    if !authenticated {
        let _ = session
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;
        return Err(AppError::AuthFailed(format!(
            "{host} hat die Anmeldung abgelehnt – Benutzer oder Passwort stimmen nicht."
        )));
    }

    let run = async {
        let mut channel = session.channel_open_session().await?;
        channel.exec(true, device_shell_command(command)).await?;

        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        let mut exit_code = None;
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { ref data } => append_capped(&mut stdout, data),
                ChannelMsg::ExtendedData { ref data, ext: 1 } => append_capped(&mut stderr, data),
                // More output may still follow the exit status.
                ChannelMsg::ExitStatus { exit_status } => exit_code = Some(exit_status),
                _ => {}
            }
        }
        Ok::<_, russh::Error>((stdout, stderr, exit_code))
    };
    let outcome = tokio::time::timeout(COMMAND_TIMEOUT, run).await;
    let _ = session
        .disconnect(Disconnect::ByApplication, "", "en")
        .await;

    let (stdout, stderr, exit_code) = match outcome {
        Err(_) => {
            return Err(AppError::Command(format!(
                "Der Befehl auf {host} war nach {} s nicht fertig und wurde abgebrochen.",
                COMMAND_TIMEOUT.as_secs()
            )))
        }
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "Befehl auf {host} fehlgeschlagen: {err}"
            )))
        }
        Ok(Ok(result)) => result,
    };

    let host_key = fingerprint.lock().ok().and_then(|slot| slot.clone());
    Ok(SshOutput {
        command: command.to_string(),
        stdout: sanitize_output(&stdout),
        stderr: sanitize_output(&stderr),
        exit_code,
        host_key,
        via_tls: false,
    })
}

/// Access points and switches take the password as SSH `password`
/// authentication. UniFi OS consoles (gateways, Cloud Keys) do not offer that
/// method at all and ask for the same password through `keyboard-interactive`
/// prompts instead (seen on a UDR running 11.1).
///
/// The second method is only tried when the first was not on offer, so a wrong
/// password costs the device one failed attempt, not two.
async fn authenticate(
    session: &mut client::Handle<AcceptAnyHostKey>,
    username: &str,
    password: &str,
) -> Result<bool, russh::Error> {
    const MAX_PROMPT_ROUNDS: usize = 3;

    match session.authenticate_password(username, password).await? {
        client::AuthResult::Success => return Ok(true),
        client::AuthResult::Failure {
            remaining_methods, ..
        } => {
            let password_offered = remaining_methods.contains(&russh::MethodKind::Password);
            let prompts_offered =
                remaining_methods.contains(&russh::MethodKind::KeyboardInteractive);
            if password_offered || !prompts_offered {
                return Ok(false);
            }
        }
    }

    let mut reply = session
        .authenticate_keyboard_interactive_start(username, None)
        .await?;
    for _ in 0..MAX_PROMPT_ROUNDS {
        match reply {
            client::KeyboardInteractiveAuthResponse::Success => return Ok(true),
            client::KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
            client::KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                let answers = vec![password.to_string(); prompts.len()];
                reply = session
                    .authenticate_keyboard_interactive_respond(answers)
                    .await?;
            }
        }
    }
    Ok(matches!(
        reply,
        client::KeyboardInteractiveAuthResponse::Success
    ))
}

/// The `ssh.exe` call for an interactive session.
///
/// Host key checking is switched off and the user's `known_hosts` is neither
/// read nor written: a device that was reset or replaced since the last visit
/// would otherwise stop the session with "REMOTE HOST IDENTIFICATION HAS
/// CHANGED", and a customer's device key has no business in the technician's
/// own file. This matches the built-in client, see the module documentation.
///
/// The log level stays at the default on purpose: `LogLevel=ERROR` also hid
/// "Connection closed by …", and a device that hung up left nothing but an
/// empty console window.
pub fn terminal_command_line(ip: IpAddr, username: &str) -> String {
    format!(
        "ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL -o ConnectTimeout=10 {username}@{ip}"
    )
}

fn append_capped(buffer: &mut Vec<u8>, data: &[u8]) {
    let room = MAX_OUTPUT_BYTES.saturating_sub(buffer.len());
    buffer.extend_from_slice(&data[..data.len().min(room)]);
}

/// Opens a console window with Windows' own SSH client for an interactive
/// session. The password is typed there; `ssh.exe` accepts none from outside.
pub fn open_terminal(ip: IpAddr, username: &str) -> Result<(), AppError> {
    let username = validate_username(username)?;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd.exe")
            .args([
                "/c",
                "start",
                "cmd",
                "/k",
                &terminal_command_line(ip, username),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| AppError::Command(format!("Terminal konnte nicht geöffnet werden: {e}")))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (ip, username);
        Err(AppError::Command("Only supported on Windows".to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpListener;

    #[test]
    fn inform_url_completes_a_bare_host() {
        assert_eq!(
            inform_url("192.168.1.5").unwrap(),
            "http://192.168.1.5:8080/inform"
        );
        assert_eq!(
            inform_url("  unifi.firma.local ").unwrap(),
            "http://unifi.firma.local:8080/inform"
        );
        assert_eq!(
            inform_url("unifi:8081").unwrap(),
            "http://unifi:8081/inform"
        );
    }

    #[test]
    fn inform_url_keeps_a_full_url() {
        assert_eq!(
            inform_url("http://10.0.0.2:8080/inform").unwrap(),
            "http://10.0.0.2:8080/inform"
        );
        assert_eq!(
            inform_url("https://unifi.example.com/inform").unwrap(),
            "https://unifi.example.com/inform"
        );
        // Scheme and host without the path: the path is implied.
        assert_eq!(
            inform_url("http://10.0.0.2").unwrap(),
            "http://10.0.0.2:8080/inform"
        );
    }

    #[test]
    fn inform_url_rejects_anything_a_shell_would_interpret() {
        for hostile in [
            "",
            "   ",
            "10.0.0.2; reboot",
            "$(reboot)",
            "host`id`",
            "a b",
            "10.0.0.2|sh",
            "10.0.0.2&&id",
            "host\nreboot",
            "-oProxyCommand=id",
            "host'",
            "host\"",
            "http://user@host/inform",
            "http://host/inform?x=1",
            "http://host/other",
            "http://host/inform/../x",
            "ftp://host/inform",
            "host:0",
            "host:99999",
            "host:port",
            "[::1]",
            ".",
            "host..name",
        ] {
            let err = inform_url(hostile).expect_err(hostile);
            assert_eq!(err.kind(), "InvalidInput", "{hostile:?}");
            assert!(!err.to_string().is_empty(), "{hostile:?}");
        }
    }

    #[test]
    fn inform_url_rejects_overlong_hosts() {
        assert!(inform_url(&"a".repeat(254)).is_err());
    }

    #[test]
    fn usernames_are_limited_to_plain_account_names() {
        assert_eq!(validate_username("ubnt").unwrap(), "ubnt");
        assert_eq!(
            validate_username(" site-admin_1.x ").unwrap(),
            "site-admin_1.x"
        );
        for bad in ["", "ubnt;id", "-lroot", "a b", "a@b", "a&b", "a\"b"] {
            assert_eq!(
                validate_username(bad).expect_err(bad).kind(),
                "InvalidInput"
            );
        }
        assert!(validate_username(&"a".repeat(33)).is_err());
    }

    #[test]
    fn commands_must_be_one_non_empty_line() {
        assert_eq!(validate_command("  info ").unwrap(), "info");
        assert!(validate_command("").is_err());
        assert!(validate_command("   ").is_err());
        assert!(validate_command("info\nreboot").is_err());
        assert!(validate_command("info\0").is_err());
        assert!(validate_command(&"a".repeat(501)).is_err());
    }

    #[test]
    fn set_inform_uses_the_non_interactive_cli() {
        assert_eq!(
            set_inform_command("http://10.0.0.2:8080/inform"),
            "mca-cli-op set-inform http://10.0.0.2:8080/inform"
        );
    }

    #[test]
    fn output_is_cleaned_for_display() {
        assert_eq!(
            sanitize_output(b"ok\r\n\x1b[1;31mfett\x1b[0m\x07\tTab\x00"),
            "ok\nfett\tTab"
        );
        // Not valid UTF-8: replaced, never a panic.
        assert_eq!(sanitize_output(&[b'a', 0xFF, b'b']), "a\u{FFFD}b");
        assert_eq!(sanitize_output(b""), "");
    }

    #[test]
    fn appended_output_stops_at_the_cap() {
        let mut buffer = Vec::new();
        append_capped(&mut buffer, &vec![b'x'; MAX_OUTPUT_BYTES - 10]);
        append_capped(&mut buffer, &[b'y'; 100]);
        append_capped(&mut buffer, &[b'z'; 100]);
        assert_eq!(buffer.len(), MAX_OUTPUT_BYTES);
    }

    const SECRET: &str = "geheim-4711";

    #[tokio::test]
    async fn a_closed_port_is_reported_without_the_password() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);

        let err = run_command(address, "ubnt", SECRET, "info")
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "Command");
        assert!(err.to_string().contains("127.0.0.1"));
        assert!(!err.to_string().contains(SECRET));
    }

    #[tokio::test]
    async fn a_service_that_is_not_ssh_is_an_error_not_a_hang() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").await;
            }
        });

        let err = run_command(address, "ubnt", SECRET, "info")
            .await
            .unwrap_err();

        // A service that talks, just not SSH, is no Flex Mini: no TLS route.
        assert_eq!(err.kind(), "Command");
        assert!(err.to_string().contains("nicht als SSH-Server"), "{err}");
        assert!(!err.to_string().contains(SECRET));
    }

    #[tokio::test]
    async fn invalid_input_is_rejected_before_any_connection() {
        let address: SocketAddr = "127.0.0.1:1".parse().unwrap();
        for (user, password, command) in [("ubnt;id", SECRET, "info"), ("ubnt", SECRET, "a\nb")] {
            let err = run_command(address, user, password, command)
                .await
                .unwrap_err();
            assert_eq!(err.kind(), "InvalidInput");
        }
    }

    /// An SSH server in this process standing in for a device: accepts
    /// `ubnt` / [`SECRET`] and answers every command with a fixed pattern.
    #[derive(Clone)]
    struct FakeDevice;

    impl russh::server::Server for FakeDevice {
        type Handler = Self;
        fn new_client(&mut self, _: Option<SocketAddr>) -> Self {
            self.clone()
        }
    }

    impl russh::server::Handler for FakeDevice {
        type Error = russh::Error;

        async fn auth_password(
            &mut self,
            user: &str,
            password: &str,
        ) -> Result<russh::server::Auth, Self::Error> {
            Ok(if user == "ubnt" && password == SECRET {
                russh::server::Auth::Accept
            } else if user == "root" {
                // A UniFi OS console: the password method is not on offer.
                russh::server::Auth::Reject {
                    proceed_with_methods: Some(russh::MethodSet::from(
                        &[russh::MethodKind::KeyboardInteractive][..],
                    )),
                    partial_success: false,
                }
            } else {
                russh::server::Auth::reject()
            })
        }

        async fn auth_keyboard_interactive<'a>(
            &'a mut self,
            user: &str,
            _submethods: &str,
            response: Option<russh::server::Response<'a>>,
        ) -> Result<russh::server::Auth, Self::Error> {
            let Some(mut answers) = response else {
                return Ok(russh::server::Auth::Partial {
                    name: Cow::Borrowed(""),
                    instructions: Cow::Borrowed(""),
                    prompts: Cow::Owned(vec![(Cow::Borrowed("Password: "), false)]),
                });
            };
            let answer = answers.next().map(|bytes| bytes.to_vec());
            Ok(
                if user == "root" && answer.as_deref() == Some(SECRET.as_bytes()) {
                    russh::server::Auth::Accept
                } else {
                    russh::server::Auth::reject()
                },
            )
        }

        async fn channel_open_session(
            &mut self,
            _channel: russh::Channel<russh::server::Msg>,
            reply: russh::server::ChannelOpenHandle,
            _session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            reply.accept().await;
            Ok(())
        }

        async fn exec_request(
            &mut self,
            channel: russh::ChannelId,
            data: &[u8],
            session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            let echoed = format!("ran: {}\r\n", String::from_utf8_lossy(data));
            session.data(channel, echoed.into_bytes())?;
            session.extended_data(channel, 1, b"warn: test\n".to_vec())?;
            session.exit_status_request(channel, 3)?;
            session.eof(channel)?;
            session.close(channel)?;
            Ok(())
        }
    }

    async fn start_fake_device() -> SocketAddr {
        use russh::server::Server as _;
        let config = Arc::new(russh::server::Config {
            auth_rejection_time: Duration::from_millis(1),
            auth_rejection_time_initial: Some(Duration::from_millis(1)),
            keys: vec![russh::keys::PrivateKey::random(
                &mut rand::rng(),
                russh::keys::Algorithm::Ed25519,
            )
            .expect("test host key")],
            ..Default::default()
        });
        let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = socket.local_addr().unwrap();
        tokio::spawn(async move {
            let mut device = FakeDevice;
            let _ = device.run_on_socket(config, &socket).await;
        });
        address
    }

    #[tokio::test]
    async fn a_command_returns_output_exit_code_and_host_key() {
        let address = start_fake_device().await;

        let output = run_command(address, "ubnt", SECRET, " info ")
            .await
            .unwrap();

        assert_eq!(output.command, "info");
        assert_eq!(
            output.stdout,
            format!("ran: {}", device_shell_command("info"))
        );
        assert_eq!(output.stderr, "warn: test");
        assert_eq!(output.exit_code, Some(3));
        assert!(!output.via_tls);
        assert!(output.host_key.unwrap().starts_with("SHA256:"));
    }

    #[tokio::test]
    async fn a_wrong_password_is_an_auth_failure_that_does_not_repeat_it() {
        let address = start_fake_device().await;

        let err = run_command(address, "ubnt", "falsch-0815", "info")
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "AuthFailed");
        assert!(!err.to_string().contains("falsch-0815"));
    }

    #[tokio::test]
    async fn set_inform_reaches_the_device_as_one_command() {
        let address = start_fake_device().await;
        let command = set_inform_command(&inform_url("unifi.firma.local").unwrap());

        let output = run_command(address, "ubnt", SECRET, &command)
            .await
            .unwrap();

        assert_eq!(
            output.stdout,
            format!("ran: {}", device_shell_command(&command))
        );
    }

    #[tokio::test]
    async fn a_console_offering_only_keyboard_interactive_takes_the_password_there() {
        let address = start_fake_device().await;

        let output = run_command(address, "root", SECRET, "info").await.unwrap();

        assert_eq!(
            output.stdout,
            format!("ran: {}", device_shell_command("info"))
        );
    }

    #[tokio::test]
    async fn a_wrong_password_at_a_keyboard_interactive_console_is_an_auth_failure() {
        let address = start_fake_device().await;

        let err = run_command(address, "root", "falsch-0815", "info")
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "AuthFailed");
    }

    #[test]
    fn the_terminal_session_leaves_the_users_known_hosts_alone() {
        let ip: IpAddr = "192.168.1.20".parse().unwrap();
        assert_eq!(
            terminal_command_line(ip, "ubnt"),
            "ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL -o ConnectTimeout=10 ubnt@192.168.1.20"
        );
    }

    #[test]
    fn commands_get_the_profile_without_its_banner() {
        let profile = ". /etc/profile >/dev/null 2>&1; \
                       [ -f \"$HOME/.profile\" ] && . \"$HOME/.profile\" >/dev/null 2>&1";
        assert_eq!(
            device_shell_command("info"),
            format!("sh -c '{profile}\ninfo'")
        );
        assert_eq!(
            device_shell_command("echo 'a b' | grep a"),
            format!("sh -c '{profile}\necho '\\''a b'\\'' | grep a'")
        );
    }

    #[tokio::test]
    async fn a_port_that_closes_at_once_is_not_taken_for_a_switch_without_ssh() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            // Accept and close at once, as an SSH server over its connection limit does.
            while let Ok((stream, _)) = listener.accept().await {
                drop(stream);
            }
        });

        let err = run_command(address, "ubnt", SECRET, "info")
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "Command");
        assert!(
            err.to_string().contains("sofort wieder geschlossen"),
            "{err}"
        );
    }

    #[tokio::test]
    async fn a_port_that_stays_silent_is_a_switch_without_ssh() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            // Accept and wait for the client to speak first, as the TLS
            // service of a Flex Mini does.
            let mut held = Vec::new();
            while let Ok((stream, _)) = listener.accept().await {
                held.push(stream);
            }
        });

        let err = run_command(address, "ubnt", SECRET, "info")
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "NoSsh");
        assert!(err.to_string().contains("Flex Mini"), "{err}");
    }

    #[tokio::test]
    async fn an_empty_password_is_asked_for_once_ssh_answers() {
        let address = start_fake_device().await;

        let err = run_command(address, "ubnt", "", "info").await.unwrap_err();

        assert_eq!(err.kind(), "AuthFailed");
        assert!(err.to_string().contains("Passwort"), "{err}");
    }

    #[tokio::test]
    async fn a_closed_port_says_that_ssh_is_off() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);

        let err = run_command(address, "ubnt", SECRET, "info")
            .await
            .unwrap_err();

        assert!(err.to_string().contains("Port 22"), "{err}");
    }

    #[test]
    fn the_terminal_refuses_a_user_name_with_shell_characters() {
        let ip: IpAddr = "192.168.1.20".parse().unwrap();
        assert_eq!(
            open_terminal(ip, "ubnt & calc").unwrap_err().kind(),
            "InvalidInput"
        );
    }
}
