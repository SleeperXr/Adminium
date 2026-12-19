# Technische Referenz: Sicherheitsdiagnostik unter Windows

Dieses Dokument beschreibt die systemnahen Windows- und PowerShell-Befehle, die zur Diagnose von Secure Boot (inklusive UEFI-Zertifikatsschlüsseln), TPM, BitLocker und anderen sicherheitsrelevanten Systemfunktionen eingesetzt werden.

---

## 1. Diagnose von UEFI Secure Boot Zertifikaten & Schlüsseln

Um die Vertrauenskette von Secure Boot tiefgehend zu analysieren, fragt das Tool die vier primären UEFI-Datenbankvariablen direkt ab:

- **PK (Platform Key)**: Signaturschlüssel des Hardware-Herstellers.
- **KEK (Key Exchange Key)**: Schlüssel zur Autorisierung von Updates der Signaturdatenbanken.
- **db (Authorized Signature Database)**: Liste der erlaubten Betriebssystem-Loader und Treiber.
- **dbx (Forbidden Signature Database)**: Rückrufliste für gesperrte Loader (Blacklist).

### PowerShell & Win32 API-Implementierung:

#### 1. Abfrage des Secure-Boot-Status

Der allgemeine Aktivierungsstatus wird standardmäßig über folgendes Cmdlet ermittelt:

```powershell
Confirm-SecureBootUEFI
```

#### 2. Direktes Auslesen der UEFI-Variablen aus dem NVRAM

Da standardmäßige PowerShell-Cmdlets keinen rohen Zugriff auf UEFI-Zertifikatsdaten erlauben, nutzt das Tool eine direkte Windows-API-Einbindung (`kernel32.dll` & `ntdll.dll`) über eine Inline-C#-Klasse in PowerShell.

Hierfür wird das Systemrecht `SeSystemEnvironmentPrivilege` (Privileg-ID 22) für den aktuellen Thread aktiviert und die Variable ausgelesen:

```powershell
# 1. API-Funktionen via C# in PowerShell registrieren
$Definition = @"
using System;
using System.Runtime.InteropServices;

public class UEFIVariables {
    [DllImport("ntdll.dll")]
    public static extern int RtlAdjustPrivilege(int privilege, bool enable, bool client, out bool wasEnabled);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern uint GetFirmwareEnvironmentVariable(string lpName, string lpGuid, byte[] pBuffer, uint nSize);
}
"@
Add-Type -TypeDefinition $Definition -ErrorAction SilentlyContinue

# 2. Privilegien anpassen (SeSystemEnvironmentPrivilege = 22)
$wasEnabled = $false
[UEFIVariables]::RtlAdjustPrivilege(22, $true, $false, [ref]$wasEnabled)

# 3. UEFI-Bytes auslesen (Beispiel für die db-Datenbank)
$buf = New-Object byte[] 262144
$guid = "{D719B2CB-3D3A-4596-A3BC-DAD00E67656F}" # Image Security Database GUID
$size = [UEFIVariables]::GetFirmwareEnvironmentVariable("db", $guid, $buf, $buf.Length)
```

#### 3. Parsen der UEFI-Zertifikatsdatenbanken (PK, KEK, db)

Die zurückgegebenen Bytes stellen eine Verkettung von `EFI_SIGNATURE_LIST`-Strukturen dar. Der Parser iteriert über diesen Byte-Stream:

- **GUID-Prüfung**: Sucht nach der Signatur-Typ-GUID `a5c059a1-94e4-4aa7-87b5-ab155c2bf072` (entspricht `EFI_CERT_X509_GUID`).
- **X509-Konvertierung**: Extrahiert das rohe X.509-Zertifikat und parst es mithilfe der .NET-Klasse:
  ```powershell
  [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($certBytes)
  ```
- **Zertifikats-Metadaten**: Liest `Subject` (Aussteller/Name), `Thumbprint` (Fingerabdruck) und `NotAfter` (Ablaufdatum) aus.

#### 4. Auslesen der dbx-Einträge (Rückrufliste)

Um die Anzahl der gesperrten Signaturen in der `dbx` zu zählen, wird die Bytegröße der Zertifikatseinträge (`SigSize`) ausgewertet, um die Anzahl der Hashes ohne volles Parsen der Zertifikate mathematisch zu berechnen:
$$\text{Einträge} = \frac{\text{ListSize} - 28 - \text{HeaderSize}}{\text{SigSize}}$$

---

## 2. Systeminformationen (TPM, BitLocker, Secure Boot, Windows Update)

### A. TPM (Trusted Platform Module)

Um das Vorhandensein, die Betriebsbereitschaft und die Version des TPM-Chips zu ermitteln, wird eine dreistufige Erkennungskaskade genutzt:

1.  **PowerShell WMI/CIM-Abfrage (Standard)**:
    ```powershell
    Get-Tpm
    ```
2.  **Registry-Prüfung (Fallback bei fehlenden Rechten)**:
    Das Vorhandensein des Gerätes wird in der Registrierungsdatenbank überprüft:
    - Pfad: `HKLM:\HARDWARE\DEVICEMAP\TPM`
    - Version: `HKLM:\SYSTEM\CurrentControlSet\Services\TPM\WMI` (Wert: `SpecVersion`)
    - Alternativ: `HKLM:\SOFTWARE\Microsoft\Tpm`
3.  **TPM Tool CLI (Detaillierte Hardware-Info)**:
    ```cmd
    tpmtool.exe getdeviceinformation
    ```
    _Regex-Matching auf die Ausgabe zum Extrahieren von Version (z. B. 2.0) und Status._

---

### B. BitLocker Verschlüsselungsstatus

Die Diagnose des BitLocker-Status für das Systemlaufwerk (C:) wird über zwei Wege durchgeführt:

1.  **BitLocker PowerShell-Modul**:

    ```powershell
    Get-BitLockerVolume -MountPoint "C:"
    ```

    _Prüfung von `ProtectionStatus` (1 = Geschützt) und `VolumeStatus` (FullyEncrypted = Vollständig verschlüsselt)._

2.  **WMI-Fallback (falls Cmdlets blockiert sind)**:
    ```powershell
    Get-CimInstance -Namespace "root\CIMV2\Security\MicrosoftVolumeEncryption" -ClassName Win32_EncryptableVolume | Where-Object { $_.DriveLetter -eq "C:" }
    ```

---

### C. Secure Boot Status (Schnellprüfung via Registry)

```powershell
(Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State").UEFISecureBootEnabled
# 1 = Aktiv, 0 = Inaktiv
```
