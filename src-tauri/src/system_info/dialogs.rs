//! # Native File & Folder Dialogs

use std::fs::File;
use std::io::Write;

/// Async helper to run interactive Windows Forms dialogs in STA mode.
async fn run_dialog_powershell(script: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        #[allow(unused_imports)]
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let full_script = format!("{}{}", crate::system_info::PS_PRELUDE, script);
        let output = tokio::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-STA",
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
        Ok(stdout)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = script;
        Err("Only supported on Windows".to_string())
    }
}

pub async fn save_file_dialog(default_name: Option<String>) -> Result<String, String> {
    let filename = default_name.unwrap_or_default();
    let script = format!(
        r#"
        Add-Type -AssemblyName System.Windows.Forms
        $dialog = New-Object System.Windows.Forms.SaveFileDialog
        $dialog.Filter = "CSV Dateien (*.csv)|*.csv|Alle Dateien (*.*)|*.*"
        $dialog.Title = "CSV speichern unter..."
        $dialog.FileName = "{}"
        $res = $dialog.ShowDialog()
        if ($res -eq [System.Windows.Forms.DialogResult]::OK) {{
            Write-Output $dialog.FileName
        }}
    "#,
        filename
    );
    run_dialog_powershell(&script).await
}

pub async fn select_folder_dialog(title: Option<String>) -> Result<String, String> {
    let title_str = title.unwrap_or_else(|| "Ordner auswählen".to_string());
    let script = format!(
        r#"
        Add-Type -AssemblyName System.Windows.Forms
        $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
        $dialog.Description = "{}"
        $dialog.ShowNewFolderButton = $true
        $res = $dialog.ShowDialog()
        if ($res -eq [System.Windows.Forms.DialogResult]::OK) {{
            Write-Output $dialog.SelectedPath
        }}
    "#,
        title_str
    );
    run_dialog_powershell(&script).await
}

pub async fn select_file_dialog(
    title: Option<String>,
    filter: Option<String>,
) -> Result<String, String> {
    let title_str = title.unwrap_or_else(|| "Datei auswählen".to_string());
    let filter_str = filter.unwrap_or_else(|| "Alle Dateien (*.*)|*.*".to_string());
    let script = format!(
        r#"
        Add-Type -AssemblyName System.Windows.Forms
        $dialog = New-Object System.Windows.Forms.OpenFileDialog
        $dialog.Title = "{}"
        $dialog.Filter = "{}"
        $res = $dialog.ShowDialog()
        if ($res -eq [System.Windows.Forms.DialogResult]::OK) {{
            Write-Output $dialog.FileName
        }}
    "#,
        title_str, filter_str
    );
    run_dialog_powershell(&script).await
}

pub fn save_text_file(filepath: String, content: String) -> Result<(), String> {
    let mut file =
        File::create(&filepath).map_err(|e| format!("Fehler beim Erstellen der Datei: {}", e))?;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("Fehler beim Schreiben der Datei: {}", e))?;
    Ok(())
}
