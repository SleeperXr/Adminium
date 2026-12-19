//! # PowerShell Async Runner Helper

pub fn format_typ_modell(manufacturer: Option<&str>, model: Option<&str>) -> String {
    match (manufacturer, model) {
        (Some(mfr), Some(mdl)) => format!("{} {}", mfr.trim(), mdl.trim()).trim().to_string(),
        (Some(mfr), None) => mfr.trim().to_string(),
        (None, Some(mdl)) => mdl.trim().to_string(),
        (None, None) => String::new(),
    }
}

pub fn sanitize_drive_letter(drive: &str) -> String {
    drive
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

/// Escapes `value` for use inside a PowerShell single-quoted string.
///
/// PowerShell's tokenizer treats the typographic quotes `‘ ’ ‚ ‛` exactly like
/// `'`, so doubling only the ASCII quote still lets a value such as an adapter
/// name close the literal early. Every quote character is doubled, matching
/// `CodeGeneration.EscapeSingleQuotedStringContent`.
pub fn ps_escape(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for c in value.chars() {
        if matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}') {
            escaped.push(c);
        }
        escaped.push(c);
    }
    escaped
}

/// Returns `value` as a complete PowerShell single-quoted string literal.
pub fn ps_quote(value: &str) -> String {
    format!("'{}'", ps_escape(value))
}

/// Prepended to every script the app runs: UTF-8 output, and a module path
/// limited to the system locations.
///
/// Windows PowerShell 5.1 always adds the user's Documents\WindowsPowerShell\
/// Modules folder, and the first auto-loaded cmdlet makes it analyse every
/// module found there. On a technician notebook whose Documents folder lives
/// in OneDrive with Microsoft.Graph and ExchangeOnlineManagement installed
/// (42 modules, mostly cloud-only placeholder files) that took 6-9 s in every
/// fresh process, against ~0.9 s without it; five processes at app start took
/// 14.3 s instead of 1.2 s. No script here needs a user-installed module, and
/// an inherited environment variable does not help because 5.1 re-adds the
/// path at startup, so it is reset inside the script.
pub const PS_PRELUDE: &str = "$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
$env:PSModulePath = \"$env:ProgramFiles\\WindowsPowerShell\\Modules;$env:SystemRoot\\system32\\WindowsPowerShell\\v1.0\\Modules\"; ";

/// Async helper to run PowerShell commands on Windows without blocking the main thread.
pub async fn run_powershell(script: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        #[allow(unused_imports)]
        use std::os::windows::process::CommandExt;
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
            if stdout.is_empty() {
                Err(stderr)
            } else {
                Err(stdout)
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = script;
        Err("Only supported on Windows".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn prelude_drops_the_user_module_path_and_keeps_system_cmdlets() {
        // The user's Documents path is what 5.1 re-adds on every start; system
        // cmdlets (here CIM, used by the adapter snapshot) must still resolve.
        let out = run_powershell(
            "$env:PSModulePath; (CimCmdlets\\Get-CimInstance Win32_OperatingSystem).Caption",
        )
        .await
        .unwrap();
        let path = out.lines().next().unwrap_or_default().to_lowercase();
        assert!(
            !path.contains("documents") && !path.contains("dokumente"),
            "{path}"
        );
        assert!(
            path.contains("system32\\windowspowershell\\v1.0\\modules"),
            "{path}"
        );
        assert!(out.lines().count() >= 2, "{out}");
    }

    #[test]
    fn ps_quote_wraps_plain_text() {
        assert_eq!(ps_quote("Ethernet 2"), "'Ethernet 2'");
    }

    #[test]
    fn ps_escape_doubles_the_ascii_quote() {
        assert_eq!(ps_escape("Markus' LAN"), "Markus'' LAN");
    }

    #[test]
    fn ps_escape_doubles_typographic_quotes() {
        for quote in ['\u{2018}', '\u{2019}', '\u{201A}', '\u{201B}'] {
            let input = format!("a{quote}; Stop-Computer; {quote}");
            let expected = format!("a{quote}{quote}; Stop-Computer; {quote}{quote}");
            assert_eq!(ps_escape(&input), expected);
        }
    }

    /// Feeds hostile values through the real PowerShell tokenizer: each quoted
    /// literal must evaluate back to exactly its input instead of running.
    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn ps_quote_round_trips_through_powershell() {
        let values = [
            "Markus' LAN",
            "x\u{2019}; Write-Output INJECTED; \u{2019}",
            "\u{2018}\u{201A}\u{201B}'",
            "$env:PATH `n $(Get-Date)",
        ];
        let script = values
            .iter()
            .map(|value| format!("[int[]][char[]]{} -join ','", ps_quote(value)))
            .collect::<Vec<_>>()
            .join("; ");

        let output = run_powershell(&script)
            .await
            .expect("powershell.exe should run");
        let lines: Vec<&str> = output.lines().collect();

        assert_eq!(lines.len(), values.len(), "unexpected output: {output}");
        for (value, line) in values.iter().zip(lines) {
            let expected: Vec<String> = value.encode_utf16().map(|u| u.to_string()).collect();
            assert_eq!(line.trim(), expected.join(","), "value {value:?}");
        }
    }
}
