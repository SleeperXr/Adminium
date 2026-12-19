//! # WinMTR Diagnostic Engine
//!
//! Continuous multi-hop traceroute and ping diagnostics tool for Windows.
//! Discovers intermediate routers along the path using incremental TTL ICMP probes,
//! and continuously measures round-trip time, packet loss percentage, best/average/worst latency.

use super::types::{MtrHopState, MtrParams, NetworkState};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
#[repr(C)]
struct IpOptionInformation {
    ttl: u8,
    tos: u8,
    flags: u8,
    options_size: u8,
    options_data: *mut u8,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct IcmpEchoReply {
    address: u32,
    status: u32,
    round_trip_time: u32,
    data_size: u16,
    reserved: u16,
    data: *mut u8,
    options: IpOptionInformation,
}

#[cfg(target_os = "windows")]
#[link(name = "iphlpapi")]
extern "system" {
    fn IcmpCreateFile() -> isize;
    fn IcmpCloseHandle(icmp_handle: isize) -> i32;
    fn IcmpSendEcho(
        icmp_handle: isize,
        destination_address: u32,
        request_data: *const u8,
        request_size: u16,
        request_options: *const IpOptionInformation,
        reply_buffer: *mut u8,
        reply_size: u32,
        timeout: u32,
    ) -> u32;
}

/// RAII wrapper for Windows IcmpHandle ensuring safe cleanup.
#[cfg(target_os = "windows")]
pub(super) struct SafeIcmpHandle(isize);

#[cfg(target_os = "windows")]
impl SafeIcmpHandle {
    fn new() -> Option<Self> {
        // Safety: IcmpCreateFile initializes an ICMP socket context in Windows kernel.
        let handle = unsafe { IcmpCreateFile() };
        if handle == -1 || handle == 0 {
            None
        } else {
            Some(Self(handle))
        }
    }
}

#[cfg(target_os = "windows")]
impl Drop for SafeIcmpHandle {
    fn drop(&mut self) {
        if self.0 != -1 && self.0 != 0 {
            // Safety: Handle is valid and only closed once upon drop.
            unsafe {
                let _ = IcmpCloseHandle(self.0);
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub(super) type IcmpHandle = Arc<SafeIcmpHandle>;
#[cfg(not(target_os = "windows"))]
pub(super) type IcmpHandle = Arc<()>;

#[cfg(target_os = "windows")]
pub(super) fn open_icmp_handle() -> Option<IcmpHandle> {
    SafeIcmpHandle::new().map(Arc::new)
}

#[cfg(not(target_os = "windows"))]
pub(super) fn open_icmp_handle() -> Option<IcmpHandle> {
    Some(Arc::new(()))
}

/// Probe response from a single ICMP echo with specific TTL.
#[derive(Debug, Clone)]
pub struct ProbeReply {
    pub ip: Option<Ipv4Addr>,
    pub rtt_ms: u32,
    pub reached_target: bool,
    pub timed_out: bool,
}

/// Sends a single ICMP echo request with specified TTL.
#[cfg(target_os = "windows")]
pub(super) fn send_icmp_probe_ttl(
    handle: &SafeIcmpHandle,
    dest_ip: Ipv4Addr,
    ttl: u8,
    timeout_ms: u32,
) -> ProbeReply {
    let options = IpOptionInformation {
        ttl,
        tos: 0,
        flags: 0,
        options_size: 0,
        options_data: std::ptr::null_mut(),
    };

    let send_data = b"AdminToolWinMTRProbeData32Bytes!";
    let reply_size = 4096u32;
    let mut reply_buffer = vec![0u8; reply_size as usize];

    // Windows IcmpSendEcho destination_address is u32 in network/little-endian format matching IPv4 octets
    let dest_u32 = u32::from_ne_bytes(dest_ip.octets());

    // Safety: SafeIcmpHandle guarantees a valid handle; pointers point to valid stack/heap buffers.
    let ret = unsafe {
        IcmpSendEcho(
            handle.0,
            dest_u32,
            send_data.as_ptr(),
            send_data.len() as u16,
            &options,
            reply_buffer.as_mut_ptr(),
            reply_size,
            timeout_ms,
        )
    };

    if ret == 0 {
        return ProbeReply {
            ip: None,
            rtt_ms: 0,
            reached_target: false,
            timed_out: true,
        };
    }

    // Safety: IcmpSendEcho succeeded, reply_buffer contains valid IcmpEchoReply
    let reply = unsafe { &*(reply_buffer.as_ptr() as *const IcmpEchoReply) };
    let reply_ip = Ipv4Addr::from(reply.address.to_ne_bytes());
    let is_target = reply_ip == dest_ip;
    let is_ttl_expired = reply.status == 11013; // IP_TTL_EXPIRED_TRANSIT

    if is_target || is_ttl_expired || reply.status == 0 {
        ProbeReply {
            ip: Some(reply_ip),
            rtt_ms: reply.round_trip_time.max(1),
            reached_target: is_target,
            timed_out: false,
        }
    } else {
        ProbeReply {
            ip: if reply.address != 0 {
                Some(reply_ip)
            } else {
                None
            },
            rtt_ms: reply.round_trip_time,
            reached_target: false,
            timed_out: true,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn send_icmp_probe_ttl(
    _handle: &(),
    dest_ip: Ipv4Addr,
    ttl: u8,
    _timeout_ms: u32,
) -> ProbeReply {
    ProbeReply {
        ip: Some(dest_ip),
        rtt_ms: 10 + ttl as u32,
        reached_target: ttl >= 3,
        timed_out: false,
    }
}

/// Resolves a hostname or IP string to an IPv4 address.
async fn resolve_target_ipv4(target: &str) -> Result<Ipv4Addr, String> {
    let trimmed = target.trim();
    if let Ok(ip) = trimmed.parse::<Ipv4Addr>() {
        return Ok(ip);
    }
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        match ip {
            IpAddr::V4(v4) => return Ok(v4),
            IpAddr::V6(_) => return Err("WinMTR unterstützt derzeit IPv4-Ziele.".to_string()),
        }
    }

    // Resolve domain name to IPv4
    let lookup_res = tokio::net::lookup_host((trimmed, 80)).await;
    match lookup_res {
        Ok(mut addrs) => {
            for addr in addrs.by_ref() {
                if let IpAddr::V4(v4) = addr.ip() {
                    return Ok(v4);
                }
            }
            Err(format!("Keine IPv4-Adresse für '{}' gefunden.", trimmed))
        }
        Err(e) => Err(format!(
            "DNS-Auflösung für '{}' fehlgeschlagen: {}",
            trimmed, e
        )),
    }
}

/// Clamped settings of one WinMTR run.
struct MtrSettings {
    interval: Duration,
    max_hops: u8,
    resolve_names: bool,
}

impl MtrSettings {
    fn from_params(params: &MtrParams) -> Self {
        Self {
            interval: Duration::from_millis(params.interval_ms.unwrap_or(1000).clamp(200, 10000)),
            max_hops: params.max_hops.unwrap_or(30).clamp(1, 64) as u8,
            resolve_names: params.resolve_names.unwrap_or(true),
        }
    }
}

/// Stop flag and session token shared with `stop_winmtr`/`reset_winmtr`. A run
/// continues only while nobody stopped it and no newer run has started.
struct MtrSession {
    id: u64,
    stop_signal: Arc<AtomicBool>,
    tracker: Arc<AtomicU64>,
}

impl MtrSession {
    fn is_current(&self) -> bool {
        self.tracker.load(Ordering::SeqCst) == self.id
    }

    fn is_active(&self) -> bool {
        !self.stop_signal.load(Ordering::Relaxed) && self.is_current()
    }
}

type HostnameCache = Arc<tokio::sync::Mutex<HashMap<String, String>>>;

/// Everything a running session needs.
struct MtrContext {
    session: MtrSession,
    settings: MtrSettings,
    target_ip: Ipv4Addr,
    icmp: IcmpHandle,
    hostname_cache: HostnameCache,
}

/// A hop that has not answered yet.
fn unanswered_hop(hop: u8) -> MtrHopState {
    MtrHopState {
        hop,
        host: "-".to_string(),
        ip: "???".to_string(),
        ..Default::default()
    }
}

/// Returns the record for `hop`, appending an unanswered one on first use.
fn hop_entry(hops: &mut Vec<MtrHopState>, hop: u8) -> &mut MtrHopState {
    let idx = match hops.iter().position(|h| h.hop == hop) {
        Some(idx) => idx,
        None => {
            hops.push(unanswered_hop(hop));
            hops.len() - 1
        }
    };
    &mut hops[idx]
}

/// Folds one probe into the hop's counters, latency statistics and loss rate.
fn record_probe(hop: &mut MtrHopState, probe: &ProbeReply) {
    hop.sent += 1;

    match probe.ip {
        Some(ip) => {
            hop.ip = ip.to_string();
            if !probe.timed_out {
                record_rtt(hop, probe.rtt_ms as f32);
            }
        }
        None if hop.ip == "???" => hop.host = "Zeitüberschreitung".to_string(),
        None => {}
    }

    let lost = hop.sent.saturating_sub(hop.recv);
    hop.loss_pct = (lost as f32 / hop.sent as f32) * 100.0;
}

fn record_rtt(hop: &mut MtrHopState, rtt: f32) {
    hop.recv += 1;
    hop.last_ms = rtt;
    if hop.recv == 1 || rtt < hop.best_ms {
        hop.best_ms = rtt;
    }
    if rtt > hop.worst_ms {
        hop.worst_ms = rtt;
    }
    let total_recv = hop.recv as f32;
    hop.avrg_ms = if total_recv > 1.0 {
        ((hop.avrg_ms * (total_recv - 1.0)) + rtt) / total_recv
    } else {
        rtt
    };
}

/// Shows the cached name for the hop's address, or seeds the cache with the
/// bare address and resolves the name in the background.
async fn label_hop(hop: &mut MtrHopState, resolve_names: bool, cache: &HostnameCache) {
    let ip = hop.ip.clone();
    if !resolve_names {
        hop.host = ip;
        return;
    }

    let mut guard = cache.lock().await;
    if let Some(cached) = guard.get(&ip) {
        hop.host = cached.clone();
        return;
    }
    guard.insert(ip.clone(), ip.clone());
    drop(guard);

    let cache = cache.clone();
    tokio::spawn(async move {
        let resolved = super::scanner::resolve_hostname_async(&ip).await;
        cache.lock().await.insert(ip, resolved);
    });
}

/// Applies names that background lookups resolved since the last cycle.
async fn apply_resolved_names(hops: &mut [MtrHopState], cache: &HostnameCache) {
    let guard = cache.lock().await;
    for hop in hops.iter_mut() {
        if let Some(name) = guard.get(&hop.ip) {
            hop.host = name.clone();
        }
    }
}

async fn probe_hop(icmp: &IcmpHandle, target_ip: Ipv4Addr, ttl: u8) -> ProbeReply {
    let handle = icmp.clone();
    tokio::task::spawn_blocking(move || send_icmp_probe_ttl(&handle, target_ip, ttl, 1500))
        .await
        .unwrap_or(ProbeReply {
            ip: None,
            rtt_ms: 0,
            reached_target: false,
            timed_out: true,
        })
}

/// Probes every hop once, up to the target once it has answered.
async fn probe_cycle(
    ctx: &MtrContext,
    hops: &mut Vec<MtrHopState>,
    target_reached_hop: &mut Option<u8>,
) {
    let active_max = target_reached_hop.unwrap_or(ctx.settings.max_hops);

    for hop_idx in 1..=active_max {
        if !ctx.session.is_active() {
            break;
        }

        let probe = probe_hop(&ctx.icmp, ctx.target_ip, hop_idx).await;
        let hop = hop_entry(hops, hop_idx);
        record_probe(hop, &probe);
        if probe.ip.is_some() {
            label_hop(hop, ctx.settings.resolve_names, &ctx.hostname_cache).await;
        }

        if probe.reached_target {
            // A shorter route to the target drops the hops beyond it.
            if target_reached_hop.map_or(true, |reached| hop_idx < reached) {
                *target_reached_hop = Some(hop_idx);
                hops.retain(|h| h.hop <= hop_idx);
            }
            break;
        }
    }
}

/// Runs probe cycles at the configured interval until the session is stopped or replaced.
async fn run_session(app: AppHandle, ctx: MtrContext, is_running: Arc<AtomicBool>) {
    let mut hops: Vec<MtrHopState> = Vec::new();
    let mut target_reached_hop: Option<u8> = None;

    while ctx.session.is_active() {
        let cycle_start = std::time::Instant::now();
        probe_cycle(&ctx, &mut hops, &mut target_reached_hop).await;

        if ctx.settings.resolve_names {
            apply_resolved_names(&mut hops, &ctx.hostname_cache).await;
        }

        // Emit snapshot update only if current session is still active
        if !ctx.session.is_current() {
            break;
        }
        let _ = app.emit("winmtr-update", &hops);

        // Wait for remainder of interval so pings tick at exact interval_ms rate
        let sleep_dur = ctx.settings.interval.saturating_sub(cycle_start.elapsed());
        tokio::time::sleep(sleep_dur.max(Duration::from_millis(20))).await;
    }

    if ctx.session.is_current() {
        is_running.store(false, Ordering::SeqCst);
        let _ = app.emit("winmtr-finished", ());
    }
}

#[tauri::command]
pub async fn start_winmtr(
    app: AppHandle,
    state: State<'_, NetworkState>,
    params: MtrParams,
) -> Result<(), String> {
    let target_host = params.host.trim().to_string();
    if target_host.is_empty() {
        return Err("Zieladresse darf nicht leer sein.".to_string());
    }
    let settings = MtrSettings::from_params(&params);

    // Stop previous instance and increment session token
    state.mtr_stop_signal.store(true, Ordering::SeqCst);
    let current_session = state.mtr_session_id.fetch_add(1, Ordering::SeqCst) + 1;
    tokio::time::sleep(Duration::from_millis(50)).await;

    let target_ip = resolve_target_ipv4(&target_host).await?;

    let session = MtrSession {
        id: current_session,
        stop_signal: state.mtr_stop_signal.clone(),
        tracker: state.mtr_session_id.clone(),
    };
    let is_running = state.is_mtr_running.clone();

    session.stop_signal.store(false, Ordering::SeqCst);
    is_running.store(true, Ordering::SeqCst);

    tokio::spawn(async move {
        let Some(icmp) = open_icmp_handle() else {
            let _ = app.emit(
                "winmtr-error",
                "ICMP-Handle konnte nicht initialisiert werden.",
            );
            is_running.store(false, Ordering::SeqCst);
            return;
        };

        let ctx = MtrContext {
            session,
            settings,
            target_ip,
            icmp,
            hostname_cache: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
        };
        run_session(app, ctx, is_running).await;
    });

    Ok(())
}

#[tauri::command]
pub async fn stop_winmtr(state: State<'_, NetworkState>) -> Result<(), String> {
    state.mtr_stop_signal.store(true, Ordering::SeqCst);
    state.mtr_session_id.fetch_add(1, Ordering::SeqCst);
    state.is_mtr_running.store(false, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn reset_winmtr(state: State<'_, NetworkState>) -> Result<(), String> {
    state.mtr_stop_signal.store(true, Ordering::SeqCst);
    state.mtr_session_id.fetch_add(1, Ordering::SeqCst);
    state.is_mtr_running.store(false, Ordering::SeqCst);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(ip: Option<[u8; 4]>, rtt_ms: u32, timed_out: bool) -> ProbeReply {
        ProbeReply {
            ip: ip.map(Ipv4Addr::from),
            rtt_ms,
            reached_target: false,
            timed_out,
        }
    }

    #[test]
    fn test_mtr_hop_state_loss_calculation() {
        let mut hop = MtrHopState {
            hop: 1,
            host: "gateway.local".to_string(),
            ip: "192.168.1.1".to_string(),
            loss_pct: 0.0,
            sent: 10,
            recv: 8,
            best_ms: 1.0,
            avrg_ms: 2.0,
            worst_ms: 5.0,
            last_ms: 2.0,
        };

        let lost = hop.sent - hop.recv;
        hop.loss_pct = (lost as f32 / hop.sent as f32) * 100.0;
        assert!((hop.loss_pct - 20.0).abs() < f32::EPSILON);
    }

    #[test]
    fn record_probe_tracks_latency_statistics() {
        let mut hop = unanswered_hop(1);
        for rtt in [10, 30, 20] {
            record_probe(&mut hop, &reply(Some([192, 168, 1, 1]), rtt, false));
        }

        assert_eq!((hop.sent, hop.recv), (3, 3));
        assert_eq!(hop.ip, "192.168.1.1");
        assert!((hop.best_ms - 10.0).abs() < f32::EPSILON);
        assert!((hop.worst_ms - 30.0).abs() < f32::EPSILON);
        assert!((hop.last_ms - 20.0).abs() < f32::EPSILON);
        assert!((hop.avrg_ms - 20.0).abs() < f32::EPSILON);
        assert!(hop.loss_pct.abs() < f32::EPSILON);
    }

    #[test]
    fn record_probe_counts_losses_and_marks_silent_hops() {
        let mut hop = unanswered_hop(4);
        record_probe(&mut hop, &reply(None, 0, true));
        assert_eq!(hop.host, "Zeitüberschreitung");
        assert!((hop.loss_pct - 100.0).abs() < f32::EPSILON);

        record_probe(&mut hop, &reply(Some([10, 0, 0, 1]), 5, false));
        assert_eq!((hop.sent, hop.recv), (2, 1));
        assert!((hop.loss_pct - 50.0).abs() < f32::EPSILON);

        // A later timeout keeps the address and name the hop already has.
        hop.host = "router".to_string();
        record_probe(&mut hop, &reply(None, 0, true));
        assert_eq!(hop.host, "router");
        assert_eq!(hop.ip, "10.0.0.1");
    }

    #[test]
    fn timed_out_reply_with_address_counts_as_loss() {
        let mut hop = unanswered_hop(2);
        record_probe(&mut hop, &reply(Some([10, 0, 0, 2]), 0, true));

        assert_eq!(hop.ip, "10.0.0.2");
        assert_eq!((hop.sent, hop.recv), (1, 0));
        assert!((hop.loss_pct - 100.0).abs() < f32::EPSILON);
    }

    #[test]
    fn hop_entry_reuses_existing_records() {
        let mut hops = Vec::new();
        hop_entry(&mut hops, 2).sent = 5;
        hop_entry(&mut hops, 1);

        assert_eq!(hop_entry(&mut hops, 2).sent, 5);
        assert_eq!(hops.len(), 2);
    }

    #[test]
    fn settings_are_clamped() {
        let settings = MtrSettings::from_params(&MtrParams {
            host: "example.org".to_string(),
            interval_ms: Some(5),
            max_hops: Some(500),
            resolve_names: None,
        });

        assert_eq!(settings.interval, Duration::from_millis(200));
        assert_eq!(settings.max_hops, 64);
        assert!(settings.resolve_names);
    }

    #[tokio::test]
    async fn label_hop_uses_the_address_when_names_are_off() {
        let cache: HostnameCache = Arc::new(tokio::sync::Mutex::new(HashMap::new()));
        let mut hop = unanswered_hop(1);
        hop.ip = "10.0.0.1".to_string();

        label_hop(&mut hop, false, &cache).await;
        assert_eq!(hop.host, "10.0.0.1");

        cache
            .lock()
            .await
            .insert("10.0.0.1".to_string(), "gw.local".to_string());
        label_hop(&mut hop, true, &cache).await;
        assert_eq!(hop.host, "gw.local");
    }
}
