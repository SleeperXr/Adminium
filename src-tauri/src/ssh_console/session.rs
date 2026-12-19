//! # One Interactive SSH Session
//!
//! Connects, has the technician confirm an unknown or changed host key, logs
//! in with a password (or keyboard-interactive, as UniFi OS consoles want it),
//! opens a PTY with a shell and then shuttles bytes both ways until either
//! side ends it.
//!
//! Everything the UI needs to know arrives as [`ConsoleEvent`]s on one
//! channel; everything it sends (keystrokes, a new terminal size, closing)
//! arrives as [`Input`]. Host key answers have their own channel because they
//! are needed during the handshake, before the shell loop runs.

use super::known_hosts::{HostKeyStatus, KnownHosts};
use crate::error::AppError;
use base64::Engine as _;
use russh::client;
use russh::keys::ssh_key::HashAlg;
use russh::{ChannelMsg, Disconnect, Preferred};
use serde::Serialize;
use std::borrow::Cow;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::sync::watch;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const GREETING_TIMEOUT: Duration = Duration::from_secs(5);

/// How long the steps before the shell may take.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// The host key question: a person answers it.
    pub host_key: Duration,
    /// Every network step on its own: handshake, login, opening the shell.
    pub step: Duration,
}

impl Limits {
    pub const DEFAULT: Self = Self {
        host_key: Duration::from_secs(300),
        step: Duration::from_secs(20),
    };
}

const MIN_SIZE: u32 = 10;
const MAX_SIZE: u32 = 1000;

/// Sent to the UI.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, rename = "ConsoleEvent"))]
pub enum ConsoleEvent {
    /// Progress line before the shell runs ("Verbinde …", "Anmeldung …").
    Status { message: String },
    /// The server's key is new or changed: answer with `ssh_console_host_key`.
    HostKey {
        fingerprint: String,
        status: HostKeyStatus,
    },
    /// Logged in, the shell runs.
    Ready { fingerprint: String },
    /// Terminal output, base64 because it is raw bytes, not always UTF-8.
    Data { data: String },
    /// The session is over. `message` says why when it was not a normal exit.
    Closed {
        message: Option<String>,
        #[serde(rename = "exitCode")]
        #[cfg_attr(test, ts(rename = "exitCode"))]
        exit_code: Option<u32>,
    },
}

/// From the UI.
#[derive(Debug)]
pub enum Input {
    Data(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

pub struct Target {
    pub address: SocketAddr,
    pub username: String,
    pub password: String,
    pub cols: u32,
    pub rows: u32,
}

pub fn clamp_size(value: u32) -> u32 {
    value.clamp(MIN_SIZE, MAX_SIZE)
}

/// Decides about the server's key during the handshake.
struct ConsoleHandler {
    address: SocketAddr,
    known_hosts: Arc<Mutex<KnownHosts>>,
    events: UnboundedSender<ConsoleEvent>,
    answers: Arc<tokio::sync::Mutex<UnboundedReceiver<bool>>>,
    host_key_wait: Duration,
    /// True while the question waits for the technician, so the network
    /// clock in [`guarded`] does not run out meanwhile.
    asking: watch::Sender<bool>,
    fingerprint: Arc<Mutex<Option<String>>>,
    declined: Arc<Mutex<bool>>,
}

impl client::Handler for ConsoleHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } = server_public_key else {
            // Certificates would need a CA to check against; there is none.
            return Ok(false);
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        if let Ok(mut slot) = self.fingerprint.lock() {
            *slot = Some(fingerprint.clone());
        }

        let (status, warning) = match self.known_hosts.lock() {
            Ok(hosts) => (
                hosts.check(self.address, &fingerprint),
                hosts.warning().map(str::to_string),
            ),
            Err(_) => (HostKeyStatus::New, None),
        };
        if status == HostKeyStatus::Known {
            return Ok(true);
        }

        if let Some(message) = warning {
            let _ = self.events.send(ConsoleEvent::Status { message });
        }
        let _ = self.events.send(ConsoleEvent::HostKey {
            fingerprint: fingerprint.clone(),
            status,
        });
        self.asking.send_replace(true);
        let answer = tokio::time::timeout(self.host_key_wait, async {
            self.answers.lock().await.recv().await
        })
        .await;
        self.asking.send_replace(false);
        if !matches!(answer, Ok(Some(true))) {
            if let Ok(mut declined) = self.declined.lock() {
                *declined = true;
            }
            return Ok(false);
        }

        let saved = match self.known_hosts.lock() {
            Ok(mut hosts) => hosts.remember(self.address, &fingerprint).is_ok(),
            Err(_) => false,
        };
        if !saved {
            let _ = self.events.send(ConsoleEvent::Status {
                message: "Schlüssel bestätigt, konnte aber nicht gespeichert werden: beim \
                          nächsten Mal wird erneut gefragt."
                    .to_string(),
            });
        }
        Ok(true)
    }
}

/// The library's defaults plus the older algorithms that long-unpatched
/// Dropbear builds (UniFi, NAS, routers) still require. No inactivity limit:
/// a shell may sit idle; keepalives notice a dead peer instead.
fn client_config() -> client::Config {
    let mut kex = Preferred::DEFAULT.kex.to_vec();
    kex.extend([russh::kex::DH_G14_SHA1, russh::kex::DH_GEX_SHA1]);
    let mut cipher = Preferred::DEFAULT.cipher.to_vec();
    cipher.extend([russh::cipher::AES_256_CBC, russh::cipher::AES_128_CBC]);
    let mut mac = Preferred::DEFAULT.mac.to_vec();
    mac.extend([russh::mac::HMAC_SHA1_ETM, russh::mac::HMAC_SHA1]);

    client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        preferred: Preferred {
            kex: Cow::Owned(kex),
            cipher: Cow::Owned(cipher),
            mac: Cow::Owned(mac),
            ..Preferred::DEFAULT
        },
        ..Default::default()
    }
}

async fn connect_tcp(address: SocketAddr) -> Result<TcpStream, AppError> {
    let host = address.ip();
    let port = address.port();
    let stream = match tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(address)).await {
        Err(_) => {
            return Err(AppError::Command(format!(
                "{host} ist auf Port {port} nicht erreichbar (Zeitlimit {} s).",
                CONNECT_TIMEOUT.as_secs()
            )))
        }
        Ok(Err(err)) if err.kind() == std::io::ErrorKind::ConnectionRefused => {
            return Err(AppError::Command(format!(
                "{host} lehnt Verbindungen auf Port {port} ab: dort läuft kein SSH-Dienst."
            )))
        }
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "{host} ist auf Port {port} nicht erreichbar: {err}"
            )))
        }
        Ok(Ok(stream)) => stream,
    };
    let _ = stream.set_nodelay(true);

    // A port that answers but is not SSH would otherwise leave the handshake
    // hanging with nothing on screen.
    let mut first = [0u8; 4];
    match tokio::time::timeout(GREETING_TIMEOUT, stream.peek(&mut first)).await {
        Ok(Ok(len)) if len > 0 && b"SSH-".starts_with(&first[..len]) => Ok(stream),
        Ok(Ok(0)) | Ok(Err(_)) => Err(AppError::Command(format!(
            "{host} hat die Verbindung auf Port {port} sofort wieder geschlossen."
        ))),
        Err(_) | Ok(Ok(_)) => Err(AppError::Command(format!(
            "{host} meldet sich auf Port {port} nicht als SSH-Server."
        ))),
    }
}

/// Password first; keyboard-interactive only when password is not on offer,
/// so a wrong password costs the device one failed attempt, not two. An empty
/// password tries `none`, which some appliances accept for their console user.
async fn authenticate(
    session: &mut client::Handle<ConsoleHandler>,
    username: &str,
    password: &str,
) -> Result<bool, russh::Error> {
    const MAX_PROMPT_ROUNDS: usize = 3;

    if password.is_empty() {
        return Ok(session.authenticate_none(username).await?.success());
    }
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

fn status(events: &UnboundedSender<ConsoleEvent>, message: String) {
    let _ = events.send(ConsoleEvent::Status { message });
}

/// Why a step before the shell did not finish.
enum Stop {
    /// The tab was closed.
    Closed,
    TimedOut,
}

fn closed_early() -> AppError {
    AppError::Command("Verbindung abgebrochen.".to_string())
}

/// Runs one step before the shell until it is done, the tab is closed or it
/// took longer than `limits.step`. While `asking` says the host key question
/// is open, the clock runs on the technician's limit instead.
async fn guarded<T>(
    step: impl Future<Output = T>,
    input: &mut UnboundedReceiver<Input>,
    limits: Limits,
    mut asking: Option<&mut watch::Receiver<bool>>,
) -> Result<T, Stop> {
    tokio::pin!(step);
    let deadline = tokio::time::sleep(limits.step);
    tokio::pin!(deadline);
    let mut watching = asking.is_some();
    loop {
        tokio::select! {
            out = &mut step => return Ok(out),
            () = &mut deadline => return Err(Stop::TimedOut),
            asked = async {
                match asking.as_mut() {
                    Some(rx) => match rx.changed().await {
                        Ok(()) => Some(*rx.borrow_and_update()),
                        Err(_) => None,
                    },
                    None => std::future::pending().await,
                }
            }, if watching => {
                let wait = match asked {
                    Some(true) => limits.host_key + limits.step,
                    Some(false) => limits.step,
                    None => {
                        watching = false;
                        continue;
                    }
                };
                deadline.as_mut().reset(tokio::time::Instant::now() + wait);
            }
            // Keystrokes cannot arrive before the shell runs; only closing counts.
            command = input.recv() => {
                if matches!(command, Some(Input::Close) | None) {
                    return Err(Stop::Closed);
                }
            }
        }
    }
}

/// Runs the whole session and returns the shell's exit code, if it sent one.
/// Errors before the shell runs come back as `Err` with a technician-facing
/// message; the password never appears in one.
pub async fn run(
    target: Target,
    known_hosts: Arc<Mutex<KnownHosts>>,
    events: UnboundedSender<ConsoleEvent>,
    host_key_answers: UnboundedReceiver<bool>,
    mut input: UnboundedReceiver<Input>,
    limits: Limits,
) -> Result<Option<u32>, AppError> {
    let Target {
        address,
        username,
        password,
        cols,
        rows,
    } = target;
    let host = address.ip();

    status(&events, format!("Verbinde mit {address} …"));
    let stream = connect_tcp(address).await?;

    let fingerprint = Arc::new(Mutex::new(None));
    let declined = Arc::new(Mutex::new(false));
    let (asking_tx, mut asking) = watch::channel(false);
    let handler = ConsoleHandler {
        address,
        known_hosts,
        events: events.clone(),
        answers: Arc::new(tokio::sync::Mutex::new(host_key_answers)),
        host_key_wait: limits.host_key,
        asking: asking_tx,
        fingerprint: Arc::clone(&fingerprint),
        declined: Arc::clone(&declined),
    };

    let handshake = client::connect_stream(Arc::new(client_config()), stream, handler);
    let mut session = match guarded(handshake, &mut input, limits, Some(&mut asking)).await {
        Ok(Ok(session)) => session,
        Ok(Err(_)) if declined.lock().map(|d| *d).unwrap_or(false) => {
            return Err(AppError::Command(
                "Host-Schlüssel nicht bestätigt, Verbindung abgebrochen.".to_string(),
            ))
        }
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "SSH-Aushandlung mit {host} fehlgeschlagen: {err}"
            )))
        }
        Err(Stop::Closed) => return Err(closed_early()),
        Err(Stop::TimedOut) => {
            return Err(AppError::Command(format!(
                "{host} hat die SSH-Aushandlung nicht rechtzeitig abgeschlossen."
            )))
        }
    };

    status(&events, format!("Anmeldung als {username} …"));
    let login = authenticate(&mut session, &username, &password);
    let authenticated = match guarded(login, &mut input, limits, None).await {
        Ok(Ok(authenticated)) => authenticated,
        Ok(Err(err)) => {
            return Err(AppError::Command(format!(
                "Anmeldung an {host} fehlgeschlagen: {err}"
            )))
        }
        Err(Stop::Closed) => return Err(closed_early()),
        Err(Stop::TimedOut) => {
            return Err(AppError::Command(format!(
                "{host} hat die Anmeldung nicht rechtzeitig beantwortet."
            )))
        }
    };
    drop(password);
    if !authenticated {
        let _ = session
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;
        return Err(AppError::AuthFailed(format!(
            "{host} hat die Anmeldung abgelehnt: Benutzer oder Passwort stimmen nicht."
        )));
    }

    let opening = async {
        let channel = session
            .channel_open_session()
            .await
            .map_err(|e| AppError::Command(format!("Sitzung auf {host} nicht geöffnet: {e}")))?;
        channel
            .request_pty(
                false,
                "xterm-256color",
                clamp_size(cols),
                clamp_size(rows),
                0,
                0,
                &[],
            )
            .await
            .map_err(|e| AppError::Command(format!("Terminal auf {host} nicht geöffnet: {e}")))?;
        channel
            .request_shell(false)
            .await
            .map_err(|e| AppError::Command(format!("Shell auf {host} nicht gestartet: {e}")))?;
        Ok::<_, AppError>(channel)
    };
    let mut channel = match guarded(opening, &mut input, limits, None).await {
        Ok(opened) => opened?,
        Err(Stop::Closed) => return Err(closed_early()),
        Err(Stop::TimedOut) => {
            return Err(AppError::Command(format!(
                "{host} hat nach der Anmeldung keine Sitzung geöffnet (Zeitlimit {} s).",
                limits.step.as_secs()
            )))
        }
    };

    let key = fingerprint
        .lock()
        .ok()
        .and_then(|f| f.clone())
        .unwrap_or_default();
    let _ = events.send(ConsoleEvent::Ready { fingerprint: key });

    let engine = base64::engine::general_purpose::STANDARD;
    let mut exit_code = None;
    loop {
        tokio::select! {
            message = channel.wait() => match message {
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    let _ = events.send(ConsoleEvent::Data { data: engine.encode(&data[..]) });
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => exit_code = Some(exit_status),
                Some(ChannelMsg::Eof) => {}
                Some(ChannelMsg::Close) | None => break,
                Some(_) => {}
            },
            command = input.recv() => match command {
                Some(Input::Data(bytes)) => {
                    if channel.data_bytes(bytes).await.is_err() {
                        break;
                    }
                }
                Some(Input::Resize { cols, rows }) => {
                    let _ = channel.window_change(clamp_size(cols), clamp_size(rows), 0, 0).await;
                }
                Some(Input::Close) | None => break,
            },
        }
    }
    let _ = channel.close().await;
    let _ = session
        .disconnect(Disconnect::ByApplication, "", "en")
        .await;
    Ok(exit_code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc::unbounded_channel;

    const SECRET: &str = "geheim-4711";

    /// A shell in this process: `pi` / [`SECRET`], greets, echoes what it
    /// receives in capitals, and ends with exit code 7 on `exit\r`.
    #[derive(Clone, Default)]
    struct FakeShell {
        sizes: Arc<Mutex<Vec<(u32, u32)>>>,
        logins: Arc<Mutex<u32>>,
        /// Accepts the login but never answers the request for a session.
        stall_open: bool,
    }

    impl russh::server::Server for FakeShell {
        type Handler = Self;
        fn new_client(&mut self, _: Option<SocketAddr>) -> Self {
            self.clone()
        }
    }

    impl russh::server::Handler for FakeShell {
        type Error = russh::Error;

        async fn auth_password(
            &mut self,
            user: &str,
            password: &str,
        ) -> Result<russh::server::Auth, Self::Error> {
            *self.logins.lock().unwrap() += 1;
            Ok(if user == "pi" && password == SECRET {
                russh::server::Auth::Accept
            } else {
                russh::server::Auth::reject()
            })
        }

        async fn channel_open_session(
            &mut self,
            _channel: russh::Channel<russh::server::Msg>,
            reply: russh::server::ChannelOpenHandle,
            _session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            if self.stall_open {
                tokio::time::sleep(Duration::from_secs(30)).await;
            }
            reply.accept().await;
            Ok(())
        }

        async fn pty_request(
            &mut self,
            channel: russh::ChannelId,
            _term: &str,
            cols: u32,
            rows: u32,
            _pw: u32,
            _ph: u32,
            _modes: &[(russh::Pty, u32)],
            session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            self.sizes.lock().unwrap().push((cols, rows));
            session.channel_success(channel)?;
            Ok(())
        }

        async fn shell_request(
            &mut self,
            channel: russh::ChannelId,
            session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            session.data(channel, b"welcome\r\n".to_vec())?;
            Ok(())
        }

        async fn window_change_request(
            &mut self,
            _channel: russh::ChannelId,
            cols: u32,
            rows: u32,
            _pw: u32,
            _ph: u32,
            _session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            self.sizes.lock().unwrap().push((cols, rows));
            Ok(())
        }

        async fn data(
            &mut self,
            channel: russh::ChannelId,
            data: &[u8],
            session: &mut russh::server::Session,
        ) -> Result<(), Self::Error> {
            if data == b"exit\r" {
                session.exit_status_request(channel, 7)?;
                session.eof(channel)?;
                session.close(channel)?;
            } else {
                session.data(channel, data.to_ascii_uppercase())?;
            }
            Ok(())
        }
    }

    async fn start_shell() -> (SocketAddr, FakeShell) {
        start_shell_with(FakeShell::default()).await
    }

    async fn start_shell_with(shell: FakeShell) -> (SocketAddr, FakeShell) {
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
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = socket.local_addr().unwrap();
        let mut server = shell.clone();
        tokio::spawn(async move {
            let _ = server.run_on_socket(config, &socket).await;
        });
        (address, shell)
    }

    fn known_hosts(name: &str) -> Arc<Mutex<KnownHosts>> {
        let dir = std::env::temp_dir().join(format!(
            "admintool-ssh-console-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        Arc::new(Mutex::new(KnownHosts::load(&dir.join("hosts.json"))))
    }

    struct Running {
        events: UnboundedReceiver<ConsoleEvent>,
        answers: UnboundedSender<bool>,
        input: UnboundedSender<Input>,
        done: tokio::task::JoinHandle<Result<Option<u32>, AppError>>,
    }

    const TEST_LIMITS: Limits = Limits {
        host_key: Duration::from_secs(5),
        step: Duration::from_secs(5),
    };

    fn start(address: SocketAddr, password: &str, hosts: Arc<Mutex<KnownHosts>>) -> Running {
        start_with(address, password, hosts, TEST_LIMITS)
    }

    fn start_with(
        address: SocketAddr,
        password: &str,
        hosts: Arc<Mutex<KnownHosts>>,
        limits: Limits,
    ) -> Running {
        let (events_tx, events) = unbounded_channel();
        let (answers, answers_rx) = unbounded_channel();
        let (input, input_rx) = unbounded_channel();
        let target = Target {
            address,
            username: "pi".to_string(),
            password: password.to_string(),
            cols: 120,
            rows: 40,
        };
        let done = tokio::spawn(run(target, hosts, events_tx, answers_rx, input_rx, limits));
        Running {
            events,
            answers,
            input,
            done,
        }
    }

    /// The next event that is not a status line.
    async fn next(events: &mut UnboundedReceiver<ConsoleEvent>) -> ConsoleEvent {
        loop {
            let event = tokio::time::timeout(Duration::from_secs(5), events.recv())
                .await
                .expect("event in time")
                .expect("channel open");
            if !matches!(event, ConsoleEvent::Status { .. }) {
                return event;
            }
        }
    }

    fn decoded(event: ConsoleEvent) -> String {
        match event {
            ConsoleEvent::Data { data } => String::from_utf8(
                base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .unwrap(),
            )
            .unwrap(),
            other => panic!("expected data, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn a_session_asks_for_the_new_key_then_runs_the_shell() {
        let (address, shell) = start_shell().await;
        let hosts = known_hosts("full");
        let mut s = start(address, SECRET, Arc::clone(&hosts));

        let ConsoleEvent::HostKey {
            fingerprint,
            status,
        } = next(&mut s.events).await
        else {
            panic!("host key question first");
        };
        assert_eq!(status, HostKeyStatus::New);
        assert!(fingerprint.starts_with("SHA256:"));
        s.answers.send(true).unwrap();

        assert_eq!(
            next(&mut s.events).await,
            ConsoleEvent::Ready {
                fingerprint: fingerprint.clone()
            }
        );
        assert_eq!(decoded(next(&mut s.events).await), "welcome\r\n");

        s.input.send(Input::Data(b"ls".to_vec())).unwrap();
        assert_eq!(decoded(next(&mut s.events).await), "LS");

        s.input.send(Input::Resize { cols: 90, rows: 3 }).unwrap();
        s.input.send(Input::Data(b"exit\r".to_vec())).unwrap();
        assert_eq!(s.done.await.unwrap().unwrap(), Some(7));

        // 120x40 at the start, then the resize with rows raised to the minimum.
        assert_eq!(*shell.sizes.lock().unwrap(), vec![(120, 40), (90, 10)]);
        assert_eq!(
            hosts.lock().unwrap().check(address, &fingerprint),
            HostKeyStatus::Known
        );
    }

    #[tokio::test]
    async fn a_known_key_is_not_asked_again() {
        let (address, _shell) = start_shell().await;
        let hosts = known_hosts("known");

        let mut first = start(address, SECRET, Arc::clone(&hosts));
        assert!(matches!(
            next(&mut first.events).await,
            ConsoleEvent::HostKey { .. }
        ));
        first.answers.send(true).unwrap();
        assert!(matches!(
            next(&mut first.events).await,
            ConsoleEvent::Ready { .. }
        ));
        first.input.send(Input::Close).unwrap();
        assert_eq!(first.done.await.unwrap().unwrap(), None);

        let mut second = start(address, SECRET, hosts);
        assert!(matches!(
            next(&mut second.events).await,
            ConsoleEvent::Ready { .. }
        ));
        second.input.send(Input::Close).unwrap();
        second.done.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn a_declined_key_stops_before_the_password_is_sent() {
        let (address, shell) = start_shell().await;
        let mut s = start(address, SECRET, known_hosts("declined"));

        assert!(matches!(
            next(&mut s.events).await,
            ConsoleEvent::HostKey { .. }
        ));
        s.answers.send(false).unwrap();

        let err = s.done.await.unwrap().unwrap_err();
        assert!(err.to_string().contains("nicht bestätigt"), "{err}");
        assert_eq!(*shell.logins.lock().unwrap(), 0);
    }

    #[tokio::test]
    async fn a_changed_key_names_the_one_confirmed_before() {
        let (address, _shell) = start_shell().await;
        let hosts = known_hosts("changed");
        hosts
            .lock()
            .unwrap()
            .remember(address, "SHA256:alt")
            .unwrap();
        let mut s = start(address, SECRET, hosts);

        let ConsoleEvent::HostKey { status, .. } = next(&mut s.events).await else {
            panic!("host key question");
        };
        assert_eq!(
            status,
            HostKeyStatus::Changed {
                previous: "SHA256:alt".to_string()
            }
        );
        s.answers.send(false).unwrap();
        assert!(s.done.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn a_wrong_password_is_an_auth_failure_without_the_password() {
        let (address, _shell) = start_shell().await;
        let mut s = start(address, "falsch-0815", known_hosts("wrong"));
        assert!(matches!(
            next(&mut s.events).await,
            ConsoleEvent::HostKey { .. }
        ));
        s.answers.send(true).unwrap();

        let err = s.done.await.unwrap().unwrap_err();
        assert_eq!(err.kind(), "AuthFailed");
        assert!(!err.to_string().contains("falsch-0815"));
    }

    #[tokio::test]
    async fn a_closed_port_names_the_port() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);

        let s = start(address, SECRET, known_hosts("closed"));
        let err = s.done.await.unwrap().unwrap_err();
        assert!(
            err.to_string()
                .contains(&format!("Port {}", address.port())),
            "{err}"
        );
    }

    #[tokio::test]
    async fn a_port_that_is_not_ssh_is_an_error_not_a_hang() {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").await;
                tokio::time::sleep(Duration::from_secs(10)).await;
            }
        });

        let s = start(address, SECRET, known_hosts("http"));
        let err = s.done.await.unwrap().unwrap_err();
        assert!(err.to_string().contains("nicht als SSH-Server"), "{err}");
    }

    /// Says hello like an SSH server, then never says anything again.
    async fn quiet_after_greeting() -> SocketAddr {
        use tokio::io::AsyncWriteExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let _ = stream.write_all(b"SSH-2.0-quiet\r\n").await;
                tokio::time::sleep(Duration::from_secs(30)).await;
            }
        });
        address
    }

    async fn ended_within(s: Running, limit: Duration) -> Result<Option<u32>, AppError> {
        tokio::time::timeout(limit, s.done)
            .await
            .expect("session ended in time")
            .unwrap()
    }

    #[tokio::test]
    async fn a_server_that_goes_quiet_after_its_greeting_times_out_on_the_network_limit() {
        let address = quiet_after_greeting().await;
        let limits = Limits {
            host_key: Duration::from_secs(30),
            step: Duration::from_millis(300),
        };
        let s = start_with(address, SECRET, known_hosts("quiet"), limits);

        let err = ended_within(s, Duration::from_secs(3)).await.unwrap_err();
        assert!(err.to_string().contains("nicht rechtzeitig"), "{err}");
    }

    #[tokio::test]
    async fn closing_the_tab_during_the_handshake_ends_it_at_once() {
        let address = quiet_after_greeting().await;
        let limits = Limits {
            host_key: Duration::from_secs(30),
            step: Duration::from_secs(30),
        };
        let s = start_with(address, SECRET, known_hosts("close-early"), limits);
        tokio::time::sleep(Duration::from_millis(100)).await;
        s.input.send(Input::Close).unwrap();

        let err = ended_within(s, Duration::from_secs(2)).await.unwrap_err();
        assert!(err.to_string().contains("abgebrochen"), "{err}");
    }

    #[tokio::test]
    async fn a_slow_answer_to_the_host_key_question_is_not_a_network_timeout() {
        let (address, _shell) = start_shell().await;
        let limits = Limits {
            host_key: Duration::from_secs(5),
            step: Duration::from_millis(300),
        };
        let mut s = start_with(address, SECRET, known_hosts("slow-answer"), limits);
        assert!(matches!(
            next(&mut s.events).await,
            ConsoleEvent::HostKey { .. }
        ));

        tokio::time::sleep(Duration::from_millis(900)).await;
        s.answers.send(true).unwrap();
        assert!(matches!(
            next(&mut s.events).await,
            ConsoleEvent::Ready { .. }
        ));
        s.input.send(Input::Close).unwrap();
        s.done.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn a_server_that_never_opens_the_session_times_out() {
        let (address, _shell) = start_shell_with(FakeShell {
            stall_open: true,
            ..FakeShell::default()
        })
        .await;
        let limits = Limits {
            host_key: Duration::from_secs(5),
            step: Duration::from_secs(1),
        };
        let mut s = start_with(address, SECRET, known_hosts("stall"), limits);
        assert!(matches!(
            next(&mut s.events).await,
            ConsoleEvent::HostKey { .. }
        ));
        s.answers.send(true).unwrap();

        let err = ended_within(s, Duration::from_secs(4)).await.unwrap_err();
        assert!(err.to_string().contains("keine Sitzung"), "{err}");
    }

    #[tokio::test]
    async fn a_damaged_key_list_is_mentioned_before_the_question() {
        let (address, _shell) = start_shell().await;
        let dir = std::env::temp_dir().join(format!(
            "admintool-ssh-console-{}-damaged",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("hosts.json");
        std::fs::write(&path, "{kaputt").unwrap();
        let mut s = start(
            address,
            SECRET,
            Arc::new(Mutex::new(KnownHosts::load(&path))),
        );

        let mut warned = false;
        loop {
            let event = tokio::time::timeout(Duration::from_secs(5), s.events.recv())
                .await
                .unwrap()
                .unwrap();
            match event {
                ConsoleEvent::Status { message } if message.contains("beschädigt") => {
                    warned = true
                }
                ConsoleEvent::HostKey { .. } => break,
                _ => {}
            }
        }
        assert!(warned);
        s.answers.send(false).unwrap();
        assert!(s.done.await.unwrap().is_err());
    }

    #[test]
    fn terminal_sizes_stay_in_a_sane_range() {
        assert_eq!(clamp_size(0), 10);
        assert_eq!(clamp_size(80), 80);
        assert_eq!(clamp_size(u32::MAX), 1000);
    }
}
