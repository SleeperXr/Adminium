//! SMB-Sitzungen über native Windows-APIs (für den SMB-Tester im Netzwerk-Tab).
//!
//! Verwendet `WNetAddConnection2W` und `WNetCancelConnection2W` aus der
//! Windows MPR-API anstelle von `Command::new("net")`, um Defender-Heuristiken
//! zu vermeiden (Win32/BrowserKill.A!MTB).

#[allow(dead_code)]
pub struct NetworkShareManager;

#[cfg(target_os = "windows")]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

impl NetworkShareManager {
    pub fn new() -> Self {
        Self
    }

    pub fn disconnect_share(&self, target: &str) -> Result<(), String> {
        let cleaned_target = target.trim();
        if cleaned_target.is_empty() {
            return Err("Kein Target zum Trennen angegeben.".to_string());
        }

        #[cfg(target_os = "windows")]
        {
            use windows::core::PCWSTR;
            use windows::Win32::Foundation::WIN32_ERROR;
            use windows::Win32::NetworkManagement::WNet::{
                WNetCancelConnection2W, NET_CONNECT_FLAGS,
            };

            // Laufwerksbuchstabe → "Z:", UNC-Pfad bleibt wie er ist
            let disconnect_arg = if cleaned_target.contains('\\') {
                cleaned_target.to_string()
            } else {
                format!("{}:", cleaned_target.trim_end_matches(':'))
            };

            let wide = to_wide_null(&disconnect_arg);

            // Safety: wide-Puffer ist gültig für die Dauer des Aufrufs.
            let result = unsafe {
                WNetCancelConnection2W(PCWSTR(wide.as_ptr()), NET_CONNECT_FLAGS(0), true)
            };

            if result == WIN32_ERROR(0) {
                Ok(())
            } else {
                Err(format!("Trennen fehlgeschlagen: Fehlercode {:?}", result))
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            let _ = cleaned_target;
            Err("Netzlaufwerk-Trennung nur unter Windows unterstützt.".to_string())
        }
    }
}

/// Win32 error 1219: another session to the server holds different credentials.
pub const ERROR_SESSION_CREDENTIAL_CONFLICT: u32 = 1219;

/// A Win32 error as `net use` printed it ("Systemfehler 86: <system message>"),
/// so code that recognises errors by number or wording keeps working.
pub fn system_error_text(code: u32) -> String {
    let message = std::io::Error::from_raw_os_error(code as i32).to_string();
    let message = message.trim_end_matches(&format!(" (os error {code})"));
    format!("Systemfehler {code}: {message}")
}

/// [`add_connection`] on a blocking thread, for async callers.
#[cfg(target_os = "windows")]
pub async fn add_connection_async(
    remote_path: &str,
    username: &str,
    password: &str,
) -> Result<(), u32> {
    let (remote, user, pass) = (
        remote_path.to_string(),
        username.to_string(),
        password.to_string(),
    );
    // Win32 error 995 (operation aborted) if the blocking task was cancelled,
    // which only happens while the runtime shuts down.
    const ERROR_OPERATION_ABORTED: u32 = 995;
    tokio::task::spawn_blocking(move || add_connection(&remote, &user, &pass))
        .await
        .unwrap_or(Err(ERROR_OPERATION_ABORTED))
}

/// Opens an SMB session to `remote_path` (`\\server\share`) without a drive
/// letter via `WNetAddConnection2W`, so the password never appears on a
/// command line, where process auditing (event 4688) or an EDR on the
/// customer's machine would log it. It takes any share and passes the password
/// exactly as entered. An empty `username` uses the current account. Returns the Win32 error code on failure.
#[cfg(target_os = "windows")]
pub fn add_connection(remote_path: &str, username: &str, password: &str) -> Result<(), u32> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::WIN32_ERROR;
    use windows::Win32::NetworkManagement::WNet::{
        WNetAddConnection2W, NETRESOURCEW, NET_CONNECT_FLAGS, RESOURCETYPE_DISK,
    };

    let remote = to_wide_null(remote_path);
    let user = to_wide_null(username);
    let pass = to_wide_null(password);

    let resource = NETRESOURCEW {
        dwType: RESOURCETYPE_DISK,
        lpRemoteName: PWSTR(remote.as_ptr() as *mut u16),
        ..Default::default()
    };
    let user_ptr = if username.is_empty() {
        PCWSTR::null()
    } else {
        PCWSTR(user.as_ptr())
    };

    // SAFETY: all strings are NUL-terminated and outlive the call; flags 0
    // mean not persistent and no credential dialog.
    let result = unsafe {
        WNetAddConnection2W(
            &resource,
            PCWSTR(pass.as_ptr()),
            user_ptr,
            NET_CONNECT_FLAGS(0),
        )
    };
    if result == WIN32_ERROR(0) {
        Ok(())
    } else {
        Err(result.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_disconnect_share_empty() {
        let manager = NetworkShareManager::new();
        assert!(manager.disconnect_share("   ").is_err());
    }
}
