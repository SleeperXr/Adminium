//! # SMB Diagnostic & Share Tester
//!
//! Provides comprehensive testing of SMB network shares, including TCP port reachability (445/139),
//! authentication verification, and read/write permission validation with actionable technician feedback.

use super::types::{SmbTestParams, SmbTestResult};
#[cfg(target_os = "windows")]
use crate::network::network_share::{
    add_connection_async, system_error_text, ERROR_SESSION_CREDENTIAL_CONFLICT,
};
use std::path::Path;
use std::time::{Duration, Instant};

/// Tests connectivity to a TCP port with timeout, measuring roundtrip latency in ms.
async fn check_tcp_port(host: &str, port: u16, timeout_ms: u64) -> (bool, Option<u64>) {
    let target = format!("{}:{}", host, port);
    let start = Instant::now();
    let conn = tokio::time::timeout(
        Duration::from_millis(timeout_ms),
        tokio::net::TcpStream::connect(&target),
    )
    .await;

    match conn {
        Ok(Ok(_stream)) => {
            let latency = start.elapsed().as_millis() as u64;
            (true, Some(latency.max(1)))
        }
        _ => (false, None),
    }
}

/// Checks if the owner SID of a newly created file is the Guest account (RID 501).
/// NAS / Linux Samba servers with `map to guest = Bad User` silently map unknown users to Guest.
#[cfg(target_os = "windows")]
fn is_file_owner_guest(path: &Path) -> bool {
    /// DOMAIN_USER_RID_GUEST
    const GUEST_RID: u32 = 501;
    owner_rid(path) == Some(GUEST_RID)
}

#[cfg(not(target_os = "windows"))]
fn is_file_owner_guest(_path: &Path) -> bool {
    false
}

/// Returns the relative ID (last sub-authority) of the file owner's SID.
#[cfg(target_os = "windows")]
fn owner_rid(path: &Path) -> Option<u32> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{BOOL, PCWSTR};
    use windows::Win32::Security::{
        GetFileSecurityW, GetSecurityDescriptorOwner, GetSidSubAuthority, GetSidSubAuthorityCount,
        OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    };

    let wide_path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let file_name = PCWSTR(wide_path.as_ptr());

    // SAFETY: `wide_path` is NUL-terminated and outlives both calls; the first
    // call only reports the buffer size the second one needs.
    let mut len_needed = 0u32;
    let _ = unsafe {
        GetFileSecurityW(
            file_name,
            OWNER_SECURITY_INFORMATION.0,
            None,
            0,
            &mut len_needed,
        )
    };
    if len_needed == 0 {
        return None;
    }

    let mut buffer = vec![0u8; len_needed as usize];
    let descriptor = PSECURITY_DESCRIPTOR(buffer.as_mut_ptr().cast());
    // SAFETY: `buffer` holds exactly `len_needed` bytes and lives until the end of this function.
    let filled = unsafe {
        GetFileSecurityW(
            file_name,
            OWNER_SECURITY_INFORMATION.0,
            Some(descriptor),
            len_needed,
            &mut len_needed,
        )
    };
    if !filled.as_bool() {
        return None;
    }

    let mut owner = PSID(std::ptr::null_mut());
    let mut defaulted = BOOL(0);
    // SAFETY: `descriptor` points into `buffer`, which GetFileSecurityW just filled.
    unsafe { GetSecurityDescriptorOwner(descriptor, &mut owner, &mut defaulted) }.ok()?;
    if owner.0.is_null() {
        return None;
    }

    // SAFETY: `owner` points to a SID inside `buffer`; both calls return
    // pointers into that SID, and `as_ref` turns a null result into `None`.
    unsafe {
        let count = GetSidSubAuthorityCount(owner).as_ref().copied()?;
        let last = u32::from(count.checked_sub(1)?);
        GetSidSubAuthority(owner, last).as_ref().copied()
    }
}

/// Normalizes and parses a UNC path into (Server, Share, Subpath).
pub fn parse_unc_path(raw_path: &str) -> Result<(String, String, Option<String>), String> {
    let mut cleaned = raw_path.trim().replace('/', "\\");
    while cleaned.contains(r"\\") && !cleaned.starts_with(r"\\") {
        cleaned = cleaned.replace(r"\\", r"\");
    }
    if !cleaned.starts_with(r"\\") {
        cleaned = format!(r"\\{}", cleaned.trim_start_matches('\\'));
    }

    let trimmed = cleaned.trim_start_matches('\\');
    let parts: Vec<&str> = trimmed.split('\\').filter(|s| !s.is_empty()).collect();

    if parts.is_empty() {
        return Err("Ungültiger UNC-Pfad: Bitte mindestens Server und Freigabe angeben (z.B. \\\\192.168.1.100\\Scans)".to_string());
    }

    let server = parts[0].to_string();
    let share = if parts.len() > 1 {
        parts[1].to_string()
    } else {
        return Err(format!(
            "Keine Freigabe im Pfad '{}' angegeben (Format: \\\\Server\\Freigabe)",
            cleaned
        ));
    };

    let subpath = if parts.len() > 2 {
        Some(parts[2..].join("\\"))
    } else {
        None
    };

    Ok((server, share, subpath))
}

/// One known SMB failure: how to recognise it in the error text and what to
/// tell the technician.
struct KnownSmbError {
    code: &'static str,
    /// Matched as whole tokens against the raw message (error numbers, markers).
    markers: &'static [&'static str],
    /// Matched against the lower-cased message (German and English wording).
    phrases: &'static [&'static str],
    advice: &'static [&'static str],
}

/// Checked in order, first match wins. Error numbers only count as whole
/// numbers, see [`contains_marker`].
const KNOWN_SMB_ERRORS: &[KnownSmbError] = &[
    KnownSmbError {
        code: "GUEST_FALLBACK (Bad User)",
        markers: &["GUEST_FALLBACK"],
        phrases: &[],
        advice: &[
            "Der angegebene Benutzer existiert nicht auf dem Server. Linux/Samba (Unraid) hat die Sitzung unbemerkt als 'Gast' akzeptiert ('map to guest = Bad User').",
            "Für Scanner und Drucker mit Benutzeranmeldung muss das Konto erst in der Benutzerverwaltung des Servers (z.B. Unraid > Users) eingerichtet werden.",
        ],
    },
    KnownSmbError {
        code: "1326 (Logon Failure)",
        markers: &["1326"],
        phrases: &[
            "anmeldefehler",
            "logon failure",
            "benutzername oder das kennwort ist falsch",
        ],
        advice: &[
            "Benutzername oder Kennwort ist falsch.",
            "Bei Domänennetzwerken: Benutzer im Format DOMÄNE\\Benutzername eingeben.",
            "Bei lokalen Konten: PC-NAME\\Benutzername oder .\\Benutzername verwenden.",
        ],
    },
    KnownSmbError {
        code: "86 (Invalid Password)",
        markers: &["86"],
        phrases: &["netzwerkkennwort ist falsch", "invalid password"],
        advice: &[
            "Das angegebene Kennwort ist falsch.",
            "Überprüfe Groß-/Kleinschreibung und Tastaturlayout (z.B. Vertauschung von Y/Z oder Sonderzeichen).",
        ],
    },
    KnownSmbError {
        code: "1219 (Multiple Credentials)",
        markers: &["1219"],
        phrases: &["mehrfache verbindungen"],
        advice: &[
            "Eine bestehende Windows-Sitzung zum Server verwendet bereits andere Zugangsdaten.",
            "Tipp: Trenne bestehende Verbindungen im Terminal mit 'net use * /delete /y' oder starte den Arbeitsplatz neu.",
        ],
    },
    KnownSmbError {
        code: "53 (Network Path Not Found)",
        markers: &["53"],
        phrases: &["netzwerkpath nicht gefunden", "network path not found"],
        advice: &[
            "Der Server antwortet nicht auf den Hostnamen/die IP oder ist offline.",
            "Prüfe, ob der Server angepingt werden kann und im selben Subnetz liegt.",
        ],
    },
    KnownSmbError {
        code: "67 (Bad Net Name)",
        markers: &["67"],
        phrases: &["netzwerkname nicht gefunden", "bad net name"],
        advice: &[
            "Der angegebene Freigabename existiert auf dem Zielserver nicht.",
            "Überprüfe die Schreibweise der Freigabe in der Windows-Computerverwaltung (fsmgmt.msc) oder auf dem Server/NAS.",
        ],
    },
    KnownSmbError {
        code: "1909 (Account Locked Out)",
        markers: &["1909"],
        phrases: &["gesperrt", "locked out"],
        advice: &[
            "Das Benutzerkonto ist auf dem Server aufgrund zu vieler Fehlversuche gesperrt.",
            "Entsperre das Konto im Active Directory oder der lokalen Benutzerverwaltung des Zielsystems.",
        ],
    },
    KnownSmbError {
        code: "1331 (Account Disabled)",
        markers: &["1331"],
        phrases: &["deaktiviert", "account disabled"],
        advice: &["Das angegebene Benutzerkonto ist deaktiviert."],
    },
    KnownSmbError {
        code: "5 (Access Denied)",
        markers: &["5"],
        phrases: &["zugriff verweigert", "access is denied"],
        advice: &[
            "Zugriff verweigert: Unzureichende Berechtigungen.",
            "Prüfe sowohl die Freigabeberechtigungen ('Jeder' oder Scan-User auf 'Ändern') als auch die NTFS-Sicherheitseinstellungen des Ordners.",
        ],
    },
];

const PORT_445_BLOCKED_ADVICE: &[&str] = &[
    "Port 445 (SMB) ist nicht erreichbar oder blockiert.",
    "Prüfe Windows Defender Firewall auf dem Zielsystem (Regel 'Datei- und Druckerfreigabe (SMB-In)').",
    "Stelle sicher, dass das Netzwerkprofil auf 'Privat' oder 'Domäne' steht (nicht 'Öffentlich').",
];

/// True when `marker` stands on its own in `text`. A "5" inside "Port 445", an
/// IP address such as `192.168.5.67` or a name such as `NAS-86` is no error code.
fn contains_marker(text: &str, marker: &str) -> bool {
    text.match_indices(marker).any(|(start, _)| {
        let before = text[..start].chars().next_back();
        let mut after = text[start + marker.len()..].chars();
        let next = after.next();

        let glued_before = before
            .is_some_and(|c| c.is_alphanumeric() || matches!(c, '.' | '\\' | ':' | '-' | '_'));
        let glued_after = match next {
            Some(c) if c.is_alphanumeric() || matches!(c, '\\' | '-' | '_') => true,
            Some('.') => after.next().is_some_and(|c| c.is_alphanumeric()),
            _ => false,
        };
        !glued_before && !glued_after
    })
}

/// Translates raw error messages from Windows network commands into German troubleshooting advice.
pub fn generate_troubleshooting_advice(
    error_msg: &str,
    port_445_open: bool,
    auth_ok: bool,
    read_ok: bool,
    write_ok: bool,
) -> (Option<String>, Vec<String>) {
    let mut advice: Vec<String> = Vec::new();

    if !port_445_open {
        advice.extend(PORT_445_BLOCKED_ADVICE.iter().map(|line| line.to_string()));
    }

    let err_lower = error_msg.to_lowercase();
    let known = KNOWN_SMB_ERRORS.iter().find(|known| {
        known
            .markers
            .iter()
            .any(|marker| contains_marker(error_msg, marker))
            || known
                .phrases
                .iter()
                .any(|phrase| err_lower.contains(phrase))
    });
    if let Some(known) = known {
        advice.extend(known.advice.iter().map(|line| line.to_string()));
    }

    if auth_ok && read_ok && !write_ok {
        advice.push("Lesen ist möglich, aber Schreibzugriff verweigert.".to_string());
        advice.push("Prüfe die NTFS-Berechtigungen (Sicherheit > Bearbeiten > Benutzer > Haken bei 'Schreiben' & 'Ändern').".to_string());
    }

    if advice.is_empty() && !auth_ok {
        advice.push(
            "Überprüfe, ob der Zielserver online ist und Anmeldedaten akzeptiert.".to_string(),
        );
    }

    (known.map(|known| known.code.to_string()), advice)
}

/// Outcome of the authentication phase.
struct AuthProbe {
    success: bool,
    raw_error: String,
    /// A session to the share was opened for this test; it is disconnected afterwards.
    mounted: bool,
}

/// Outcome of the write test.
#[derive(Default)]
struct WriteProbe {
    success: bool,
    /// The server stored the test file as owned by Guest.
    guest_owner: bool,
}

/// What the probes found, as far as the summary line needs it.
struct Findings<'a> {
    user: Option<&'a str>,
    latency_ms: Option<u64>,
    auth: bool,
    read: bool,
    write: bool,
    guest_downgraded: bool,
    raw_error: &'a str,
}

/// `DOMAIN\user` when a domain is given and the user carries none yet,
/// otherwise the trimmed user name.
fn qualified_username(params: &SmbTestParams) -> Option<String> {
    match (&params.domain, &params.username) {
        (Some(dom), Some(user)) if !dom.trim().is_empty() && !user.contains('\\') => {
            Some(format!("{}\\{}", dom.trim(), user.trim()))
        }
        (_, Some(user)) if !user.trim().is_empty() => Some(user.trim().to_string()),
        _ => None,
    }
}

/// `true` when the directory can be opened within `timeout`.
async fn dir_readable(path: &Path, timeout: Duration) -> bool {
    matches!(
        tokio::time::timeout(timeout, tokio::fs::read_dir(path)).await,
        Ok(Ok(_))
    )
}

/// Without credentials the share has to be readable anonymously (guest or public share).
async fn probe_anonymous_access(path: &Path) -> AuthProbe {
    if dir_readable(path, Duration::from_secs(3)).await {
        AuthProbe {
            success: true,
            raw_error: String::new(),
            mounted: false,
        }
    } else {
        AuthProbe {
            success: false,
            raw_error: "5: Zugriff verweigert. Die Freigabe erfordert Anmeldedaten (Benutzername und Kennwort).".to_string(),
            mounted: false,
        }
    }
}

/// Opens a session to the share with the given credentials to verify them.
/// Uses `WNetAddConnection2W` instead of `net use <share> <password>`, so the
/// password the technician types is never part of a command line, where
/// process auditing or an EDR on the customer's machine would log it. On
/// error 1219 that session is dropped and the attempt repeated once.
#[cfg(target_os = "windows")]
async fn authenticate(share_root: &str, user: &str, password: &str) -> AuthProbe {
    let mut result = open_session(share_root, user, password, Duration::from_secs(4)).await;
    if result == Err(Some(ERROR_SESSION_CREDENTIAL_CONFLICT)) {
        disconnect_share(share_root).await;
        result = open_session(share_root, user, password, Duration::from_secs(3)).await;
    }

    match result {
        Ok(()) => AuthProbe {
            success: true,
            raw_error: String::new(),
            mounted: true,
        },
        Err(code) => AuthProbe {
            success: false,
            raw_error: session_error_text(code),
            mounted: false,
        },
    }
}

/// Opens the session bounded by `timeout`. `Err(None)`: no answer in time.
#[cfg(target_os = "windows")]
async fn open_session(
    share_root: &str,
    user: &str,
    password: &str,
    timeout: Duration,
) -> Result<(), Option<u32>> {
    match tokio::time::timeout(timeout, add_connection_async(share_root, user, password)).await {
        Ok(result) => result.map_err(Some),
        Err(_) => Err(None),
    }
}

/// Error text in the form `net use` printed it ("Systemfehler 86: …"), so
/// [`KNOWN_SMB_ERRORS`] recognises the number and the localised wording.
#[cfg(target_os = "windows")]
fn session_error_text(code: Option<u32>) -> String {
    match code {
        Some(code) => system_error_text(code),
        None => "Zeitüberschreitung bei Authentifizierung (Server antwortet nicht)".to_string(),
    }
}

#[cfg(not(target_os = "windows"))]
async fn authenticate(_share_root: &str, _user: &str, _password: &str) -> AuthProbe {
    AuthProbe {
        success: true,
        raw_error: String::new(),
        mounted: false,
    }
}

/// Drops the session to the share (used for the 1219 retry and the final cleanup).
#[cfg(target_os = "windows")]
async fn disconnect_share(share_root: &str) {
    let root = share_root.to_string();
    let call = tokio::task::spawn_blocking(move || {
        crate::network::network_share::NetworkShareManager::new().disconnect_share(&root)
    });
    let _ = tokio::time::timeout(Duration::from_secs(2), call).await;
}

#[cfg(not(target_os = "windows"))]
async fn disconnect_share(_share_root: &str) {}

/// Lists the first directory entry; records a read error unless one is already known.
async fn read_access(path: &Path, raw_error: &mut String) -> bool {
    let listed = tokio::time::timeout(Duration::from_secs(3), async {
        match tokio::fs::read_dir(path).await {
            Ok(mut entries) => {
                let _ = entries.next_entry().await;
                true
            }
            Err(_) => false,
        }
    })
    .await;

    let readable = matches!(listed, Ok(true));
    if !readable && raw_error.is_empty() {
        *raw_error = "Leserecht verweigert (NTFS-Rechte prüfen)".to_string();
    }
    readable
}

/// Creates and deletes a marker file. Also reports whether the server stored it
/// as owned by Guest, which exposes Samba's `map to guest = Bad User`.
async fn write_access(path: &Path, raw_error: &mut String) -> WriteProbe {
    let test_file_path = path.join(format!(
        ".adminium_test_{}_{}.tmp",
        std::process::id(),
        chrono::Utc::now().timestamp_millis()
    ));
    let test_content = format!("AdminTool SMB Test - {}", chrono::Utc::now().to_rfc3339());

    let written = tokio::time::timeout(Duration::from_secs(3), async {
        if tokio::fs::write(&test_file_path, test_content.as_bytes())
            .await
            .is_err()
        {
            return None;
        }
        let guest_owner = is_file_owner_guest(&test_file_path);
        let _ = tokio::fs::remove_file(&test_file_path).await;
        Some(guest_owner)
    })
    .await;

    match written {
        Ok(Some(guest_owner)) => WriteProbe {
            success: true,
            guest_owner,
        },
        Ok(None) => {
            if raw_error.is_empty() {
                *raw_error = "Schreibzugriff verweigert (NTFS-Rechte prüfen)".to_string();
            }
            WriteProbe::default()
        }
        Err(_) => {
            if raw_error.is_empty() {
                *raw_error = "Zeitüberschreitung beim Schreibtest".to_string();
            }
            WriteProbe::default()
        }
    }
}

/// Result when neither 445 nor 139 answers: the host is offline or a firewall blocks SMB.
fn unreachable_result(server: String, share: String, start_time: Instant) -> SmbTestResult {
    let duration_ms = start_time.elapsed().as_millis();
    let (error_code, troubleshooting) =
        generate_troubleshooting_advice("Port 445 blockiert", false, false, false, false);
    let message = format!("Server '{}' ist über SMB nicht erreichbar (Port 445 und 139 geschlossen). Ziel-Host offline oder Firewall blockiert.", server);

    SmbTestResult {
        success: false,
        server,
        share,
        port_445_open: false,
        port_445_latency_ms: None,
        port_139_open: false,
        auth_success: false,
        read_success: false,
        write_success: false,
        message,
        error_code,
        troubleshooting,
        duration_ms,
    }
}

/// The one-line verdict shown above the troubleshooting list.
fn summary_message(findings: &Findings) -> String {
    let latency = findings.latency_ms.unwrap_or(1);

    if findings.auth && findings.read && findings.write {
        return match findings.user {
            Some(user) => format!(
                "SMB-Verbindung erfolgreich! Port 445 erreichbar ({} ms), Authentifizierung als '{}', Lese- und Schreibzugriff bestätigt.",
                latency, user
            ),
            None => format!(
                "SMB-Verbindung (Gast/Öffentlich) erfolgreich! Port 445 erreichbar ({} ms), Lese- und Schreibzugriff bestätigt.",
                latency
            ),
        };
    }
    if findings.guest_downgraded {
        return format!(
            "Freigabe ist öffentlich (Gastzugriff), aber Benutzer '{}' existiert auf dem Server nicht! Die Anmeldung wurde vom Server auf das Gast-Konto umgeleitet.",
            findings.user.unwrap_or("")
        );
    }
    if findings.auth && findings.read {
        return "Verbindung und Lesen erfolgreich, aber Schreibberechtigung verweigert (NTFS-Rechte prüfen).".to_string();
    }
    if findings.auth {
        return "SMB-Verbindungstest fehlgeschlagen.".to_string();
    }

    let Some(user) = findings.user else {
        return "SMB-Freigabe erfordert Anmeldedaten (Zugriff ohne Benutzer verweigert)."
            .to_string();
    };
    let raw_error = findings.raw_error;
    if raw_error.contains("1326") || raw_error.contains("86") {
        format!("Authentifizierung für '{}' fehlgeschlagen: Das Kennwort oder der Benutzername ist falsch.", user)
    } else if raw_error.contains("1219") {
        "Verbindungskonflikt (Fehler 1219): Eine andere Windows-Sitzung ist bereits mit diesem Server verbunden.".to_string()
    } else if !raw_error.is_empty() {
        format!(
            "SMB-Authentifizierung für '{}' fehlgeschlagen: {}",
            user, raw_error
        )
    } else {
        format!("SMB-Authentifizierung für '{}' abgewiesen.", user)
    }
}

#[tauri::command]
pub async fn test_network_smb_share(params: SmbTestParams) -> Result<SmbTestResult, String> {
    let start_time = Instant::now();

    // 1. Parse UNC Path
    let (server, share, subpath) = parse_unc_path(&params.unc_path)?;
    let share_root = format!(r"\\{}\{}", server, share);
    let target_unc = match &subpath {
        Some(sub) => format!(r"\\{}\{}\{}", server, share, sub),
        None => share_root.clone(),
    };

    // 2. Check Port 445 & Port 139 reachability
    let (p445_open, p445_lat) = check_tcp_port(&server, 445, 2000).await;
    let p139_timeout_ms = if p445_open { 800 } else { 1500 };
    let (p139_open, _) = check_tcp_port(&server, 139, p139_timeout_ms).await;

    // Both ports closed: the server is offline or blocks SMB, abort immediately.
    if !p445_open && !p139_open {
        return Ok(unreachable_result(server, share, start_time));
    }

    let path_obj = Path::new(&target_unc);
    let full_username = qualified_username(&params);

    // 3. Authenticate Share
    let mut auth = match &full_username {
        Some(user) => {
            authenticate(&share_root, user, params.password.as_deref().unwrap_or("")).await
        }
        None => probe_anonymous_access(path_obj).await,
    };

    // A share that still opens after the credentials were rejected allows guest access.
    let guest_accessible = !auth.success
        && full_username.is_some()
        && dir_readable(path_obj, Duration::from_secs(2)).await;

    // 4. Test Read Access
    let read_success = auth.success && read_access(path_obj, &mut auth.raw_error).await;

    // 5. Test Write Access (Create & Delete temp file)
    let write = if read_success {
        write_access(path_obj, &mut auth.raw_error).await
    } else {
        WriteProbe::default()
    };

    // Authenticated user was requested, but the server mapped the session to GUEST.
    let is_guest_downgraded = full_username.is_some() && write.success && write.guest_owner;
    if is_guest_downgraded {
        auth.success = false;
        auth.raw_error = "GUEST_FALLBACK: Benutzer existiert nicht auf dem Server.".to_string();
    }

    // 6. Cleanup mounted connection if we mounted it during this test
    if auth.mounted {
        disconnect_share(&share_root).await;
    }

    let (error_code, mut troubleshooting) = generate_troubleshooting_advice(
        &auth.raw_error,
        p445_open,
        auth.success,
        read_success,
        write.success,
    );

    // If server allows unauthenticated guest access but rejected user credentials, inform technician
    if !auth.success && guest_accessible && !is_guest_downgraded {
        if let Some(ref u) = full_username {
            troubleshooting.insert(
                0,
                format!(
                    "Hinweis: Die Freigabe erlaubt ungesicherten Gastzugriff, die Anmeldung für '{}' wurde jedoch vom Server abgewiesen (Kennwort falsch oder Benutzer unbekannt).",
                    u
                ),
            );
        }
    }

    let message = summary_message(&Findings {
        user: full_username.as_deref(),
        latency_ms: p445_lat,
        auth: auth.success,
        read: read_success,
        write: write.success,
        guest_downgraded: is_guest_downgraded,
        raw_error: &auth.raw_error,
    });

    Ok(SmbTestResult {
        success: auth.success && read_success && write.success,
        server,
        share,
        port_445_open: p445_open,
        port_445_latency_ms: p445_lat,
        port_139_open: p139_open,
        auth_success: auth.success,
        read_success,
        write_success: write.success,
        message,
        error_code,
        troubleshooting,
        duration_ms: start_time.elapsed().as_millis(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn findings(user: Option<&str>, auth: bool, read: bool, write: bool) -> Findings<'_> {
        Findings {
            user,
            latency_ms: Some(12),
            auth,
            read,
            write,
            guest_downgraded: false,
            raw_error: "",
        }
    }

    fn params(domain: Option<&str>, username: Option<&str>) -> SmbTestParams {
        SmbTestParams {
            unc_path: r"\\nas\scans".to_string(),
            username: username.map(str::to_string),
            password: None,
            domain: domain.map(str::to_string),
        }
    }

    /// Exercises the Win32 security calls end to end on a local file.
    #[cfg(target_os = "windows")]
    #[test]
    fn owner_rid_reads_the_owner_of_a_local_file() {
        let path = std::env::temp_dir().join(format!("smb_owner_{}.tmp", std::process::id()));
        std::fs::write(&path, b"x").unwrap();
        let rid = owner_rid(&path);
        let _ = std::fs::remove_file(&path);

        // The current user (or the Administrators group when elevated) owns it, never Guest.
        assert!(
            rid.is_some_and(|rid| rid != 501),
            "unexpected owner RID {rid:?}"
        );
    }

    #[test]
    fn test_parse_unc_path() {
        let (server, share, sub) = parse_unc_path(r"\\192.168.1.100\Scans\Office").unwrap();
        assert_eq!(server, "192.168.1.100");
        assert_eq!(share, "Scans");
        assert_eq!(sub, Some("Office".to_string()));

        let (server, share, sub) = parse_unc_path(r"\\SERVER01\Freigabe").unwrap();
        assert_eq!(server, "SERVER01");
        assert_eq!(share, "Freigabe");
        assert_eq!(sub, None);

        let (server, share, sub) = parse_unc_path("10.0.0.5/ScanFolder/User1").unwrap();
        assert_eq!(server, "10.0.0.5");
        assert_eq!(share, "ScanFolder");
        assert_eq!(sub, Some("User1".to_string()));

        assert!(parse_unc_path("").is_err());
        assert!(parse_unc_path(r"\\OnlyServer").is_err());
    }

    #[test]
    fn test_generate_troubleshooting_advice_logon_failure() {
        let (code, advice) =
            generate_troubleshooting_advice("Systemfehler 1326", true, false, false, false);
        assert!(code.unwrap().contains("1326"));
        assert!(advice
            .iter()
            .any(|a| a.contains("Benutzername oder Kennwort")));
    }

    #[test]
    fn test_generate_troubleshooting_advice_invalid_password_86() {
        let (code, advice) = generate_troubleshooting_advice(
            "Systemfehler 86: Das angegebene Netzwerkkennwort ist falsch.",
            true,
            false,
            false,
            false,
        );
        assert!(code.unwrap().contains("86"));
        assert!(advice.iter().any(|a| a.contains("Kennwort ist falsch")));
    }

    #[test]
    fn test_generate_troubleshooting_advice_multiple_credentials_1219() {
        let (code, advice) = generate_troubleshooting_advice(
            "Systemfehler 1219: Mehrfache Verbindungen",
            true,
            false,
            false,
            false,
        );
        assert!(code.unwrap().contains("1219"));
        assert!(advice.iter().any(|a| a.contains("Windows-Sitzung")));
    }

    #[test]
    fn test_generate_troubleshooting_advice_guest_fallback() {
        let (code, advice) = generate_troubleshooting_advice(
            "GUEST_FALLBACK: Benutzer existiert nicht",
            true,
            false,
            true,
            true,
        );
        assert!(code.unwrap().contains("GUEST_FALLBACK"));
        assert!(advice.iter().any(|a| a.contains("Gast")));
    }

    #[test]
    fn test_generate_troubleshooting_advice_port_blocked() {
        let (_, advice) = generate_troubleshooting_advice("", false, false, false, false);
        assert!(advice.iter().any(|a| a.contains("Port 445")));
    }

    #[test]
    fn troubleshooting_matches_phrases_case_insensitively_and_in_order() {
        let (code, _) = generate_troubleshooting_advice(
            "Das Konto ist GESPERRT (locked out)",
            true,
            false,
            false,
            false,
        );
        assert_eq!(code.as_deref(), Some("1909 (Account Locked Out)"));

        let (code, _) =
            generate_troubleshooting_advice("Systemfehler 5", true, false, false, false);
        assert_eq!(code.as_deref(), Some("5 (Access Denied)"));
    }

    #[test]
    fn numbers_inside_ports_addresses_and_names_are_no_error_codes() {
        for text in [
            "Port 445 blockiert",
            "Server 192.168.5.67 antwortet nicht",
            r"\\NAS-86\Scans ist nicht erreichbar",
        ] {
            let (code, _) = generate_troubleshooting_advice(text, true, false, false, false);
            assert_eq!(code, None, "{text}");
        }

        let (code, _) = generate_troubleshooting_advice(
            "192.168.5.67: Systemfehler 1326 aufgetreten.",
            true,
            false,
            false,
            false,
        );
        assert_eq!(code.as_deref(), Some("1326 (Logon Failure)"));
    }

    #[test]
    fn troubleshooting_adds_write_hint_and_fallback() {
        let (code, advice) = generate_troubleshooting_advice("", true, true, true, false);
        assert_eq!(code, None);
        assert!(advice
            .iter()
            .any(|a| a.contains("Schreibzugriff verweigert")));

        let (_, advice) = generate_troubleshooting_advice("", true, false, false, false);
        assert_eq!(
            advice,
            vec!["Überprüfe, ob der Zielserver online ist und Anmeldedaten akzeptiert."]
        );
    }

    #[test]
    fn qualified_username_prefixes_the_domain_once() {
        assert_eq!(
            qualified_username(&params(Some("CORP"), Some(" scan "))),
            Some("CORP\\scan".to_string())
        );
        assert_eq!(
            qualified_username(&params(Some("CORP"), Some("OTHER\\scan"))),
            Some("OTHER\\scan".to_string())
        );
        assert_eq!(
            qualified_username(&params(None, Some("scan"))),
            Some("scan".to_string())
        );
        assert_eq!(qualified_username(&params(None, Some("  "))), None);
        assert_eq!(qualified_username(&params(Some("CORP"), None)), None);
    }

    #[test]
    fn summary_message_reports_success_with_and_without_user() {
        let with_user = summary_message(&findings(Some("scan"), true, true, true));
        assert!(with_user.contains("(12 ms), Authentifizierung als 'scan'"));

        let guest = summary_message(&findings(None, true, true, true));
        assert!(guest.starts_with("SMB-Verbindung (Gast/Öffentlich) erfolgreich!"));
    }

    #[test]
    fn summary_message_explains_partial_failures() {
        let read_only = summary_message(&findings(Some("scan"), true, true, false));
        assert!(read_only.contains("Schreibberechtigung verweigert"));

        let unreadable = summary_message(&findings(Some("scan"), true, false, false));
        assert_eq!(unreadable, "SMB-Verbindungstest fehlgeschlagen.");

        let anonymous = summary_message(&findings(None, false, false, false));
        assert!(anonymous.contains("erfordert Anmeldedaten"));
    }

    #[test]
    fn summary_message_distinguishes_auth_errors() {
        let mut f = findings(Some("scan"), false, false, false);
        f.raw_error = "Systemfehler 1326 aufgetreten.";
        assert!(summary_message(&f).contains("Kennwort oder der Benutzername ist falsch"));

        f.raw_error = "Systemfehler 1219 aufgetreten.";
        assert!(summary_message(&f).starts_with("Verbindungskonflikt (Fehler 1219)"));

        f.raw_error = "Zeitüberschreitung bei Authentifizierung";
        assert_eq!(
            summary_message(&f),
            "SMB-Authentifizierung für 'scan' fehlgeschlagen: Zeitüberschreitung bei Authentifizierung"
        );

        f.raw_error = "";
        assert_eq!(
            summary_message(&f),
            "SMB-Authentifizierung für 'scan' abgewiesen."
        );

        f.guest_downgraded = true;
        assert!(summary_message(&f).contains("auf das Gast-Konto umgeleitet"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_session_error_text_is_classified_like_net_use_output() {
        for code in [86u32, 1326, 1219, 53, 67] {
            let text = session_error_text(Some(code));
            assert!(!text.contains("os error"), "{text}");
            let (classified, advice) =
                generate_troubleshooting_advice(&text, true, false, false, false);
            assert!(
                classified
                    .as_deref()
                    .is_some_and(|c| c.starts_with(&format!("{code} ("))),
                "{code}: {text} -> {classified:?}"
            );
            assert!(!advice.is_empty());
        }
        assert!(session_error_text(None).contains("Zeitüberschreitung"));
    }

    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn test_authenticate_reports_a_missing_share() {
        let share = format!(r"\\127.0.0.1\adminium_missing_share_{}", std::process::id());
        let probe = authenticate(&share, "", "").await;
        assert!(!probe.success);
        assert!(!probe.mounted);
        assert!(
            probe.raw_error.starts_with("Systemfehler ")
                || probe.raw_error.contains("Zeitüberschreitung"),
            "{}",
            probe.raw_error
        );
    }
}
