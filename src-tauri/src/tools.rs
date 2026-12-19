use std::process::Command;
use tauri::command;

#[command]
pub fn launch_admin_tool(tool_id: String) -> Result<(), String> {
    println!("launch_admin_tool: tool_id = {}", tool_id);

    #[cfg(target_os = "windows")]
    {
        let res = match tool_id.as_str() {
            "taskmgr" | "taskmgr.exe" => Command::new("taskmgr.exe").spawn().map(|_| ()),
            "cleanmgr" | "cleanmgr.exe" => Command::new("cleanmgr.exe").spawn().map(|_| ()),
            "calc" | "calc.exe" => Command::new("calc.exe").spawn().map(|_| ()),
            "notepad" | "notepad.exe" => Command::new("notepad.exe").spawn().map(|_| ()),
            "winver" | "winver.exe" => Command::new("winver.exe").spawn().map(|_| ()),
            "devices" => Command::new("explorer.exe")
                .arg("shell:::{26EE0668-A00A-44D7-9371-BEB064C98683}\\0\\::{A8A91A66-3A7D-4424-8D24-04E180695C7A}")
                .spawn()
                .map(|_| ()),
            "services.msc" | "services" => shell_execute_open("services.msc", None),
            "compmgmt.msc" => shell_execute_open("compmgmt.msc", None),
            "eventvwr" | "eventvwr.exe" | "eventvwr.msc" => shell_execute_open("eventvwr.exe", None),
            // Drawer shortcuts send these; without them three of the eight tiles failed.
            "devmgmt" | "devmgmt.msc" => shell_execute_open("devmgmt.msc", None),
            "powershell" | "powershell.exe" => shell_execute_open("powershell.exe", None),
            "ncpa.cpl" => shell_execute_open("ncpa.cpl", None),
            "regedit" | "regedit.exe" => shell_execute_open("regedit.exe", None),
            "msinfo32" | "msinfo32.exe" => shell_execute_open("msinfo32.exe", None),
            "dxdiag" | "dxdiag.exe" => shell_execute_open("dxdiag.exe", None),
            "perfmon" | "perfmon.exe" => shell_execute_open("perfmon.exe", None),
            "resmon" | "resmon.exe" => shell_execute_open("resmon.exe", None),
            "taskschd" | "taskschd.msc" => shell_execute_open("taskschd.msc", None),
            "control" | "control.exe" => shell_execute_open("control.exe", None),
            "control admintools" => shell_execute_open("control.exe", Some("admintools")),
            "appwiz.cpl" => shell_execute_open("appwiz.cpl", None),
            "sysdm.cpl" => shell_execute_open("sysdm.cpl", None),
            "diskmgmt.msc" => shell_execute_open("diskmgmt.msc", None),
            "explorer ms-settings:windowsupdate-action" => {
                shell_execute_open("ms-settings:windowsupdate-action", None)
            }
            "rstrui.exe" => shell_execute_open("rstrui.exe", None),
            "systempropertiesprotection.exe" => {
                shell_execute_open("systempropertiesprotection.exe", None)
            }
            "systemreset.exe" => shell_execute_open("systemreset.exe", None),
            "perfmon.exe /rel" => shell_execute_open("perfmon.exe", Some("/rel")),
            _ => return Err(format!("Unbekanntes Tool: {}", tool_id)),
        };

        res.map_err(|e| format!("Konnte Tool nicht starten: {}", e))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Wird nur auf Windows unterstützt.".to_string())
    }
}

#[cfg(target_os = "windows")]
fn shell_execute_open(target: &str, args: Option<&str>) -> std::io::Result<()> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::process::CommandExt;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            lpOperation: *const u16,
            lpFile: *const u16,
            lpParameters: *const u16,
            lpDirectory: *const u16,
            nShowCmd: i32,
        ) -> isize;
    }

    let op_wide: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
    let file_wide: Vec<u16> = OsStr::new(target).encode_wide().chain(Some(0)).collect();
    let params_wide: Option<Vec<u16>> =
        args.map(|a| OsStr::new(a).encode_wide().chain(Some(0)).collect());

    let res = unsafe {
        ShellExecuteW(
            0,
            op_wide.as_ptr(),
            file_wide.as_ptr(),
            params_wide
                .as_ref()
                .map(|p| p.as_ptr())
                .unwrap_or(std::ptr::null()),
            std::ptr::null(),
            1, // SW_SHOWNORMAL
        )
    };

    // HINSTANCE > 32 indicates success in Win32 ShellExecute
    if res > 32 {
        Ok(())
    } else {
        let mut cmd_args = vec!["/C", "start", target];
        if let Some(a) = args {
            cmd_args.push(a);
        }
        Command::new("cmd.exe")
            .args(&cmd_args)
            .creation_flags(0x08000000)
            .spawn()?;
        Ok(())
    }
}
