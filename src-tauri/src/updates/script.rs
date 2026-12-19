//! # script.rs - Windows Update Reset Script Builder

pub fn generate_wu_reset_script() -> &'static str {
    r#"@echo off
:: ============================================================================
:: Adminium - Windows Update Component Reset Script
:: Run with Administrative Privileges
:: ============================================================================
echo [*] Stopping Windows Update services...
net stop wuauserv
net stop cryptSvc
net stop bits
net stop msiserver

echo [*] Resetting Catroot2 and SoftwareDistribution folders...
ren C:\Windows\SoftwareDistribution SoftwareDistribution.old_%random%
ren C:\Windows\System32\catroot2 catroot2.old_%random%

echo [*] Resetting BITS and Windows Update security descriptors...
sc.exe sdset wuauserv D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;AU)(A;;CCLCSWRPWPDTLOCRRC;;;PU)
sc.exe sdset bits D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLOCRRC;;;AU)(A;;CCLCSWRPWPDTLOCRRC;;;PU)

echo [*] Re-registering DLL modules...
cd /d %windir%\system32
regsvr32.s /s atl.dll
regsvr32.s /s urlmon.dll
regsvr32.s /s mshtml.dll
regsvr32.s /s shdocvw.dll
regsvr32.s /s browseui.dll
regsvr32.s /s jscript.dll
regsvr32.s /s vbscript.dll
regsvr32.s /s scrrun.dll
regsvr32.s /s msxml.dll
regsvr32.s /s msxml3.dll
regsvr32.s /s msxml6.dll
regsvr32.s /s actxprxy.dll
regsvr32.s /s softpub.dll
regsvr32.s /s wintrust.dll
regsvr32.s /s dssenh.dll
regsvr32.s /s rsaenh.dll
regsvr32.s /s gpkcsp.dll
regsvr32.s /s sccbase.dll
regsvr32.s /s slbcsp.dll
regsvr32.s /s cryptdlg.dll
regsvr32.s /s oleaut32.dll
regsvr32.s /s ole32.dll
regsvr32.s /s shell32.dll
regsvr32.s /s initpki.dll
regsvr32.s /s wuapi.dll
regsvr32.s /s wuaueng.dll
regsvr32.s /s wuaueng1.dll
regsvr32.s /s wudriver.dll
regsvr32.s /s wups.dll
regsvr32.s /s wups2.dll
regsvr32.s /s wuweb.dll
regsvr32.s /s qmgr.dll
regsvr32.s /s qmgrprxy.dll
regsvr32.s /s wucltux.dll
regsvr32.s /s muweb.dll
regsvr32.s /s wuwebv.dll

echo [*] Resetting Winsock catalog...
netsh winsock reset
netsh winsock reset proxy

echo [*] Restarting Windows Update services...
net start wuauserv
net start cryptSvc
net start bits
net start msiserver

echo [+] Windows Update components successfully reset!
"#
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_wu_reset_script_contains_expected_commands() {
        let script = generate_wu_reset_script();
        assert!(script.contains("net stop wuauserv"));
        assert!(script.contains("netsh winsock reset"));
        assert!(script.contains("net start wuauserv"));
    }
}
