//! # Built-in SSH Console
//!
//! An interactive SSH terminal inside the tool, so a session no longer depends
//! on `ssh.exe` in a console window: the password can be typed into the tool's
//! own dialog, legacy algorithms of old appliances are on offer, and host keys
//! are confirmed in the UI and kept in the tool's own file ([`known_hosts`]).
//!
//! `ssh_console_open` returns a session id at once and reports everything else
//! as [`ConsoleEvent`]s on the channel it was given; the other commands feed
//! keystrokes, sizes and host key answers to that session.

pub mod known_hosts;
pub mod session;

use crate::error::AppError;
use known_hosts::KnownHosts;
use session::{ConsoleEvent, Input, Target};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

struct Controls {
    input: UnboundedSender<Input>,
    host_key: UnboundedSender<bool>,
}

pub struct SshConsoleState {
    sessions: Arc<Mutex<HashMap<u32, Controls>>>,
    next_id: AtomicU32,
    known_hosts: Arc<Mutex<KnownHosts>>,
}

impl SshConsoleState {
    pub fn new() -> Self {
        Self {
            sessions: Arc::default(),
            next_id: AtomicU32::new(1),
            known_hosts: Arc::new(Mutex::new(KnownHosts::load(&known_hosts::default_path()))),
        }
    }

    fn with_session<T>(&self, id: u32, act: impl FnOnce(&Controls) -> T) -> Result<T, AppError> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::Command("Sitzungsliste nicht lesbar.".to_string()))?;
        sessions
            .get(&id)
            .map(act)
            .ok_or_else(|| AppError::NotFound("Diese SSH-Sitzung ist beendet.".to_string()))
    }
}

impl Default for SshConsoleState {
    fn default() -> Self {
        Self::new()
    }
}

/// Starts a session and returns its id. Progress, the host key question,
/// output and the end all arrive on `on_event`.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // one call from the UI, every field needed
pub async fn ssh_console_open(
    state: State<'_, SshConsoleState>,
    host: String,
    port: u16,
    username: String,
    password: String,
    cols: u32,
    rows: u32,
    on_event: Channel<ConsoleEvent>,
) -> Result<u32, AppError> {
    let host = crate::network::host_interaction::validate_host(&host)?.to_string();
    let username = crate::network::host_interaction::validate_ssh_user(&username)?.to_string();
    if port == 0 {
        return Err(AppError::InvalidInput(
            "Port muss eine Zahl von 1 bis 65535 sein.".to_string(),
        ));
    }

    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let (input, input_rx) = unbounded_channel();
    let (host_key, host_key_rx) = unbounded_channel();
    state
        .sessions
        .lock()
        .map_err(|_| AppError::Command("Sitzungsliste nicht lesbar.".to_string()))?
        .insert(id, Controls { input, host_key });

    let sessions = Arc::clone(&state.sessions);
    let known_hosts = Arc::clone(&state.known_hosts);

    tauri::async_runtime::spawn(async move {
        let (events, mut events_rx) = unbounded_channel();
        let forward_to = on_event.clone();
        // Ends once the session and its handler dropped every sender, so
        // `Closed` below comes after the last output. The handler lives in
        // the SSH library's own task, which may outlast a failed handshake
        // until keepalives give up; `Closed` waits for it only briefly.
        let forwarder = tauri::async_runtime::spawn(async move {
            while let Some(event) = events_rx.recv().await {
                let _ = forward_to.send(event);
            }
        });

        let outcome = match resolve(&host, port, &events).await {
            Ok(address) => {
                let target = Target {
                    address,
                    username,
                    password,
                    cols,
                    rows,
                };
                session::run(
                    target,
                    known_hosts,
                    events,
                    host_key_rx,
                    input_rx,
                    session::Limits::DEFAULT,
                )
                .await
            }
            Err(err) => {
                drop(events);
                Err(err)
            }
        };
        let _ = tokio::time::timeout(FLUSH_WAIT, forwarder).await;

        if let Ok(mut sessions) = sessions.lock() {
            sessions.remove(&id);
        }
        let closed = match outcome {
            Ok(exit_code) => ConsoleEvent::Closed {
                message: None,
                exit_code,
            },
            Err(err) => ConsoleEvent::Closed {
                message: Some(err.to_string()),
                exit_code: None,
            },
        };
        let _ = on_event.send(closed);
    });

    Ok(id)
}

const RESOLVE_TIMEOUT: Duration = Duration::from_secs(8);
/// How long `Closed` waits for output still on its way to the UI.
const FLUSH_WAIT: Duration = Duration::from_secs(2);

/// The address to connect to. Names are looked up through Windows, IPv4
/// first because most appliances only listen there.
async fn resolve(
    host: &str,
    port: u16,
    events: &UnboundedSender<ConsoleEvent>,
) -> Result<SocketAddr, AppError> {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Ok(SocketAddr::new(ip, port));
    }
    let _ = events.send(ConsoleEvent::Status {
        message: format!("Löse {host} auf …"),
    });
    let not_found = || AppError::NotFound(format!("Host „{host}“ nicht gefunden (DNS)."));
    let addresses: Vec<SocketAddr> =
        match tokio::time::timeout(RESOLVE_TIMEOUT, tokio::net::lookup_host((host, port))).await {
            Ok(Ok(found)) => found.collect(),
            _ => return Err(not_found()),
        };
    addresses
        .iter()
        .find(|a| a.is_ipv4())
        .or_else(|| addresses.first())
        .copied()
        .ok_or_else(not_found)
}

/// Keystrokes and pasted text, as xterm.js hands them over.
#[tauri::command]
pub fn ssh_console_write(
    state: State<'_, SshConsoleState>,
    id: u32,
    data: String,
) -> Result<(), AppError> {
    state.with_session(id, |c| {
        let _ = c.input.send(Input::Data(data.into_bytes()));
    })
}

#[tauri::command]
pub fn ssh_console_resize(
    state: State<'_, SshConsoleState>,
    id: u32,
    cols: u32,
    rows: u32,
) -> Result<(), AppError> {
    state.with_session(id, |c| {
        let _ = c.input.send(Input::Resize { cols, rows });
    })
}

/// The technician's answer to a `hostKey` event.
#[tauri::command]
pub fn ssh_console_host_key(
    state: State<'_, SshConsoleState>,
    id: u32,
    accept: bool,
) -> Result<(), AppError> {
    state.with_session(id, |c| {
        let _ = c.host_key.send(accept);
    })
}

/// Ends a session. Closing one that already ended is not an error.
#[tauri::command]
pub fn ssh_console_close(state: State<'_, SshConsoleState>, id: u32) -> Result<(), AppError> {
    let _ = state.with_session(id, |c| {
        let _ = c.input.send(Input::Close);
        // A pending host key question counts as declined.
        let _ = c.host_key.send(false);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn literal_addresses_skip_the_resolver() {
        let (events, mut rx) = unbounded_channel();
        let address = resolve("10.1.2.3", 2222, &events).await.unwrap();
        assert_eq!(address, "10.1.2.3:2222".parse().unwrap());
        drop(events);
        assert!(rx.recv().await.is_none(), "no status for a plain address");
    }

    #[tokio::test]
    async fn localhost_resolves_to_loopback() {
        let (events, _rx) = unbounded_channel();
        let address = resolve("localhost", 22, &events).await.unwrap();
        assert!(address.ip().is_loopback());
        assert_eq!(address.port(), 22);
    }

    #[tokio::test]
    async fn unknown_names_name_the_host() {
        let (events, _rx) = unbounded_channel();
        let err = resolve("gibt-es-nicht.invalid", 22, &events)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("gibt-es-nicht.invalid"));
    }
}
