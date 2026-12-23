use std::env;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Configures Microsoft Edge WebView2 before Tauri initializes.
///
/// Solves the "Das Datenverzeichnis konnte nicht erstellt werden / Access
/// Denied" failure when a technician elevates the tool over the shoulder of a
/// standard domain user (UAC with different admin credentials).
///
/// Earlier approaches used one fixed data folder shared by every run, at
/// times under `%PROGRAMDATA%` with Everyone granted full control. A folder created by one account is not usable by the other, and
/// WebView2 does not support sharing a user data folder between processes of
/// different users or integrity levels - which is exactly what "Admin-Neustart"
/// produces while the unelevated instance is still shutting down. Opening the
/// folder to Everyone hid that, but it let any local user plant or alter data
/// that an elevated process with Tauri IPC then loaded, and left the folder
/// behind on every customer machine.
///
/// The data folder is now private to the process and never shared:
///
/// - Unelevated start: `%TEMP%\Adminium_<PID>\WebView2` in the user's
///   own profile, as the tool always worked for standard users.
/// - Elevated start (including a domain admin elevating on a standard user's
///   session): a folder with an unguessable name under `%SystemRoot%\Temp`,
///   created with a protected DACL for SYSTEM, Administrators, the account
///   the tool runs as and - when it differs - the account owning the desktop
///   shell, which the de-elevated WebView2 processes run as.
///   `%TEMP%` is avoided there because it is not guaranteed to belong to
///   the elevated account, and anything an elevated process writes into
///   another user's profile stays modifiable by that user.
///
/// Both are removed on exit and swept by [`cleanup_old_temp_dirs`] later.
#[cfg(target_os = "windows")]
pub fn setup_webview_environment() {
    std::thread::spawn(cleanup_old_temp_dirs);

    if env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
        let data_dir = if crate::system_info::is_admin() {
            protected_dir::create_elevated_webview_base().map(|base| base.join("WebView2"))
        } else {
            Some(get_temp_base_dir().join("WebView2"))
        };
        // If no private folder can be prepared, leave the variable unset:
        // Tauri then falls back to its own per-user default. A shared or
        // world-writable folder is never used.
        if let Some(dir) = data_dir.filter(|d| prepare_private_dir(d)) {
            env::set_var("WEBVIEW2_USER_DATA_FOLDER", &dir);
        }
    }

    if env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
        let cross_user = sandbox_workaround_needed(
            session_identity::process_account(),
            session_identity::session_account(),
        );
        env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            webview_browser_arguments(cross_user),
        );
    }
}

#[cfg(not(target_os = "windows"))]
pub fn setup_webview_environment() {}

/// Creates `dir` and confirms the current process can write into it.
fn prepare_private_dir(dir: &Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".write_probe");
    let writable = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    writable
}

/// Chromium's sandbox fails when the browser runs as a different user than the
/// one who owns the desktop, which is the over-the-shoulder elevation case, so
/// the sandbox is only switched off there. Unknown identities keep the
/// workaround, matching the behaviour before this check existed.
fn sandbox_workaround_needed(process: Option<AccountName>, session: Option<AccountName>) -> bool {
    match (process, session) {
        (Some(p), Some(s)) => !p.same_account(&s),
        _ => true,
    }
}

fn webview_browser_arguments(cross_user: bool) -> &'static str {
    if cross_user {
        "--no-sandbox --disable-gpu-shader-disk-cache"
    } else {
        "--disable-gpu-shader-disk-cache"
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct AccountName {
    domain: String,
    name: String,
}

impl AccountName {
    fn same_account(&self, other: &AccountName) -> bool {
        self.name.eq_ignore_ascii_case(&other.name)
            && self.domain.eq_ignore_ascii_case(&other.domain)
    }
}

/// Resolves the account a process token belongs to and the account logged on
/// to the interactive session, to tell over-the-shoulder elevation (different
/// accounts) apart from ordinary UAC elevation of the same account.
#[cfg(target_os = "windows")]
mod session_identity {
    use super::AccountName;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        GetTokenInformation, LookupAccountSidW, TokenUser, SID_NAME_USE, TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    const WTS_CURRENT_SESSION: u32 = u32::MAX;
    const WTS_USER_NAME: i32 = 5;
    const WTS_DOMAIN_NAME: i32 = 7;

    #[link(name = "wtsapi32")]
    extern "system" {
        fn WTSQuerySessionInformationW(
            server: HANDLE,
            session_id: u32,
            info_class: i32,
            buffer: *mut *mut u16,
            bytes_returned: *mut u32,
        ) -> i32;
        fn WTSFreeMemory(memory: *mut core::ffi::c_void);
    }

    fn wide_to_string(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    fn query_session_string(info_class: i32) -> Option<String> {
        let mut buffer: *mut u16 = std::ptr::null_mut();
        let mut bytes: u32 = 0;
        // SAFETY: a null server handle selects the local server; on success
        // the buffer is a WTS-allocated, NUL-terminated UTF-16 string of
        // `bytes` bytes, released with WTSFreeMemory below.
        let ok = unsafe {
            WTSQuerySessionInformationW(
                std::ptr::null_mut(),
                WTS_CURRENT_SESSION,
                info_class,
                &mut buffer,
                &mut bytes,
            )
        };
        if ok == 0 || buffer.is_null() {
            return None;
        }
        let len = (bytes as usize) / 2;
        // SAFETY: WTS reported `bytes` valid bytes at `buffer`.
        let value = wide_to_string(unsafe { std::slice::from_raw_parts(buffer, len) });
        // SAFETY: `buffer` was allocated by WTSQuerySessionInformationW.
        unsafe { WTSFreeMemory(buffer.cast()) };
        Some(value)
    }

    /// The account logged on to the interactive session this process runs in.
    pub fn session_account() -> Option<AccountName> {
        let name = query_session_string(WTS_USER_NAME)?;
        if name.is_empty() {
            return None;
        }
        let domain = query_session_string(WTS_DOMAIN_NAME).unwrap_or_default();
        Some(AccountName { domain, name })
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn ConvertSidToStringSidW(sid: *mut core::ffi::c_void, string_sid: *mut *mut u16) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(memory: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    /// The account the current process token belongs to.
    pub fn process_account() -> Option<AccountName> {
        with_process_user_sid(lookup_account)
    }

    /// The SID of the account the current process token belongs to, as a
    /// string (`S-1-5-21-…`).
    pub fn process_user_sid() -> Option<String> {
        with_process_user_sid(sid_to_string)
    }

    #[repr(C)]
    struct WtsProcessInfoW {
        session_id: u32,
        process_id: u32,
        process_name: *mut u16,
        user_sid: *mut core::ffi::c_void,
    }

    #[link(name = "wtsapi32")]
    extern "system" {
        fn WTSEnumerateProcessesW(
            server: HANDLE,
            reserved: u32,
            version: u32,
            process_info: *mut *mut WtsProcessInfoW,
            count: *mut u32,
        ) -> i32;
    }

    /// The SID of the account running the desktop shell (explorer.exe). WebView2
    /// launches its de-elevated processes through the shell, so they run as
    /// this account. Read from the process list, which needs no access to the
    /// shell's token.
    pub fn shell_user_sid() -> Option<String> {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetShellWindow, GetWindowThreadProcessId,
        };

        // SAFETY: both calls only read window state; `pid` is a valid out pointer.
        let shell_pid = unsafe {
            let shell = GetShellWindow();
            if shell.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(shell, &mut pid);
            pid
        };
        if shell_pid == 0 {
            return None;
        }

        let mut info: *mut WtsProcessInfoW = std::ptr::null_mut();
        let mut count = 0u32;
        // SAFETY: a null server handle selects the local server; on success
        // `info` points at `count` entries allocated by WTS, released below.
        if unsafe { WTSEnumerateProcessesW(std::ptr::null_mut(), 0, 1, &mut info, &mut count) } == 0
            || info.is_null()
        {
            return None;
        }
        // SAFETY: WTS returned `count` valid entries at `info`.
        let processes = unsafe { std::slice::from_raw_parts(info, count as usize) };
        let sid = processes
            .iter()
            .find(|p| p.process_id == shell_pid && !p.user_sid.is_null())
            .and_then(|p| sid_to_string(p.user_sid));
        // SAFETY: `info` was allocated by WTSEnumerateProcessesW and is not used afterwards.
        unsafe { WTSFreeMemory(info.cast()) };
        sid
    }

    /// Calls `f` with the user SID of the current process token.
    fn with_process_user_sid<R>(f: impl FnOnce(*mut core::ffi::c_void) -> Option<R>) -> Option<R> {
        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: GetCurrentProcess returns a pseudo handle that needs no
        // closing; the token handle is closed below on every path.
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return None;
        }

        let mut needed: u32 = 0;
        // SAFETY: a size query with a null buffer; only `needed` is written.
        unsafe { GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut needed) };
        let mut buffer = vec![0u8; needed as usize];
        // SAFETY: `buffer` holds `needed` bytes as requested by the call above.
        let ok = unsafe {
            GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                needed,
                &mut needed,
            )
        };
        let result = if ok == 0 || buffer.len() < std::mem::size_of::<TOKEN_USER>() {
            None
        } else {
            // SAFETY: GetTokenInformation(TokenUser) filled `buffer` with a
            // TOKEN_USER whose SID points into the same buffer, alive until
            // the end of this block.
            let sid = unsafe { (*(buffer.as_ptr() as *const TOKEN_USER)).User.Sid };
            f(sid)
        };

        // SAFETY: `token` was opened above and is closed exactly once.
        unsafe { CloseHandle(token) };
        result
    }

    fn sid_to_string(sid: *mut core::ffi::c_void) -> Option<String> {
        let mut raw: *mut u16 = std::ptr::null_mut();
        // SAFETY: `sid` is a valid SID; on success `raw` is a LocalAlloc'ed,
        // NUL-terminated UTF-16 string, released with LocalFree below.
        if unsafe { ConvertSidToStringSidW(sid, &mut raw) } == 0 || raw.is_null() {
            return None;
        }
        let mut len = 0;
        // SAFETY: `raw` is NUL-terminated, so every read up to the NUL is in bounds.
        while unsafe { *raw.add(len) } != 0 {
            len += 1;
        }
        // SAFETY: `len` UTF-16 units before the NUL were just read above.
        let value = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(raw, len) });
        // SAFETY: `raw` was allocated by ConvertSidToStringSidW.
        unsafe { LocalFree(raw.cast()) };
        Some(value)
    }

    fn lookup_account(sid: *mut core::ffi::c_void) -> Option<AccountName> {
        let mut name = vec![0u16; 256];
        let mut domain = vec![0u16; 256];
        let mut name_len = name.len() as u32;
        let mut domain_len = domain.len() as u32;
        let mut use_kind: SID_NAME_USE = 0;
        // SAFETY: both buffers are writable for the lengths passed in.
        let ok = unsafe {
            LookupAccountSidW(
                std::ptr::null(),
                sid,
                name.as_mut_ptr(),
                &mut name_len,
                domain.as_mut_ptr(),
                &mut domain_len,
                &mut use_kind,
            )
        };
        if ok == 0 {
            return None;
        }
        Some(AccountName {
            domain: wide_to_string(&domain),
            name: wide_to_string(&name),
        })
    }
}

/// Protected folders of an elevated run, so exit cleanup can remove them
/// alongside the per-process `%TEMP%` directory.
static ELEVATED_DIRS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// `%SystemRoot%\Temp`, where elevated runs keep their WebView2 data.
fn system_temp_dir() -> PathBuf {
    let root = env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    PathBuf::from(root).join("Temp")
}

/// Creates the protected folders of an elevated run.
#[cfg(target_os = "windows")]
mod protected_dir {
    use super::{system_temp_dir, ELEVATED_DIRS};
    use std::collections::hash_map::RandomState;
    use std::hash::BuildHasher;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
    use windows_sys::Win32::Storage::FileSystem::CreateDirectoryW;

    /// Protected DACL (`P` blocks inheritance): full access for SYSTEM,
    /// BUILTIN\Administrators and the account the tool runs as, nobody else.
    /// Without `P` the folder would inherit "Users: create files/folders" from
    /// `%SystemRoot%\Temp`, letting any local user drop content into data an
    /// elevated process loads.
    ///
    /// The account is named by its SID. v0.8.10 granted the owner (`OW`)
    /// instead, but objects an elevated process creates are owned by
    /// BUILTIN\Administrators, and WebView2 opens its data folder without that
    /// group. Every elevated start then failed with "Das Datenverzeichnis
    /// konnte nicht erstellt werden" and a blank window.
    ///
    /// `shell_sid` is the account owning the desktop shell. WebView2 refuses to
    /// run elevated and restarts its processes through explorer.exe, so they run
    /// as that account. For a technician elevating with domain admin credentials
    /// in a standard user's session that is the standard user, who was locked
    /// out of the folder: "Das Datenverzeichnis konnte nicht erstellt werden".
    /// Granting that account adds no exposure, as it owns the WebView2
    /// processes and their memory anyway. It is skipped when it is the tool's
    /// own account.
    ///
    /// Returns `None` unless every SID is a plain SID string, so nothing but a
    /// SID can end up in the descriptor.
    pub(super) fn protected_sddl(user_sid: &str, shell_sid: Option<&str>) -> Option<String> {
        let is_sid = |sid: &str| {
            sid.starts_with("S-1-") && sid[2..].bytes().all(|b| b.is_ascii_digit() || b == b'-')
        };
        if !is_sid(user_sid) {
            return None;
        }
        let mut sddl = format!("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;{user_sid})");
        if let Some(shell) = shell_sid.filter(|s| !s.eq_ignore_ascii_case(user_sid)) {
            if !is_sid(shell) {
                return None;
            }
            sddl.push_str(&format!("(A;OICI;FA;;;{shell})"));
        }
        Some(sddl)
    }

    const SDDL_REVISION_1: u32 = 1;

    #[link(name = "advapi32")]
    extern "system" {
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
            string_security_descriptor: *const u16,
            revision: u32,
            security_descriptor: *mut *mut core::ffi::c_void,
            size: *mut u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(memory: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    fn wide(value: &std::ffi::OsStr) -> Vec<u16> {
        value.encode_wide().chain(std::iter::once(0)).collect()
    }

    /// Creates `path` with the DACL described by `sddl` in a single call.
    /// Fails if the path already exists, so a folder pre-created by someone
    /// else is never adopted.
    pub(super) fn create_protected(path: &Path, sddl: &str) -> bool {
        let sddl = wide(std::ffi::OsStr::new(sddl));
        let mut descriptor: *mut core::ffi::c_void = std::ptr::null_mut();
        // SAFETY: `sddl` is NUL-terminated; on success the descriptor is
        // LocalAlloc'ed and released with LocalFree below.
        let converted = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                std::ptr::null_mut(),
            )
        };
        if converted == 0 || descriptor.is_null() {
            return false;
        }

        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let path_w = wide(path.as_os_str());
        // SAFETY: `path_w` is NUL-terminated and `attributes` points at a
        // descriptor that stays alive until LocalFree after this call.
        let created = unsafe { CreateDirectoryW(path_w.as_ptr(), &attributes) };
        // SAFETY: `descriptor` was allocated by the conversion above.
        unsafe { LocalFree(descriptor) };
        created != 0
    }

    /// SYSTEM and Administrators only. Programs from this folder run elevated,
    /// so not even the unelevated processes of the same user may change them.
    const ADMIN_ONLY_SDDL: &str = "D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)";

    pub fn create_elevated_webview_base() -> Option<PathBuf> {
        let user_sid = super::session_identity::process_user_sid()?;
        let shell_sid = super::session_identity::shell_user_sid();
        create_in_system_temp(&protected_sddl(&user_sid, shell_sid.as_deref())?)
    }

    pub fn create_elevated_tools_base() -> Option<PathBuf> {
        create_in_system_temp(ADMIN_ONLY_SDDL)
    }

    /// Creates `%SystemRoot%\Temp\Adminium_<PID>_<nonce>` and records
    /// it for exit cleanup. The random nonce keeps the name unguessable, since
    /// users may create entries in that directory but cannot list it.
    fn create_in_system_temp(sddl: &str) -> Option<PathBuf> {
        let nonce = RandomState::new().hash_one((std::process::id(), std::time::SystemTime::now()));
        let base =
            system_temp_dir().join(format!("Adminium_{}_{:016x}", std::process::id(), nonce));
        if !create_protected(&base, sddl) {
            return None;
        }
        ELEVATED_DIRS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(base.clone());
        Some(base)
    }
}

/// Returns the base directory for storing application data (config, cache).
/// If the directory containing the executable is writeable, we run in portable mode
/// and use that folder. Otherwise, we fall back to %APPDATA%\Adminium.
pub fn get_app_base_dir() -> PathBuf {
    static BASE_DIR: OnceLock<PathBuf> = OnceLock::new();
    BASE_DIR
        .get_or_init(|| {
            if let Ok(exe_path) = std::env::current_exe() {
                if let Some(exe_dir) = exe_path.parent() {
                    // Test if we can write to the executable's directory.
                    let test_file = exe_dir.join(".writable_test");
                    if std::fs::write(&test_file, b"").is_ok() {
                        let _ = std::fs::remove_file(test_file);
                        return exe_dir.to_path_buf();
                    }
                }
            }
            // Fallback to APPDATA
            if let Ok(appdata) = std::env::var("APPDATA") {
                PathBuf::from(appdata).join("Adminium")
            } else {
                std::env::current_dir().unwrap_or_default().join("Adminium")
            }
        })
        .clone()
}

/// Checks whether a temp directory name belongs to a dead instance of this application.
fn should_cleanup_temp_dir(name_str: &str, current_pid: u32) -> bool {
    let rest = match name_str.strip_prefix("Adminium_") {
        Some(s) => s,
        None => return false,
    };
    // Elevated WebView2 folders carry a random suffix: Adminium_<PID>_<nonce>.
    let pid_str = rest.split('_').next().unwrap_or(rest);

    let pid: u32 = match pid_str.parse() {
        Ok(p) => p,
        Err(_) => return false,
    };

    pid != current_pid && !is_process_running(pid)
}

/// Processes a single temp directory entry, deleting it if it is orphaned.
fn process_temp_entry(entry: &std::fs::DirEntry, current_pid: u32) {
    let name = entry.file_name();
    let name_str = name.to_string_lossy();

    if !should_cleanup_temp_dir(&name_str, current_pid) {
        return;
    }

    let path = entry.path();
    if let Err(e) = std::fs::remove_dir_all(&path) {
        eprintln!("Failed to cleanup old temp dir {}: {}", path.display(), e);
    } else {
        println!("Cleaned up old temp directory: {}", name_str);
    }
}

/// Cleans up old temp directories from previous process runs.
/// Called on startup to ensure no orphaned directories remain.
pub fn cleanup_old_temp_dirs() {
    let current_pid = std::process::id();
    let mut roots = vec![env::temp_dir()];
    // Elevated runs keep their WebView2 data in the system temp. Only an
    // elevated process may list and delete there, so only it sweeps it.
    if crate::system_info::is_admin() {
        roots.push(system_temp_dir());
    }
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.flatten() {
            process_temp_entry(&entry, current_pid);
        }
    }
}

/// Checks if a process with the given PID is still running using Win32 API.
#[cfg(target_os = "windows")]
fn is_process_running(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }

        let mut exit_code: u32 = 0;
        let success = GetExitCodeProcess(handle, &mut exit_code);
        CloseHandle(handle);

        success != 0 && exit_code == STILL_ACTIVE as u32
    }
}

#[cfg(not(target_os = "windows"))]
fn is_process_running(_pid: u32) -> bool {
    false
}

/// Folder for programs this run unpacks and starts.
///
/// An elevated run uses a folder only administrators can write to: in `%TEMP%`
/// any process of the user could replace a program before it is started with
/// administrator rights. Without elevation there is nothing to gain that way,
/// so the per-process `%TEMP%` folder is used. Both are removed on exit.
pub fn get_unpack_base_dir() -> PathBuf {
    static UNPACK_DIR: OnceLock<PathBuf> = OnceLock::new();
    UNPACK_DIR
        .get_or_init(|| {
            #[cfg(target_os = "windows")]
            if crate::system_info::is_admin() {
                if let Some(dir) = protected_dir::create_elevated_tools_base() {
                    return dir;
                }
                eprintln!("Failed to create the protected tools directory, using %TEMP%");
            }
            get_temp_base_dir()
        })
        .clone()
}

/// Returns the path to the temporary tools directory and extracts the embedded tools once per run.
pub fn get_portable_tools_dir() -> PathBuf {
    static TOOLS_DIR: OnceLock<PathBuf> = OnceLock::new();
    TOOLS_DIR
        .get_or_init(|| {
            // Cleanup old temp directories from previous runs asynchronously in background
            std::thread::spawn(cleanup_old_temp_dirs);

            let tools_dir = get_unpack_base_dir().join("tools");

            // Ensure the directory exists
            if let Err(e) = std::fs::create_dir_all(&tools_dir) {
                eprintln!("Failed to create tools directory: {}", e);
            }

            // List of files to extract
            let files: &[(&str, &[u8])] = &[
                ("7za.exe", include_bytes!("../tools/7za.exe")),
                (
                    "Everything64.dll",
                    include_bytes!("../tools/Everything64.dll"),
                ),
                ("cygwin1.dll", include_bytes!("../tools/cygwin1.dll")),
                ("es.exe", include_bytes!("../tools/es.exe")),
                ("everything.exe", include_bytes!("../tools/everything.exe")),
                ("iperf2.exe", include_bytes!("../tools/iperf2.exe")),
                ("iperf3.exe", include_bytes!("../tools/iperf3.exe")),
                ("speedtest.exe", include_bytes!("../tools/speedtest.exe")),
            ];

            for &(name, bytes) in files {
                let dest_path = tools_dir.join(name);
                // Always written: an existing file of the same size proves nothing.
                if let Err(e) = std::fs::write(&dest_path, bytes) {
                    eprintln!("Failed to extract tool '{}': {}", name, e);
                }
            }

            tools_dir
        })
        .clone()
}

/// Returns the base temporary directory path (without the 'tools' suffix).
/// This is used for cleanup.
pub fn get_temp_base_dir() -> PathBuf {
    let pid = std::process::id();
    env::temp_dir().join(format!("Adminium_{}", pid))
}

/// Cleans up the entire temporary directory for this process.
/// Should be called on application exit.
pub fn cleanup_temp_tools_dir() {
    let mut dirs = vec![get_temp_base_dir()];
    dirs.extend(
        ELEVATED_DIRS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .drain(..),
    );
    for temp_dir in dirs {
        if !temp_dir.exists() {
            continue;
        }
        // WebView2 still holds its data files while the window closes, so the
        // folder usually survives this call. Leaving it for the next start is
        // not enough: the tool is often deleted after a single run, and then
        // there is no next start.
        if std::fs::remove_dir_all(&temp_dir).is_err() {
            schedule_deferred_removal(&temp_dir);
        }
    }
}

/// Deletes `path` a few seconds after this process has exited, once the
/// WebView2 child processes have released their files.
///
/// Uses `cmd /c rmdir /s /q`, which removes junctions and symlinks without
/// following them. Paths cmd could misread are skipped; those folders fall
/// back to the sweep in [`cleanup_old_temp_dirs`].
#[cfg(target_os = "windows")]
fn schedule_deferred_removal(path: &Path) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let Some(command) = deferred_removal_command(path) else {
        return;
    };
    let _ = std::process::Command::new("cmd.exe")
        .raw_arg(command)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

#[cfg(not(target_os = "windows"))]
fn schedule_deferred_removal(_path: &Path) {}

/// Builds the verbatim cmd.exe arguments for [`schedule_deferred_removal`].
///
/// `ping -n 6` waits about five seconds without needing a console. `%` is
/// rejected because cmd expands `%VAR%` even inside quotes, `"` because it
/// would end the quoted path.
fn deferred_removal_command(path: &Path) -> Option<String> {
    let text = path.to_str()?;
    if text.is_empty() || text.contains('%') || text.contains('"') {
        return None;
    }
    Some(format!(
        r#"/d /c "ping -n 6 127.0.0.1 >nul & rmdir /s /q "{}"""#,
        text
    ))
}

/// Decodes a byte slice from Windows OEM Code Page (CP850) into a UTF-8 String.
/// If not on Windows or if decoding fails, falls back to lossy UTF-8 decoding.
pub fn decode_oem_to_utf8(bytes: &[u8]) -> String {
    #[cfg(target_os = "windows")]
    {
        extern "system" {
            pub fn MultiByteToWideChar(
                code_page: u32,
                flags: u32,
                multi_byte_str: *const u8,
                multi_byte_len: i32,
                wide_char_str: *mut u16,
                wide_char_len: i32,
            ) -> i32;
        }
        const CP_OEMCP: u32 = 1;

        if bytes.is_empty() {
            return String::new();
        }

        let len = bytes.len() as i32;
        let size = unsafe {
            MultiByteToWideChar(CP_OEMCP, 0, bytes.as_ptr(), len, std::ptr::null_mut(), 0)
        };

        if size <= 0 {
            return String::from_utf8_lossy(bytes).into_owned();
        }

        let mut buf = vec![0u16; size as usize];
        let written = unsafe {
            MultiByteToWideChar(CP_OEMCP, 0, bytes.as_ptr(), len, buf.as_mut_ptr(), size)
        };

        if written <= 0 {
            return String::from_utf8_lossy(bytes).into_owned();
        }

        String::from_utf16(&buf[..written as usize])
            .unwrap_or_else(|_| String::from_utf8_lossy(bytes).into_owned())
    }
    #[cfg(not(target_os = "windows"))]
    {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tools_extraction() {
        let tools_dir = get_portable_tools_dir();
        assert!(tools_dir.exists(), "Tools directory should exist");

        let expected_files = [
            "7za.exe",
            "Everything64.dll",
            "cygwin1.dll",
            "es.exe",
            "everything.exe",
            "iperf2.exe",
            "iperf3.exe",
            "speedtest.exe",
        ];

        for filename in expected_files {
            let file_path = tools_dir.join(filename);
            assert!(
                file_path.exists(),
                "File {} should exist after extraction",
                filename
            );
            let metadata = file_path.metadata().expect("Metadata should be queryable");
            assert!(metadata.len() > 0, "File {} should not be empty", filename);
        }
    }

    #[test]
    fn test_should_cleanup_temp_dir() {
        let current_pid = std::process::id();
        assert!(!should_cleanup_temp_dir("OtherFolder", current_pid));
        assert!(!should_cleanup_temp_dir("Adminium_invalid", current_pid));
        assert!(!should_cleanup_temp_dir(
            &format!("Adminium_{}", current_pid),
            current_pid
        ));
        // High unused PID (assuming PID 999999 is not running)
        assert!(should_cleanup_temp_dir("Adminium_999999", current_pid));
        // Elevated WebView2 folders carry a random suffix after the PID.
        assert!(should_cleanup_temp_dir(
            "Adminium_999999_00ab12cd34ef5678",
            current_pid
        ));
        assert!(!should_cleanup_temp_dir(
            &format!("Adminium_{}_00ab12cd34ef5678", current_pid),
            current_pid
        ));
        assert!(!should_cleanup_temp_dir(
            "Adminium_probe_97644",
            current_pid
        ));
    }

    #[test]
    fn test_prepare_private_dir_creates_writable_folder() {
        // The full setup is not called here: it would delete the legacy
        // ProgramData folder on the developer machine and set process-wide
        // environment variables that leak into other tests.
        let dir = env::temp_dir()
            .join(format!("adminium_test_webview_{}", std::process::id()))
            .join("WebView2");
        assert!(prepare_private_dir(&dir));
        assert!(dir.is_dir());
        assert!(
            !dir.join(".write_probe").exists(),
            "probe file must be removed"
        );
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    }

    #[test]
    fn test_prepare_private_dir_rejects_unusable_path() {
        // A path below a regular file can never become a directory.
        let file = env::temp_dir().join(format!("adminium_test_blocker_{}", std::process::id()));
        std::fs::write(&file, b"x").unwrap();
        assert!(!prepare_private_dir(&file.join("WebView2")));
        let _ = std::fs::remove_file(file);
    }

    fn account(domain: &str, name: &str) -> AccountName {
        AccountName {
            domain: domain.to_string(),
            name: name.to_string(),
        }
    }

    #[test]
    fn test_sandbox_stays_on_for_same_account() {
        // Ordinary UAC elevation keeps the account, so the sandbox can run.
        assert!(!sandbox_workaround_needed(
            Some(account("CONTOSO", "max.mustermann")),
            Some(account("contoso", "Max.Mustermann")),
        ));
    }

    #[test]
    fn test_sandbox_off_for_over_the_shoulder_elevation() {
        assert!(sandbox_workaround_needed(
            Some(account("CONTOSO", "admin.techniker")),
            Some(account("CONTOSO", "kunde")),
        ));
        // Same user name in a different domain is a different account.
        assert!(sandbox_workaround_needed(
            Some(account("PC-01", "Administrator")),
            Some(account("CONTOSO", "Administrator")),
        ));
    }

    #[test]
    fn test_sandbox_off_when_identity_unknown() {
        // Keeps the pre-existing behaviour whenever detection fails.
        assert!(sandbox_workaround_needed(
            None,
            Some(account("CONTOSO", "kunde"))
        ));
        assert!(sandbox_workaround_needed(
            Some(account("CONTOSO", "kunde")),
            None
        ));
        assert!(sandbox_workaround_needed(None, None));
    }

    #[test]
    fn test_webview_browser_arguments() {
        assert!(webview_browser_arguments(true).contains("--no-sandbox"));
        assert!(!webview_browser_arguments(false).contains("--no-sandbox"));
        assert!(webview_browser_arguments(false).contains("--disable-gpu-shader-disk-cache"));
    }

    #[test]
    fn test_deferred_removal_command_quotes_path() {
        let path = Path::new(r"C:\Users\Max Mustermann\AppData\Local\Temp\Adminium_42");
        let cmd = deferred_removal_command(path).expect("plain path is accepted");
        assert_eq!(
            cmd,
            r#"/d /c "ping -n 6 127.0.0.1 >nul & rmdir /s /q "C:\Users\Max Mustermann\AppData\Local\Temp\Adminium_42"""#
        );
    }

    #[test]
    fn test_deferred_removal_command_rejects_cmd_metacharacters() {
        assert!(deferred_removal_command(Path::new(r"C:\Temp\%USERNAME%\x")).is_none());
        assert!(deferred_removal_command(Path::new(r#"C:\Temp\a"b"#)).is_none());
        assert!(deferred_removal_command(Path::new("")).is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_create_protected_is_exclusive_and_writable() {
        // Created under %TEMP% so the test runs unelevated; the DACL is the
        // same one used for the elevated folder under %SystemRoot%\Temp.
        let dir = env::temp_dir().join(format!("adminium_test_protected_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let sid = session_identity::process_user_sid().expect("process SID");
        let sddl = protected_dir::protected_sddl(&sid, None).expect("valid SID");

        assert!(protected_dir::create_protected(&dir, &sddl));
        assert!(
            std::fs::write(dir.join("probe"), b"x").is_ok(),
            "the account must be able to write"
        );
        // WebView2 creates EBWebView below the folder itself; it must inherit the grant.
        assert!(prepare_private_dir(&dir.join("WebView2").join("EBWebView")));
        // A folder that already exists - e.g. planted by another user - is never adopted.
        assert!(!protected_dir::create_protected(&dir, &sddl));

        let acl = std::process::Command::new("icacls")
            .arg(&dir)
            .output()
            .unwrap();
        let acl = decode_oem_to_utf8(&acl.stdout);
        // Inheritance must be cut: icacls marks inherited entries "(I)", and
        // the "Users may create" entry of the parent would only arrive that way.
        assert!(
            !acl.contains("(I)"),
            "DACL must be protected, got:
{acl}"
        );
        // The account itself must be granted, not the owner: an elevated
        // process creates objects owned by BUILTIN\Administrators, and WebView2
        // does not use that group, so an owner grant locked it out (v0.8.10).
        let account = session_identity::process_account().expect("token account");
        let grant = format!("{}\\{}:(OI)(CI)(F)", account.domain, account.name);
        assert!(
            acl.to_lowercase().contains(&grant.to_lowercase()),
            "DACL must grant {grant}, got:
{acl}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_protected_sddl_only_accepts_a_sid() {
        assert_eq!(
            protected_dir::protected_sddl("S-1-5-21-1004336348-1177238915-682003330-1001", None).as_deref(),
            Some("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;S-1-5-21-1004336348-1177238915-682003330-1001)")
        );
        assert_eq!(protected_dir::protected_sddl("OW", None), None);
        assert_eq!(protected_dir::protected_sddl("", None), None);
        assert_eq!(
            protected_dir::protected_sddl("S-1-5-21-1)(A;OICI;FA;;;WD", None),
            None
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_protected_sddl_grants_the_shell_account_for_over_the_shoulder_elevation() {
        // Domain admin elevating in a standard user's session: WebView2 de-elevates
        // through explorer and runs as the standard user, who needs the folder too.
        let admin = "S-1-5-21-1004336348-1177238915-682003330-500";
        let user = "S-1-5-21-1004336348-1177238915-682003330-1105";
        assert_eq!(
            protected_dir::protected_sddl(admin, Some(user)).as_deref(),
            Some(
                "D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;S-1-5-21-1004336348-1177238915-682003330-500)(A;OICI;FA;;;S-1-5-21-1004336348-1177238915-682003330-1105)"
            )
        );
        // Ordinary UAC elevation of the same account adds nothing.
        assert_eq!(
            protected_dir::protected_sddl(admin, Some(admin)),
            protected_dir::protected_sddl(admin, None)
        );
        // Nothing but a SID may reach the descriptor.
        assert_eq!(protected_dir::protected_sddl(admin, Some("WD")), None);
        assert_eq!(
            protected_dir::protected_sddl(admin, Some("S-1-1)(A;;FA;;;WD")),
            None
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_shell_user_sid_is_the_interactive_account() {
        // Tests run unelevated in the developer's own session, so the shell
        // belongs to the same account as the test process.
        let shell = session_identity::shell_user_sid();
        println!("shell account SID: {shell:?}");
        if let Some(shell) = shell {
            let own = session_identity::process_user_sid().expect("process SID");
            assert!(
                shell.eq_ignore_ascii_case(&own),
                "shell {shell} vs process {own}"
            );
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_process_account_resolves_current_token() {
        let current = session_identity::process_account().expect("token account");
        assert!(!current.name.is_empty());
    }
}
