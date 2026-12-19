//! # Live Log for IP Profile Changes
//!
//! Applying a profile used to be one opaque call: two PowerShell processes
//! (state backup, then the change) plus a third for the live status refresh,
//! with nothing on screen for 10-15 s and no way to tell a slow module import
//! from a DHCP server that does not answer. The change now runs as a single
//! process whose script reports each step on stdout; every step is forwarded
//! to the UI as an [`PROFILE_LOG_EVENT`] the moment PowerShell prints it.
//!
//! Line protocol, one line per entry:
//! - `##LOG|<level>|<message>`: a step, see [`LogLevel`]
//! - `##PRE##<json>` / `##POST##<json>`: the adapter snapshot before and after
//!   the change, see [`super::snapshot`]
//!
//! Anything else on stdout is forwarded as plain info, stderr as errors.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const PROFILE_LOG_EVENT: &str = "ip-profile-log";

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Info,
    Ok,
    Warn,
    Error,
}

impl LogLevel {
    fn parse(raw: &str) -> Self {
        match raw.trim() {
            "ok" => Self::Ok,
            "warn" => Self::Warn,
            "error" => Self::Error,
            _ => Self::Info,
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ProfileLogLine {
    pub interface: String,
    pub level: LogLevel,
    pub message: String,
}

/// Emits log lines for one interface; without an app handle it is silent.
#[derive(Clone)]
pub struct ProfileLog {
    app: Option<AppHandle>,
    interface: String,
}

impl ProfileLog {
    pub fn new(app: Option<AppHandle>, interface: &str) -> Self {
        Self {
            app,
            interface: interface.to_string(),
        }
    }

    pub fn emit(&self, level: LogLevel, message: impl Into<String>) {
        if let Some(app) = &self.app {
            let _ = app.emit(
                PROFILE_LOG_EVENT,
                ProfileLogLine {
                    interface: self.interface.clone(),
                    level,
                    message: message.into(),
                },
            );
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum ScriptLine {
    Log(LogLevel, String),
    Pre(String),
    Post(String),
    Output(String),
}

/// Classifies one stdout line; blank lines yield `None`.
pub fn parse_script_line(line: &str) -> Option<ScriptLine> {
    let line = line.trim_end_matches(['\r', '\n']);
    if line.trim().is_empty() {
        return None;
    }
    if let Some(rest) = line.strip_prefix("##LOG|") {
        let (level, message) = rest.split_once('|').unwrap_or(("info", rest));
        return Some(ScriptLine::Log(LogLevel::parse(level), message.to_string()));
    }
    if let Some(json) = line.strip_prefix("##PRE##") {
        return Some(ScriptLine::Pre(json.to_string()));
    }
    if let Some(json) = line.strip_prefix("##POST##") {
        return Some(ScriptLine::Post(json.to_string()));
    }
    Some(ScriptLine::Output(line.trim_end().to_string()))
}

/// PowerShell side of the protocol. `Emit-State` needs `Get-AdminToolSnapshot`.
///
/// Written through `[Console]::Out` and flushed per line: pipeline output is
/// formatted and buffered, so the log would arrive in one burst at the end.
pub const LOG_HELPERS: &str = r###"
function Log([string]$Level, [string]$Message) { [Console]::Out.WriteLine("##LOG|$Level|$Message"); [Console]::Out.Flush() }
function Emit-State([string]$Tag) { [Console]::Out.WriteLine("##$Tag##" + (Get-AdminToolSnapshot)); [Console]::Out.Flush() }
"###;

/// What a logged script reported, kept even when it failed: a change that
/// stopped half way still needs its backup and the state it left behind.
#[derive(Debug)]
pub struct ScriptRun {
    pub pre: Option<String>,
    pub post: Option<String>,
    pub result: Result<(), String>,
}

impl ScriptRun {
    fn failed(message: String) -> Self {
        Self {
            pre: None,
            post: None,
            result: Err(message),
        }
    }
}

#[cfg(target_os = "windows")]
pub async fn run_logged_script(script: &str, log: &ProfileLog) -> ScriptRun {
    use tokio::io::{AsyncBufReadExt, BufReader};

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let full_script = format!("{}{}", crate::system_info::PS_PRELUDE, script);

    let mut run = ScriptRun {
        pre: None,
        post: None,
        result: Ok(()),
    };

    let child = tokio::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &full_script,
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true)
        .spawn();
    let mut child = match child {
        Ok(child) => child,
        Err(e) => {
            return ScriptRun::failed(format!("PowerShell konnte nicht gestartet werden: {}", e))
        }
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let mut stderr_text = String::new();

    let read_stdout = async {
        let Some(stdout) = stdout else { return };
        let mut lines = BufReader::new(stdout).split(b'\n');
        while let Ok(Some(raw)) = lines.next_segment().await {
            match parse_script_line(&String::from_utf8_lossy(&raw)) {
                Some(ScriptLine::Log(level, message)) => log.emit(level, message),
                Some(ScriptLine::Pre(json)) => run.pre = Some(json),
                Some(ScriptLine::Post(json)) => run.post = Some(json),
                Some(ScriptLine::Output(text)) => log.emit(LogLevel::Info, text),
                None => {}
            }
        }
    };
    let read_stderr = async {
        let Some(stderr) = stderr else { return };
        let mut lines = BufReader::new(stderr).split(b'\n');
        while let Ok(Some(raw)) = lines.next_segment().await {
            let text = String::from_utf8_lossy(&raw).trim_end().to_string();
            if text.trim().is_empty() {
                continue;
            }
            log.emit(LogLevel::Error, text.clone());
            stderr_text.push_str(&text);
            stderr_text.push('\n');
        }
    };
    tokio::join!(read_stdout, read_stderr);

    run.result = match child.wait().await {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(if stderr_text.trim().is_empty() {
            format!("PowerShell wurde mit Code {:?} beendet.", status.code())
        } else {
            stderr_text.trim().to_string()
        }),
        Err(e) => Err(e.to_string()),
    };
    run
}

#[cfg(not(target_os = "windows"))]
pub async fn run_logged_script(script: &str, log: &ProfileLog) -> ScriptRun {
    let _ = (script, log);
    ScriptRun::failed("Only supported on Windows".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_lines_carry_level_and_message() {
        assert_eq!(
            parse_script_line("##LOG|ok|DHCP-Lease erhalten: 10.0.0.5/24\r\n"),
            Some(ScriptLine::Log(
                LogLevel::Ok,
                "DHCP-Lease erhalten: 10.0.0.5/24".to_string()
            ))
        );
        // A message may itself contain the separator.
        assert_eq!(
            parse_script_line("##LOG|warn|a|b"),
            Some(ScriptLine::Log(LogLevel::Warn, "a|b".to_string()))
        );
        assert_eq!(
            parse_script_line("##LOG|unbekannt|x"),
            Some(ScriptLine::Log(LogLevel::Info, "x".to_string()))
        );
    }

    #[test]
    fn state_markers_and_plain_output_are_told_apart() {
        assert_eq!(
            parse_script_line(r#"##PRE##{"adapters":[]}"#),
            Some(ScriptLine::Pre(r#"{"adapters":[]}"#.to_string()))
        );
        assert_eq!(
            parse_script_line("##POST##{}"),
            Some(ScriptLine::Post("{}".to_string()))
        );
        assert_eq!(
            parse_script_line("irgendwas  "),
            Some(ScriptLine::Output("irgendwas".to_string()))
        );
        assert_eq!(parse_script_line("   \r"), None);
    }

    #[test]
    fn levels_serialize_lowercase_for_the_frontend() {
        assert_eq!(serde_json::to_string(&LogLevel::Warn).unwrap(), "\"warn\"");
    }
}
