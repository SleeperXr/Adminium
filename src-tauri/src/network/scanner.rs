use super::arp::LocalSubnets;
use super::types::{HostInfo, NetworkScanTask, NetworkState};
use super::vendor::guess_vendor_with_cache;
use super::winmtr::{open_icmp_handle, send_icmp_probe_ttl, IcmpHandle};
use futures_util::stream::{FuturesUnordered, StreamExt};
use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{Mutex, Semaphore};

const COMMON_PORTS: &[(u16, &str)] = &[
    (21, "FTP"),
    (22, "SSH"),
    (23, "Telnet"),
    (25, "SMTP"),
    (53, "DNS"),
    (80, "HTTP"),
    (110, "POP3"),
    (135, "RPC"),
    (139, "NetBIOS"),
    (143, "IMAP"),
    (443, "HTTPS"),
    (445, "SMB"),
    (3389, "RDP"),
    (5900, "VNC"),
    (8080, "HTTP-Alt"),
];

pub fn get_port_name(port: u16) -> String {
    for &(p, name) in COMMON_PORTS {
        if p == port {
            return format!("{} ({})", p, name);
        }
    }
    format!("{} (Unknown)", port)
}

pub async fn run_powershell_internal(script: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let full_script = format!("{}{}", crate::system_info::PS_PRELUDE, script);
        let output = tokio::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &full_script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .await
            .map_err(|e| e.to_string())?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if output.status.success() {
            Ok(stdout)
        } else {
            Err(if stdout.is_empty() { stderr } else { stdout })
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = script;
        Err("Only supported on Windows".to_string())
    }
}

pub fn parse_target_range(start_str: &str, end_str: &str) -> Result<Vec<String>, String> {
    let start_ip: Ipv4Addr = start_str
        .parse()
        .map_err(|e| format!("Start-IP ungültig: {}", e))?;

    let end_ip = if !end_str.contains('.') && end_str.chars().all(|c| c.is_ascii_digit()) {
        let octets = start_ip.octets();
        let end_octet: u8 = end_str
            .parse()
            .map_err(|e| format!("End-Oktett ungültig: {}", e))?;
        Ipv4Addr::new(octets[0], octets[1], octets[2], end_octet)
    } else {
        end_str
            .parse()
            .map_err(|e| format!("End-IP ungültig: {}", e))?
    };

    let start_val = u32::from(start_ip);
    let end_val = u32::from(end_ip);
    if start_val > end_val {
        return Err("Start-IP muss kleiner als End-IP sein".to_string());
    }
    if end_val - start_val > 65535 {
        return Err("IP-Bereich zu groß (maximal 65535 IPs)".to_string());
    }

    let ips = (start_val..=end_val)
        .map(|val| Ipv4Addr::from(val).to_string())
        .collect();
    Ok(ips)
}

pub fn parse_target_cidr(base_str: &str, prefix_str: &str) -> Result<Vec<String>, String> {
    let base_ip: Ipv4Addr = base_str
        .parse()
        .map_err(|e| format!("IP ungültig: {}", e))?;
    let prefix: u32 = prefix_str
        .parse()
        .map_err(|e| format!("Prefix ungültig: {}", e))?;

    if prefix > 32 {
        return Err("Prefix muss <= 32 sein".to_string());
    }

    let mask = if prefix == 0 {
        0
    } else {
        !0u32 << (32 - prefix)
    };
    let base_val = u32::from(base_ip) & mask;
    let num_hosts = 1u64 << (32 - prefix);

    if num_hosts > 65536 {
        return Err("Subnetz zu groß (maximal /16)".to_string());
    }

    let start = if prefix < 31 { 1 } else { 0 };
    let end = if prefix < 31 {
        num_hosts - 1
    } else {
        num_hosts
    };

    let ips = (start..end)
        .map(|offset| Ipv4Addr::from(base_val + offset as u32).to_string())
        .collect();
    Ok(ips)
}

pub fn parse_target(target: &str) -> Result<Vec<String>, String> {
    let target = target.trim();
    if target.is_empty() {
        return Err("Ziel darf nicht leer sein".to_string());
    }

    if target.contains('-') {
        let parts: Vec<&str> = target.split('-').map(|s| s.trim()).collect();
        if parts.len() == 2 {
            return parse_target_range(parts[0], parts[1]);
        }
    }

    if target.contains('/') {
        let parts: Vec<&str> = target.split('/').map(|s| s.trim()).collect();
        if parts.len() == 2 {
            return parse_target_cidr(parts[0], parts[1]);
        }
    }

    if target.parse::<Ipv4Addr>().is_ok() {
        return Ok(vec![target.to_string()]);
    }

    Err(format!("Ungültiges Ziel-Format: {}", target))
}

/// Sends one ICMP echo through `IcmpSendEcho` (the WinMTR handle) instead of
/// starting a ping.exe per address. 128 parallel ping.exe processes made the
/// sweep itself the bottleneck and the result depended on parsing localized
/// console output; the API answers with the replying address directly, so a
/// "destination host unreachable" sent by our own stack is not mistaken for
/// the host. Returns the round-trip time when the host answered.
pub(super) async fn ping_ip_async(icmp: &IcmpHandle, ip: Ipv4Addr, timeout_ms: u64) -> Option<u32> {
    let handle = Arc::clone(icmp);
    tokio::task::spawn_blocking(move || {
        let reply = send_icmp_probe_ttl(&handle, ip, 128, timeout_ms as u32);
        (reply.reached_target && !reply.timed_out).then_some(reply.rtt_ms)
    })
    .await
    .ok()
    .flatten()
}

/// Ports tried when a host ignores ping. Chosen for what answers on a typical
/// office LAN: web UIs (printers, switches, NAS), SMB/RPC (Windows), SSH, RDP
/// and 62078 (iPhone/iPad lockdown service).
const ALIVE_PROBE_PORTS: &[u16] = &[80, 443, 445, 135, 139, 22, 3389, 62078];

/// A TCP answer of any kind proves the host is up: an accepted connection, or
/// a reset ("connection refused") from a host without a filtering firewall.
/// This is the TCP half of Angry IP Scanner's combined pinger.
async fn tcp_answers(ip: Ipv4Addr, port: u16, timeout_ms: u64) -> bool {
    match tokio::time::timeout(
        Duration::from_millis(timeout_ms),
        tokio::net::TcpStream::connect((ip, port)),
    )
    .await
    {
        Ok(Ok(_)) => true,
        Ok(Err(e)) => e.kind() == std::io::ErrorKind::ConnectionRefused,
        Err(_) => false,
    }
}

async fn tcp_alive(ip: Ipv4Addr, timeout_ms: u64) -> bool {
    let mut probes: FuturesUnordered<_> = ALIVE_PROBE_PORTS
        .iter()
        .map(|&port| tcp_answers(ip, port, timeout_ms))
        .collect();
    while let Some(answered) = probes.next().await {
        if answered {
            return true;
        }
    }
    false
}

async fn arp_lookup(ip: Ipv4Addr) -> Option<String> {
    tokio::task::spawn_blocking(move || super::arp::send_arp(ip))
        .await
        .ok()
        .flatten()
}

/// Outcome of probing one address.
#[derive(Debug, Default)]
pub struct HostProbe {
    pub alive: bool,
    /// MAC address learned via ARP during the probe, if the host is local.
    pub mac: Option<String>,
    /// ICMP round-trip time; `None` when the host was found another way.
    pub rtt_ms: Option<u32>,
}

pub struct ProbeSettings {
    pub icmp_timeout_ms: u64,
    pub tcp_timeout_ms: u64,
}

/// Decides whether a host is up, cheapest and most telling evidence first:
/// ICMP echo, then ARP for addresses on our own subnets (firewalled Windows
/// PCs, sleeping phones), then a TCP knock for routed hosts that drop ping.
pub(super) async fn probe_host(
    icmp: &IcmpHandle,
    ip: Ipv4Addr,
    is_local: bool,
    settings: &ProbeSettings,
    cancel: &AtomicBool,
) -> HostProbe {
    if let Some(rtt) = ping_ip_async(icmp, ip, settings.icmp_timeout_ms).await {
        // The echo just refreshed the neighbour cache, so this answers at once.
        let mac = if is_local { arp_lookup(ip).await } else { None };
        return HostProbe {
            alive: true,
            mac,
            rtt_ms: Some(rtt),
        };
    }
    if cancel.load(Ordering::Relaxed) {
        return HostProbe::default();
    }

    if is_local {
        if let Some(mac) = arp_lookup(ip).await {
            return HostProbe {
                alive: true,
                mac: Some(mac),
                rtt_ms: None,
            };
        }
        if cancel.load(Ordering::Relaxed) {
            return HostProbe::default();
        }
    }

    if !tcp_alive(ip, settings.tcp_timeout_ms).await {
        return HostProbe::default();
    }
    // A device that sat out the first ARP round (WLAN power save) has just
    // answered over TCP, so the neighbour cache knows it now.
    let mac = if is_local { arp_lookup(ip).await } else { None };
    HostProbe {
        alive: true,
        mac,
        rtt_ms: None,
    }
}

/// DNS servers of the adapters that have a gateway first: those are the
/// resolvers that know the LAN's reverse zone.
pub fn collect_dns_servers(adapters: &[super::snapshot::AdapterSnapshot]) -> Vec<Ipv4Addr> {
    let mut ordered: Vec<&super::snapshot::AdapterSnapshot> = adapters.iter().collect();
    ordered.sort_by_key(|a| a.gateway.trim().is_empty());
    let mut servers = Vec::new();
    for adapter in ordered {
        for server in &adapter.dns_servers {
            if let Ok(ip) = server.trim().parse::<Ipv4Addr>() {
                if !ip.is_loopback() && !ip.is_unspecified() && !servers.contains(&ip) {
                    servers.push(ip);
                }
            }
        }
    }
    servers
}

fn extract_host_from_de_ping(line: &str, ip: &str) -> Option<String> {
    let start_idx = line.find("Ping-Statistik für ")?;
    let sub = &line[start_idx + 19..];
    let end_idx = sub.find(':')?;
    let name = sub[..end_idx].trim();
    if !name.is_empty() && name != ip {
        Some(name.to_string())
    } else {
        None
    }
}

fn extract_host_from_en_ping(line: &str, ip: &str) -> Option<String> {
    let start_idx = line.find("Pinging ")?;
    let sub = &line[start_idx + 8..];
    let end_idx = sub.find('[')?;
    let name = sub[..end_idx].trim();
    if !name.is_empty() && name != ip {
        Some(name.to_string())
    } else {
        None
    }
}

pub fn parse_ping_a_stdout(stdout: &str, ip: &str) -> Option<String> {
    for line in stdout.lines() {
        let line_lower = line.to_lowercase();
        if !line_lower.contains("ping") || !line_lower.contains('[') {
            continue;
        }

        if let Some(name) = extract_host_from_de_ping(line, ip) {
            return Some(name);
        }
        if let Some(name) = extract_host_from_en_ping(line, ip) {
            return Some(name);
        }
    }
    None
}

#[cfg(target_os = "windows")]
pub fn reverse_dns_win32(ip: &str) -> Option<String> {
    use std::net::Ipv4Addr;
    let ipv4: Ipv4Addr = ip.parse().ok()?;

    #[repr(C)]
    struct SockAddrIn {
        sin_family: u16,
        sin_port: u16,
        sin_addr: u32,
        sin_zero: [u8; 8],
    }

    #[link(name = "ws2_32")]
    extern "system" {
        fn getnameinfo(
            sa: *const SockAddrIn,
            salen: i32,
            host: *mut u8,
            hostlen: u32,
            serv: *mut u8,
            servlen: u32,
            flags: i32,
        ) -> i32;
    }

    let sa = SockAddrIn {
        sin_family: 2, // AF_INET
        sin_port: 0,
        sin_addr: u32::from_ne_bytes(ipv4.octets()),
        sin_zero: [0; 8],
    };

    let mut host_buf = [0u8; 256];
    let res = unsafe {
        getnameinfo(
            &sa as *const _,
            std::mem::size_of::<SockAddrIn>() as i32,
            host_buf.as_mut_ptr(),
            host_buf.len() as u32,
            std::ptr::null_mut(),
            0,
            0,
        )
    };

    if res == 0 {
        let len = host_buf
            .iter()
            .position(|&b| b == 0)
            .unwrap_or(host_buf.len());
        let name = String::from_utf8_lossy(&host_buf[..len]).trim().to_string();
        if !name.is_empty() && name != ip {
            return Some(name);
        }
    }
    None
}

pub async fn resolve_hostname_async(ip: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        let ip_owned = ip.to_string();
        let dns_res = tokio::time::timeout(
            Duration::from_millis(500),
            tokio::task::spawn_blocking(move || reverse_dns_win32(&ip_owned)),
        )
        .await;

        if let Ok(Ok(Some(name))) = dns_res {
            return name;
        }

        let output = tokio::process::Command::new("ping.exe")
            .args(["-a", "-n", "1", "-w", "200", ip])
            .creation_flags(0x08000000)
            .output()
            .await;

        if let Ok(out) = output {
            let stdout_str = String::from_utf8_lossy(&out.stdout);
            if let Some(name) = parse_ping_a_stdout(&stdout_str, ip) {
                return name;
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = ip;
    }

    "-".to_string()
}

pub fn is_valid_mac(mac: &str) -> bool {
    mac.len() == 17
        && mac != "FF:FF:FF:FF:FF:FF"
        && mac != "00:00:00:00:00:00"
        && !mac.starts_with("01:00:5E")
}

pub fn parse_arp_cli_output(stdout: &str, mapping: &mut HashMap<String, String>) {
    for line in stdout.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 2 {
            let ip = parts[0];
            let mac = parts[1].replace('-', ":").to_uppercase();
            if ip.parse::<Ipv4Addr>().is_ok() && is_valid_mac(&mac) {
                mapping.insert(ip.to_string(), mac);
            }
        }
    }
}

pub fn parse_net_neighbor_json(json_str: &str, mapping: &mut HashMap<String, String>) {
    if json_str.is_empty() || json_str == "null" {
        return;
    }

    #[derive(serde::Deserialize)]
    struct NetNeighbor {
        #[serde(rename = "IPAddress")]
        ip_address: Option<String>,
        #[serde(rename = "LinkLayerAddress")]
        link_layer_address: Option<String>,
    }

    let insert_entry = |item: NetNeighbor, map: &mut HashMap<String, String>| {
        if let (Some(ip), Some(mac)) = (item.ip_address, item.link_layer_address) {
            let clean_mac = mac.replace('-', ":").to_uppercase();
            if is_valid_mac(&clean_mac) {
                map.insert(ip, clean_mac);
            }
        }
    };

    if json_str.starts_with('{') {
        if let Ok(item) = serde_json::from_str::<NetNeighbor>(json_str) {
            insert_entry(item, mapping);
        }
    } else if let Ok(items) = serde_json::from_str::<Vec<NetNeighbor>>(json_str) {
        for item in items {
            insert_entry(item, mapping);
        }
    }
}

pub async fn get_arp_table() -> HashMap<String, String> {
    let mut mapping = HashMap::new();

    #[cfg(target_os = "windows")]
    {
        let output = tokio::process::Command::new("arp.exe")
            .arg("-a")
            .creation_flags(0x08000000)
            .output()
            .await;

        if let Ok(out) = output {
            let stdout = String::from_utf8_lossy(&out.stdout);
            parse_arp_cli_output(&stdout, &mut mapping);
        }

        let ps_script = "Get-NetNeighbor -AddressFamily IPv4 | Select-Object IPAddress, LinkLayerAddress | ConvertTo-Json";
        if let Ok(json_str) = run_powershell_internal(ps_script).await {
            parse_net_neighbor_json(&json_str, &mut mapping);
        }
    }

    mapping
}

pub async fn check_port_async(ip: &str, port: u16, timeout_ms: u64) -> bool {
    let addr = format!("{}:{}", ip, port);
    tokio::time::timeout(
        Duration::from_millis(timeout_ms),
        tokio::net::TcpStream::connect(&addr),
    )
    .await
    .map(|res| res.is_ok())
    .unwrap_or(false)
}

pub async fn scan_ports_async(
    ip: &str,
    ports: &[u16],
    timeout_ms: u64,
    cancel: Arc<AtomicBool>,
) -> Vec<String> {
    let mut open_ports = Vec::new();
    let port_semaphore = Arc::new(Semaphore::new(30));
    let mut port_tasks = Vec::new();

    for &port in ports {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let sem = Arc::clone(&port_semaphore);
        let ip_c = ip.to_string();
        port_tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire().await;
            if check_port_async(&ip_c, port, timeout_ms).await {
                Some(get_port_name(port))
            } else {
                None
            }
        }));
    }

    for task in port_tasks {
        if let Ok(Some(p_name)) = task.await {
            open_ports.push(p_name);
        }
    }

    open_ports
}

pub struct PingPhaseContext<'a> {
    pub task: &'a NetworkScanTask,
    pub app: &'a AppHandle,
    pub cancel_scan: Arc<AtomicBool>,
    pub total: usize,
    pub active_hosts: Arc<Mutex<Vec<HostInfo>>>,
    pub arp_table: Arc<HashMap<String, String>>,
    pub disk_cache: Arc<HashMap<String, String>>,
    pub local_subnets: Arc<LocalSubnets>,
    pub dns_servers: Arc<Vec<Ipv4Addr>>,
}

/// Emits progress at most ~200 times per scan. One event per address flooded
/// the IPC bridge on a /16 (65,534 events) and froze the progress bar.
pub fn should_emit_progress(current: usize, total: usize) -> bool {
    let step = (total / 200).max(1);
    current >= total || current % step == 0
}

pub async fn run_ping_phase(ctx: PingPhaseContext<'_>, ips: &[String]) {
    let concurrency = if ctx.task.fast_mode { 128 } else { 64 };
    // The first echo to a local host waits for ARP resolution, which alone can
    // take several hundred milliseconds; the old 300 ms dropped exactly those
    // hosts on the first scan and found them on the second.
    let settings = Arc::new(ProbeSettings {
        icmp_timeout_ms: ctx.task.custom_timeout_ms.unwrap_or(if ctx.task.fast_mode {
            750
        } else {
            1200
        }),
        tcp_timeout_ms: if ctx.task.fast_mode { 500 } else { 900 },
    });
    let port_timeout_ms = if ctx.task.fast_mode { 150 } else { 300 };

    let Some(icmp) = open_icmp_handle() else {
        let _ = ctx.app.emit(
            "network-scan-failed",
            "ICMP-Schnittstelle (iphlpapi) konnte nicht geöffnet werden.",
        );
        return;
    };

    let semaphore = Arc::new(Semaphore::new(concurrency));
    let processed_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let reporter = HostReporter {
        app: ctx.app.clone(),
        cancel: Arc::clone(&ctx.cancel_scan),
        active_hosts: Arc::clone(&ctx.active_hosts),
        arp_table: Arc::clone(&ctx.arp_table),
        disk_cache: Arc::clone(&ctx.disk_cache),
        dns_servers: Arc::clone(&ctx.dns_servers),
        scan_ports: ctx.task.scan_ports,
        ports: Arc::new(ctx.task.ports.clone()),
        port_timeout_ms,
    };

    let mut tasks = Vec::new();

    for ip in ips {
        if ctx.cancel_scan.load(Ordering::Relaxed) {
            break;
        }
        let Ok(addr) = ip.parse::<Ipv4Addr>() else {
            continue;
        };

        let ip = ip.clone();
        let sem = Arc::clone(&semaphore);
        let app_c = ctx.app.clone();
        let cancel_c = Arc::clone(&ctx.cancel_scan);
        let processed_c = Arc::clone(&processed_count);
        let icmp_c = Arc::clone(&icmp);
        let settings_c = Arc::clone(&settings);
        let is_local = ctx.local_subnets.contains(addr);
        let reporter_c = reporter.clone();
        let total = ctx.total;

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire().await;
            if cancel_c.load(Ordering::Relaxed) {
                return;
            }

            let probe = probe_host(&icmp_c, addr, is_local, &settings_c, &cancel_c).await;
            let current = processed_c.fetch_add(1, Ordering::Relaxed) + 1;
            if should_emit_progress(current, total) {
                let progress = current as f64 / total as f64;
                let _ = app_c.emit(
                    "network-scan-progress",
                    serde_json::json!({
                        "progress": progress,
                        "percent": progress,
                        "scanned": current,
                        "total": total,
                        "current_ip": ip.clone(),
                        "status": format!("Scanned {}/{} ({})", current, total, ip)
                    }),
                );
            }

            if probe.alive && !cancel_c.load(Ordering::Relaxed) {
                reporter_c.report(addr, probe).await;
            }
        }));
    }

    for task in tasks {
        let _ = task.await;
    }

    if !ctx.cancel_scan.load(Ordering::Relaxed) {
        let _ = ctx.app.emit(
            "network-scan-progress",
            serde_json::json!({
                "progress": 1.0,
                "percent": 1.0,
                "scanned": ctx.total,
                "total": ctx.total,
                "status": "Nachlese: langsame und schlafende Geräte..."
            }),
        );
        retry_slow_local_hosts(&reporter, &icmp, &ctx.local_subnets, ips).await;
    }
    if !ctx.cancel_scan.load(Ordering::Relaxed) {
        report_late_neighbors(&reporter, ips).await;
    }
}

/// A device waking from WLAN power save can need longer than the first
/// echo's 750 ms (a smart plug here answered after 98-295 ms once awake, but
/// missed the first round entirely). One patient echo for the local leftovers
/// catches those; dead addresses cost one extra timeout, run 128 at a time.
const RETRY_ICMP_TIMEOUT_MS: u64 = 1500;
/// Above this many leftovers (large local subnets) the retry would take
/// minutes, so it is skipped.
const MAX_RETRY_ADDRESSES: usize = 4096;

async fn retry_slow_local_hosts(
    reporter: &HostReporter,
    icmp: &IcmpHandle,
    local_subnets: &LocalSubnets,
    ips: &[String],
) {
    let found = reporter.found_ips().await;
    let candidates: Vec<Ipv4Addr> = ips
        .iter()
        .filter(|ip| !found.contains(*ip))
        .filter_map(|ip| ip.parse().ok())
        .filter(|addr| local_subnets.contains(*addr))
        .collect();
    if candidates.is_empty() || candidates.len() > MAX_RETRY_ADDRESSES {
        return;
    }

    futures_util::stream::iter(candidates)
        .for_each_concurrent(128, |addr| async move {
            if reporter.cancel.load(Ordering::Relaxed) {
                return;
            }
            if let Some(rtt) = ping_ip_async(icmp, addr, RETRY_ICMP_TIMEOUT_MS).await {
                let mac = arp_lookup(addr).await;
                let probe = HostProbe {
                    alive: true,
                    mac,
                    rtt_ms: Some(rtt),
                };
                reporter.report(addr, probe).await;
            }
        })
        .await;
}

/// Everything needed to turn a live address into a table row.
#[derive(Clone)]
struct HostReporter {
    app: AppHandle,
    cancel: Arc<AtomicBool>,
    active_hosts: Arc<Mutex<Vec<HostInfo>>>,
    arp_table: Arc<HashMap<String, String>>,
    disk_cache: Arc<HashMap<String, String>>,
    dns_servers: Arc<Vec<Ipv4Addr>>,
    scan_ports: bool,
    ports: Arc<Vec<u16>>,
    port_timeout_ms: u64,
}

impl HostReporter {
    async fn found_ips(&self) -> std::collections::HashSet<String> {
        self.active_hosts
            .lock()
            .await
            .iter()
            .map(|h| h.ip.clone())
            .collect()
    }

    async fn report(&self, addr: Ipv4Addr, probe: HostProbe) {
        let ip = addr.to_string();
        let ports_fut = async {
            if self.scan_ports {
                scan_ports_async(
                    &ip,
                    &self.ports,
                    self.port_timeout_ms,
                    Arc::clone(&self.cancel),
                )
                .await
            } else {
                Vec::new()
            }
        };
        let (open_ports, names) = tokio::join!(
            ports_fut,
            super::names::resolve_names(addr, &self.dns_servers)
        );

        // The ARP table read before the sweep only knows hosts we had already
        // talked to; the probe's own ARP answer is fresher.
        let mac = probe
            .mac
            .or_else(|| self.arp_table.get(&ip).cloned())
            .unwrap_or_else(|| "-".to_string());
        let vendor = guess_vendor_with_cache(&mac, &self.disk_cache);
        let hostname = match names.best() {
            Some(name) => name.to_string(),
            // getnameinfo still knows the hosts file and cached names.
            None => resolve_hostname_async(&ip).await,
        };
        let info = HostInfo {
            ip,
            hostname,
            mac,
            status: "Online".to_string(),
            ports: open_ports,
            vendor,
            netbios_name: names.netbios,
            dns_name: names.dns,
            mdns_name: names.mdns,
            workgroup: names.workgroup,
            rtt_ms: probe.rtt_ms,
        };

        self.active_hosts.lock().await.push(info.clone());
        let _ = self.app.emit("network-scan-host", info.clone());
        let _ = self.app.emit("network-host-found", info);
    }
}

/// Neighbour entries Windows confirmed within the last ~30 s (Reachable,
/// Delay, Probe). Unlike the full ARP table this leaves out Stale entries of
/// devices that may have left hours ago.
async fn get_reachable_neighbors() -> HashMap<String, String> {
    let mut mapping = HashMap::new();
    let script = "Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetNeighbor \
        -Filter 'AddressFamily=2 AND (State=2 OR State=3 OR State=5)' -ErrorAction SilentlyContinue \
        | Select-Object IPAddress, LinkLayerAddress | ConvertTo-Json -Compress";
    if let Ok(json) = run_powershell_internal(script).await {
        parse_net_neighbor_json(&json, &mut mapping);
    }
    mapping
}

/// Second look after the sweep: IoT devices in power save often answer ARP
/// only after SendARP gave up, and the reply still lands in the neighbour
/// cache. Advanced IP Scanner lists those too, so pick them up here.
async fn report_late_neighbors(reporter: &HostReporter, ips: &[String]) {
    let found = reporter.found_ips().await;
    let neighbors = get_reachable_neighbors().await;

    let late: Vec<(Ipv4Addr, String)> = ips
        .iter()
        .filter(|ip| !found.contains(*ip))
        .filter_map(|ip| Some((ip.parse().ok()?, neighbors.get(ip)?.clone())))
        .collect();

    let mut reports: FuturesUnordered<_> = late
        .into_iter()
        .map(|(addr, mac)| {
            reporter.report(
                addr,
                HostProbe {
                    alive: true,
                    mac: Some(mac),
                    rtt_ms: None,
                },
            )
        })
        .collect();
    while reports.next().await.is_some() {}
}

/// Clears `is_scanning` when the scan task ends, however it ends.
struct ScanningGuard(Arc<AtomicBool>);

impl Drop for ScanningGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn start_network_scan(
    app: AppHandle,
    state: State<'_, NetworkState>,
    target: String,
    scan_ports: bool,
    custom_ports: String,
) -> Result<(), String> {
    if state.is_scanning.swap(true, Ordering::SeqCst) {
        return Err("Scan läuft bereits.".to_string());
    }

    state.stop_scan.store(false, Ordering::SeqCst);

    let parsed_ports: Vec<u16> = if custom_ports.trim().is_empty() {
        COMMON_PORTS.iter().map(|&(p, _)| p).collect()
    } else {
        custom_ports
            .split(',')
            .filter_map(|s| s.trim().parse::<u16>().ok())
            .collect()
    };

    let task = NetworkScanTask {
        target,
        scan_ports,
        ports: parsed_ports,
        fast_mode: true,
        custom_timeout_ms: None,
    };

    let cancel_scan = Arc::clone(&state.stop_scan);
    let is_scanning = Arc::clone(&state.is_scanning);

    tokio::spawn(async move {
        let _scanning = ScanningGuard(is_scanning);

        let ips = match parse_target(&task.target) {
            Ok(ips) => ips,
            Err(e) => {
                let _ = app.emit(
                    "network-scan-finished",
                    serde_json::json!({ "error": e, "aborted": false }),
                );
                return;
            }
        };

        let total = ips.len();
        let _ = app.emit(
            "network-scan-started",
            serde_json::json!({ "total": total }),
        );

        let (arp_table, disk_cache, snapshot) = tokio::join!(
            get_arp_table(),
            super::vendor::load_mac_cache(),
            super::snapshot::load_snapshot(false)
        );
        let adapters = snapshot.unwrap_or_default();
        let local_subnets = LocalSubnets::from_snapshot(&adapters);
        let dns_servers = collect_dns_servers(&adapters);
        let active_hosts = Arc::new(Mutex::new(Vec::new()));

        let ping_ctx = PingPhaseContext {
            task: &task,
            app: &app,
            cancel_scan: Arc::clone(&cancel_scan),
            total,
            active_hosts: Arc::clone(&active_hosts),
            arp_table: Arc::new(arp_table),
            disk_cache: Arc::new(disk_cache),
            local_subnets: Arc::new(local_subnets),
            dns_servers: Arc::new(dns_servers),
        };

        run_ping_phase(ping_ctx, &ips).await;

        let aborted = cancel_scan.load(Ordering::SeqCst);
        let final_list = active_hosts.lock().await.clone();

        let _ = app.emit(
            "network-scan-finished",
            serde_json::json!({
                "hosts": final_list,
                "aborted": aborted
            }),
        );
    });

    Ok(())
}

/// Only signals the running scan to stop. `is_scanning` stays set until that
/// scan has actually wound down (see [`ScanningGuard`]): clearing it here let
/// a quick Stop and Start launch a second scan that reset the shared stop
/// flag, so the first one kept running and both wrote into the same table.
#[tauri::command]
pub async fn stop_network_scan(state: State<'_, NetworkState>) -> Result<(), String> {
    state.stop_scan.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn abort_network_scan(state: State<'_, NetworkState>) -> Result<(), String> {
    stop_network_scan(state).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_is_emitted_for_every_address_on_small_ranges() {
        assert!((1..=254).all(|i| should_emit_progress(i, 254)));
    }

    #[test]
    fn progress_is_throttled_on_large_ranges() {
        let total = 65_534;
        let emitted = (1..=total)
            .filter(|&i| should_emit_progress(i, total))
            .count();
        assert!(emitted <= 202, "emitted {emitted} progress events");
        assert!(should_emit_progress(total, total));
    }
}
