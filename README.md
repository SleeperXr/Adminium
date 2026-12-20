<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.png">
    <img src="docs/images/logo-light.png" alt="Adminium" width="480">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/SleeperXr/Adminium/actions"><img src="https://github.com/SleeperXr/Adminium/workflows/CI/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Lizenz-MIT-00b8e6" alt="MIT-Lizenz"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011%20%7C%20Server-0a2a52" alt="Windows 10, 11, Server">
  <a href="https://github.com/SleeperXr/Adminium/releases/latest"><img src="https://img.shields.io/github/v/release/SleeperXr/Adminium?label=Download" alt="Download"></a>
</p>

Das Werkzeug für den Technikereinsatz bei Kunden: eine einzelne, portable EXE, die auf einem Kundensystem gestartet, benutzt und danach wieder gelöscht wird. Sie bündelt Diagnose, Netzwerk, Wartung und Sicherheitsprüfung von Windows-Systemen in einer Oberfläche, ohne Installation und ohne Abhängigkeit von einer Internetverbindung.

Technisch ist es eine [Tauri 2](https://tauri.app)-Anwendung: ein Backend in **Rust** spricht mit Windows (Win32, WMI/CIM, PowerShell, mitgelieferte Werkzeuge), die Oberfläche ist in **TypeScript** geschrieben und läuft in der WebView2 von Windows.

**Aktuelle Version: v1.0.0** vom 19.12.2026. Alle Änderungen stehen im [CHANGELOG](CHANGELOG.md).

<p align="center">
  <img src="docs/images/screenshots/dashboard.png" alt="Dashboard mit Sicherheitsstatus, Auslastung, Netzwerk und Toolbox" width="900">
</p>

---

## Inhalt

- [Auf einen Blick](#auf-einen-blick)
- [Screenshots](#screenshots)
- [Für Techniker](#für-techniker)
- [Die Bereiche im Einzelnen](#die-bereiche-im-einzelnen)
- [IP-Profile Schritt für Schritt](#ip-profile-schritt-für-schritt)
- [Sicherheit und Datenschutz](#sicherheit-und-datenschutz)
- [Was das Tool auf dem System hinterlässt](#was-das-tool-auf-dem-system-hinterlässt)
- [Entwicklung](#entwicklung)
- [Lizenz](#lizenz)

---

## Auf einen Blick

| Bereich              | Wofür                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Dashboard**        | Sicherheitsstatus, Live-Auslastung, Netzwerk und Schnellstarts auf einer Seite                                |
| **System**           | Hardware- und Betriebssystem-Inventar, Laufwerksgesundheit, Live-Monitor, USB, Energieoptionen, Bericht      |
| **Netzwerk**         | Subnetz-Scanner, Ping/Traceroute/WinMTR, SMB-Freigabetest, Scan-to-Folder-Rechner, SPF/DMARC/DKIM, Adapter verwalten |
| **IP-Profile**       | Adapter zwischen DHCP und statischer Konfiguration umschalten, inkl. zusätzlicher IP-Adressen, mit Rückweg   |
| **UniFi**            | UniFi-Geräte finden, SSH-Konsole, Set-Inform auf einen Controller, auch für Switches ohne SSH (Flex Mini)     |
| **Speedtest**        | Internet-Messung (HTTP, Ookla) und LAN-Messung mit iPerf                                                       |
| **Software**         | Inventar aller installierten Programme                                                                        |
| **Updates**          | Fehlende Windows-Updates, Update-Verlauf, Supportende, HTML-Risikobericht                                      |
| **Speicher**         | Speicherplatz-Analyse per MFT-Scan                                                                             |
| **UEFI Zertifikate** | BitLocker-Wiederherstellungsschlüssel, Secure-Boot-Zertifikate (KEK/DB/DBX) prüfen und aktualisieren          |
| **Bereinigen**       | Temporäre Dateien, Icon-Cache, verwaiste Virenschutz-Einträge                                                  |
| **Wartung**          | Befehlskatalog mit 79 erklärten Windows-Reparatur- und Diagnosebefehlen                                       |
| **Toolbox**          | Windows-Verwaltungswerkzeuge per Klick                                                                         |
| **Links**            | Kuratierte Sammlung von Remote-Support-, System- und Benchmark-Werkzeugen                                     |
| **Einstellungen**    | Autostart, Skalierung, Aktualisierungsintervalle, Widget-Hub                                                   |

Dazu kommen der **Widget-Hub** (einblendbare Seitenleiste rechts) und das Symbol im **Infobereich** der Taskleiste.

---

## Screenshots

Alle Bilder zeigen Demo-Daten.

| | |
| :---: | :---: |
| ![System-Übersicht](docs/images/screenshots/system.png)<br>**System:** Hardware, Betriebssystem, Sicherheit | ![Live-Monitor](docs/images/screenshots/livemonitor.png)<br>**Live-Monitor:** CPU, RAM, GPU, Datenträger, Netzwerk |
| ![Netzwerkadapter](docs/images/screenshots/network-adapters.png)<br>**Netzwerk:** Adapter verwalten | ![IP-Profile](docs/images/screenshots/ipprofile.png)<br>**IP-Profile:** DHCP und statisch mit Rückweg |
| ![Wartung](docs/images/screenshots/maintenance.png)<br>**Wartung:** 79 erklärte Windows-Befehle | ![Software](docs/images/screenshots/software.png)<br>**Software:** installierte Programme |

---

## Für Techniker

### Voraussetzungen

- Windows 10/11 bzw. Windows Server, 64 Bit
- Microsoft Edge WebView2 Runtime (unter Windows 11 und aktuellen Windows-10-Versionen vorinstalliert)
- Administratorrechte für alles, was das System verändert: Netzwerkkonfiguration, Netzwerkadapter, Wartung, UEFI-Zertifikate. Anzeigen und Diagnose funktionieren auch ohne.

### Starten

- `Adminium.exe` direkt ausführen, keine Installation nötig. Die mitgelieferten Hilfswerkzeuge werden beim Start in einen temporären Ordner entpackt und nach dem Beenden wieder entfernt.
- Die Datei heißt immer `Adminium.exe`, die Version steht in den Dateieigenschaften und unten rechts im Tool. Kopien mit Versionsnummer im Namen (`Adminium_v1.0.0.exe` o. Ä.) benennen sich beim nächsten Update im Tool einmalig um; ein Autostart-Eintrag wird dabei mitgenommen, Desktop-Verknüpfungen auf den alten Namen nicht. Die vom Updater zurückgelassene `….exe.old` entfernt das Tool beim Start, sobald keine alte Instanz mehr aus ihr läuft.
- Ohne Adminrechte gestartet: **„Admin-Neustart“** unten in der linken Navigation. Bereiche, die Adminrechte brauchen, bieten zusätzlich einen eigenen Button „Als Administrator neu starten“.
- Die EXE ist derzeit **nicht signiert**. SmartScreen zeigt daher „Der Computer wurde durch Windows geschützt“ → **Weitere Informationen → Trotzdem ausführen**.
- **„In Tray minimieren“** legt das Tool in den Infobereich der Taskleiste; über das Symbol lässt es sich wieder öffnen oder beenden.

### Aktuelle Version holen

- **Im Tool:** Beim Start prüft das Tool still, ob unter [GitHub Releases](https://github.com/SleeperXr/Adminium/releases) eine neuere Version liegt. Ein angebotenes Update wird heruntergeladen, per SHA-256 geprüft und ersetzt die laufende EXE.
- **Web-Setup:** `Adminium_WebSetup.exe` lädt die aktuelle Version aus dem neuesten GitHub-Release und prüft den Download per SHA-256. Die aktuelle Version legt es als `Adminium.exe` neben sich ab.

---

## Die Bereiche im Einzelnen

### Dashboard

- **Sicherheitsstatus** mit Warnungen, etwa bei fehlender Laufwerksverschlüsselung, inaktivem TPM, abgeschaltetem Secure Boot oder anfälligem UEFI, dazu die Laufzeit seit dem letzten Neustart.
- **Live-Kacheln** für CPU, Arbeitsspeicher, Laufwerk C: und alle Laufwerke. Ein Klick führt in die jeweilige Detailansicht.
- **Netzwerk:** öffentliche IP sowie lokale IP, Gateway und DNS des Adapters, über den der PC ins Internet geht (Standardroute mit der niedrigsten Metrik; selbst vergebene 169.254er-Adressen zählen nie), mit Absprung in den Widget-Hub und den IP-Profile-Manager.
- **Sicherheit:** Virenschutz, Firewall, BitLocker, TPM-Chip und Secure Boot.
- **Toolbox:** Schnellstarts in Admin-Konsole, Wartung, Speicher-Analyse, UEFI-Zertifikate und iPerf-Speedtest.

### System

- **Übersicht:** Betriebssystem, Prozessor, Arbeitsspeicher, Grafikkarte (bei NVIDIA mit Auslastung und Temperatur), Netzwerk und Sicherheit.
- **Laufwerke:** Belegung und Gesundheit inklusive SMART-Details.
- **Live-Monitor:** CPU, Arbeitsspeicher, GPU sowie Netzwerk- und Datenträgerdurchsatz als laufende Graphen. Das Intervall ist wählbar (1, 2 oder 5 s), die Aufzeichnung lässt sich anhalten und als Snapshot oder CSV sichern.
- **USB & Peripherie:** angeschlossene Geräte analysieren.
- **Energieoptionen:** Energiesparplan wählen, Aktionen für Netzschalter und Deckel festlegen, Schnellstart ein- oder ausschalten.
- **Alle kopieren:** legt die Übersicht als Text in die Zwischenablage.

### Netzwerk

Fünf Unterbereiche:

- **Netzwerk-Scanner:** Scan einzelner Adressen, von Bereichen (`192.168.1.1-50`) oder ganzer Subnetze (`192.168.1.0/24`) mit offenen Ports, Hostnamen und Herstellererkennung über die MAC-Adresse. Per Rechtsklick lässt sich ein gefundenes Gerät im Browser öffnen, per RDP, SSH oder PowerShell-Remoting verbinden, seine Freigaben öffnen oder anpingen.
- **Diagnose & Tools:**
  - Ping mit allen Optionen sowie Traceroute
  - DNS-Lookup
  - Latenzgraph in Echtzeit
  - **WinMTR**: fortlaufende Messung jedes Hops auf dem Weg zum Ziel mit Paketverlust, bester, mittlerer und schlechtester Antwortzeit, exportierbar als Text oder CSV
- **SMB & Drucker:**
  - **SMB-Freigabetest** in einem Durchgang: Erreichbarkeit (Port 445/139), Anmeldung, Lese- und Schreibrecht. Er erkennt auch Samba-Server, die unbekannte Benutzer still auf das Gastkonto umleiten („map to guest = Bad User“). Fehler werden in konkrete Handlungsempfehlungen übersetzt.
  - Der **Scan-to-Folder-Rechner** erzeugt die passenden Einstellungen für Multifunktionsgeräte von Kyocera, Develop/Konica Minolta, Brother, OKI und weiteren Herstellern.
- **DNS Security:** Prüfung von SPF, DMARC und DKIM einer Domain mit Bewertung, dazu Generatoren für SPF- und DMARC-Einträge.
- **Netzwerkadapter:** alle Adapter mit MAC, IP, Status und Geschwindigkeit; aktivieren, deaktivieren, umbenennen, MAC-Adresse kopieren und die Energieverwaltung („Computer darf Gerät ausschalten“) schalten. Ändern braucht Adminrechte.

### IP-Profile

Eigener Bereich zum Umschalten eines Netzwerkadapters zwischen DHCP und statischer Konfiguration, inklusive zusätzlicher IP-Adressen (Aliase), Favoriten, Verlauf und Rückkehr zum Ursprungszustand. Die Bedienung ist unten [Schritt für Schritt](#ip-profile-schritt-für-schritt) beschrieben.

### UniFi

- **Geräte suchen:** fragt UDP-Port 10001 in allen lokalen Netzen ab (oder in einem eingetragenen Bereich wie `192.168.20.0/24`) und nimmt Geräte mit Ubiquiti-MAC aus der ARP-Tabelle dazu. Adoptierte Switches und Access Points antworten auf die Abfrage oft nicht und erscheinen dann als „Nur per MAC“ mit dem Namen aus dem DNS.
- **SSH:** Konsole im Tool mit Benutzer und Passwort aus dem Formular; das Passwort wird nicht gespeichert. Der Terminal-Knopf öffnet ein Windows-Terminal, dort fragt `ssh.exe` das Passwort ab.
- **Set-Inform:** schickt die Inform-URL des Controllers (z. B. `unifi.firma.local`, Port 8080) nach Rückfrage an das Gerät. Switches ohne SSH wie der USW Flex Mini bekommen die Anfrage über TLS auf Port 22, wie vom Controller selbst; dafür ist kein Passwort nötig. Danach das Gerät im Controller adoptieren.
- **Befehlsliste:** über 40 UniFi-Befehle mit Erklärung, nach Kategorien gruppiert und durchsuchbar. Angeboten werden nur Befehle, die das Modell des gewählten Geräts kennt (Access Points, Switches, Bridges, USG/UXG, UniFi-OS-Konsolen, Protect-Kameras); die Gerätefamilie lässt sich auch von Hand wählen. „Übernehmen“ trägt den Befehl in die Befehlszeile ein, „Ausführen“ schickt ihn sofort. Neustart, Werksreset, Firmware-Update, PoE- und Controller-Neustart fragen vorher nach, Platzhalter wie `<port>` müssen erst ersetzt werden.

### Speedtest

- **Internet & Qualität:** Download- und Upload-Messung per HTTP gegen BelWü (DE) oder Tele2 (NL) mit wählbarer Testgröße (10 MB bis 1 GB) oder über Ookla Speedtest. Dazu kommen Ping im Leerlauf und unter Last, Jitter und Paketverlust.
- **iPerf (LAN):** Messung gegen einen eigenen iPerf-Server mit iPerf 2 oder 3. Einstellbar sind TCP/UDP, Dauer, parallele Streams, Puffergröße, Bandbreite, Reverse- und bidirektionaler Modus sowie JSON-Ausgabe.

### Software

Inventar aller installierten Programme (maschinenweit 64 und 32 Bit sowie pro Benutzer) mit Name, Herausgeber, Version und Größe, durchsuchbar und sortierbar.

### Updates

- Abfrage über die Windows-Update-Schnittstelle: fehlende Updates, davon kritische und sicherheitsrelevante, sowie ausstehende Patches.
- Verlauf der in den letzten 90 Tagen installierten Updates.
- Einordnung der installierten Windows-Version gegenüber ihrem Supportende.
- **HTML-Risikobericht** auf dem Desktop für die Dokumentation beim Kunden.

### Speicher

Speicherplatz-Analyse eines Laufwerks. Mit Adminrechten liest das Tool die NTFS-Master-File-Table direkt, das ist um ein Vielfaches schneller als ein Verzeichnis-Scan. Ohne Adminrechte fällt es automatisch auf den Verzeichnis-Scan zurück. Die Ergebnisse zeigen einen navigierbaren Ordnerbaum, die größten Dateien und eine grafische Ansicht.

### UEFI Zertifikate

- **BitLocker-Wiederherstellungsschlüssel** anzeigen. Das Tool geht erst weiter, wenn bestätigt ist, dass der Schlüssel gesichert wurde.
- **Secure Boot:** Stand der Zertifikatsdatenbanken KEK, DB und DBX und der zugehörigen Registry-Werte.
- **Aktionen:**
  - Update auslösen
  - die Microsoft-Zertifikate von 2023 einspielen (die Zertifikate von 2011 laufen ab 2026 aus)
  - DBX erneut anwenden
  - EFI-Systempartition prüfen
- **Expertenmodus:** DBX-Sperrlisten mit der aktuellen Liste von Microsoft abgleichen und anwenden.

### Bereinigen

Scan der Bereinigungsziele (Windows- und Benutzer-Temp u. a.) mit ihrer Größe. Dazu kommen die Windows-Datenträgerbereinigung, das Leeren des Icon-Caches und das Entfernen verwaister Virenschutz-Einträge aus dem Windows-Sicherheitscenter.

### Wartung

Ein **Befehlskatalog mit 79 Windows-Befehlen** in 12 Kategorien:
- Systemdateien
- Boot & Wiederherstellung
- Windows Update
- Netzwerk
- Energie & Akku
- Stabilität & Hardware
- Datenträger
- Store-Apps
- Systemwerkzeuge
- Diagnose
- Schnellzugriff Wartung
- Erweiterte Wartung

Jeder Befehl ist erklärt: Risiko (niedrig, mittel, hoch), ob Adminrechte nötig sind, geschätzte Dauer, Zweck, typischer Einsatzfall, Grenzen und der sinnvolle nächste Schritt. Riskante Befehle sind nur im Expertenmodus verfügbar. Die Ausgabe läuft live mit und lässt sich kopieren oder speichern.

### Toolbox

Windows-Verwaltungswerkzeuge per Klick: Task-Manager, Dienste, Computerverwaltung, Ereignisanzeige, Geräte & Drucker, Netzwerkverbindungen und Datenträgerbereinigung. Ist das Tool mit Adminrechten gestartet, laufen sie ebenfalls mit Adminrechten.

### Links

Kuratierte Linksammlung: Remote-Support-Werkzeuge (RustDesk, TeamViewer QuickSupport), Downloads für System- und Netzwerkwerkzeuge, Stress- und Benchmark-Tools. Jeder Link lässt sich öffnen oder kopieren.

### Einstellungen

- Mit Windows starten (Autostart, minimiert)
- Scrollgeschwindigkeit und Oberflächen-Skalierung (80–200 %)
- Aktualisierungsintervall der Live-Daten und der Netzwerkdiagnose
- Widget-Hub ein- und ausschalten, Schnellzugriffe anpassen
- Changelog der Versionen

### Widget-Hub

Die einblendbare Seitenleiste rechts bietet:
- Schnellumschaltung des Netzwerkadapters mit Favoriten und Live-Status (dieselbe Logik wie im Bereich IP-Profile)
- eine Stoppuhr
- frei konfigurierbare Schnellzugriffe, ab Werk Task-Manager, Dienste, Geräte-Manager, Ereignisanzeige, Netzwerkverbindungen, PowerShell (Admin), Registrierungs-Editor und Datenträgerbereinigung

---

## IP-Profile Schritt für Schritt

1. **Netzwerkadapter** wählen. Die Live-Ansicht zeigt IP, Maske, Gateway, DNS, MAC, Geschwindigkeit und alle weiteren IP-Adressen.
2. **Automatisch (DHCP)** oder **Statisch konfigurieren** wählen und die Felder ausfüllen. Die Maske kann als `255.255.255.0` oder als Präfix `24` eingegeben werden.
3. Zusätzliche Adressen im selben Adapter: **„+ IP-Adresse hinzufügen“** unter _Sekundäre IPs (Aliase)_.
4. **Profil anwenden**. Die Live-Ansicht aktualisiert sich danach selbst.
5. **Ursprungszustand wiederherstellen** stellt die Konfiguration wieder her, die der Adapter vor der ersten Änderung in dieser Sitzung hatte.

Favoriten (`192.168.100.0/24` usw.) füllen das Formular per **Übernehmen** vor; der Verlauf merkt sich die zuletzt angewandten Profile. Adapter und Status sind auch ohne Adminrechte sichtbar; nur Anwenden und Wiederherstellen sind dann gesperrt. Fehlen beim Anwenden die Rechte, weist die Meldung direkt auf den Admin-Neustart hin.

> Eine per IP-Profil geänderte Netzwerkkonfiguration bleibt bestehen, bis sie wiederhergestellt oder manuell zurückgesetzt wird.

---

## Sicherheit und Datenschutz

Das Tool läuft beim Kunden oft mit Administratorrechten. Daraus folgen einige feste Regeln im Code:

- **Keine Fremdinhalte in der Oberfläche.** Die Content Security Policy erlaubt keine einzige externe Quelle, weder Inline-Skripte noch `eval`. Schriften, Icons und Bibliotheken sind im Programm enthalten.
- **Eingaben erreichen PowerShell nur geprüft.** Adressen und Masken werden als Typen geparst, bevor ein Skript entsteht; Texte wie Adapternamen werden vollständig maskiert, auch gegen typografische Anführungszeichen.
- **Freigabe-Kennwörter nicht in der Kommandozeile.** Der SMB-Freigabetest meldet sich über die Windows-API (`WNetAddConnection2W`) an statt über `net use`. Kommandozeilen landen beim Kunden oft in der Prozessüberwachung (Ereignis 4688) oder im EDR-Protokoll.
- **Daten aus dem Kundennetz** (Hostnamen, Herstellernamen, Freigabenamen) werden vor der Anzeige maskiert.
- **Getrennter Oberflächen-Datenordner** pro Prozess, beim Admin-Start mit Zugriff nur für SYSTEM, Administratoren und das Konto, unter dem das Tool läuft (ADR 0014).
- **Updates** werden vor dem Austausch der EXE per SHA-256 geprüft.

**Verbindungen nach außen** gibt es nur für diese Funktionen:

| Funktion                     | Ziel                                          |
| ---------------------------- | --------------------------------------------- |
| Update-Prüfung und Download  | GitHub Releases                                |
| Öffentliche IP               | ipify, ifconfig.me, checkip.amazonaws.com      |
| Hersteller zur MAC-Adresse   | macvendors.com (nur bei „Vendor-Check“)        |
| DNS Security                 | DNS-over-HTTPS bei Google und Cloudflare       |
| Speedtest                    | BelWü, Tele2, Cloudflare bzw. Ookla            |
| DBX-Abgleich (Expertenmodus) | aktuelle DBX-Liste von Microsoft auf GitHub    |

Der erzeugte Update-Risikobericht lädt beim Öffnen im Browser Schriften von Google Fonts.

---

## Was das Tool auf dem System hinterlässt

Nach dem Löschen der EXE bleiben folgende Spuren. Bei Bedarf von Hand entfernen:

| Ort                                                                                                                       | Inhalt                                                          | Wann                                      |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------- |
| `config\` neben der EXE, sonst `%APPDATA%\Adminium\`                                                             | Einstellungen, IP-Favoriten und -Verlauf                        | immer                                     |
| `%TEMP%\Adminium_<PID>\` (normaler Start) bzw. `C:\Windows\Temp\Adminium_<PID>_<Zufall>\` (Admin-Start) | entpackte Hilfswerkzeuge, Datenordner der Oberfläche (WebView2) | wird ca. 5 s nach dem Beenden gelöscht    |
| `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, Wert `Adminium`                                            | Autostart                                                       | nur wenn in den Einstellungen aktiviert   |
| Desktop: `Security_Report_<Host>_<Datum>.html`                                                                            | Windows-Update-Risikobericht                                    | nur wenn der Bericht erzeugt wurde        |

> Eine per IP-Profil geänderte Netzwerkkonfiguration bleibt bestehen, bis sie wiederhergestellt oder manuell zurückgesetzt wird.

---

## Entwicklung

### Architektur

```
┌──────────────────────── WebView2 (Oberfläche) ────────────────────────┐
│  index.html (App-Hülle)  +  src/views/*.html (eine Datei je Bereich)  │
│  src/modules/*  – Logik je Bereich, spricht nur über invoke()         │
└──────────────────────────────┬────────────────────────────────────────┘
                               │ Tauri IPC (JSON)
┌──────────────────────────────┴────────────────────────────────────────┐
│  src-tauri/src  – Rust-Backend, ein Modul je Bereich                  │
│  Win32 / WMI-CIM / PowerShell / mitgelieferte Werkzeuge (tools/)      │
└───────────────────────────────────────────────────────────────────────┘
```

| Pfad                           | Inhalt                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `index.html`                   | App-Hülle: Navigation, Kopfzeile, Statusleiste, Widget-Hub, je Bereich ein leerer Container                 |
| `src/views/`                   | Markup der 15 Bereiche; `src/views/index.ts` hängt es als erster Import von `main.ts` ein                  |
| `src/modules/`                 | Logik je Bereich (`networkView.ts`, `network/`, `toolsDrawer/` …)                                          |
| `src/utils/`                   | gemeinsame Helfer: `escapeHtml`, `errorMessage`, Formatierung, Statusleiste                                  |
| `src/bindings/`                | aus Rust generierte TypeScript-Typen (ts-rs, nicht von Hand ändern)                                          |
| `src-tauri/src/`               | Backend-Module: `network/`, `system_info/`, `updates/`, `secureboot/`, `speedtest/`, `disk_analyzer/` …  |
| `src-tauri/src/bin/web_setup/` | eigenständiges Web-Setup                                                                                     |
| `src-tauri/tools/`             | mitgelieferte Werkzeuge: iPerf 2/3, Ookla Speedtest CLI, Everything, 7-Zip                                   |

### Konventionen

- **PowerShell:** Werte gelangen nur als geparste Typen oder über `ps_quote`/`ps_escape` (`system_info/powershell.rs`) in Skripte, nie per `format!` in rohe `'...'`-Literale.
- **Fehler:** Neue oder geänderte Commands geben `Result<T, AppError>` zurück (`{ kind, message }`, ADR 0015); das Frontend liest Ablehnungen über `errorMessage()`.
- **Typen:** IPC-Typen leiten `ts-rs` ab; `cargo test` erzeugt `src/bindings/` (ADR 0016).
- **HTML:** Werte aus dem System oder Netzwerk laufen durch `escapeHtml`, bevor sie in `innerHTML` landen. Neue `style="…"`-Attribute sind tabu: Ein Test verhindert, dass ihre Zahl wächst, bis `style-src 'unsafe-inline'` aus der CSP entfallen kann.
- **Zeilenenden:** LF für alle Textdateien, erzwungen über `.gitattributes`. Die CI läuft auf `windows-latest` und würde CRLF-Dateien in der Prettier-Prüfung bemängeln.
- **Commits:** Conventional Commits auf Englisch (`feat(network): …`, `fix(ci): …`); Änderungen für Anwender zusätzlich im CHANGELOG auf Deutsch.

### Einrichtung und Befehle

```bash
npm install
```

| Befehl                                      | Zweck                                       |
| ------------------------------------------- | ------------------------------------------- |
| `npm run tauri dev`                         | App im Entwicklungsmodus starten            |
| `npm run tauri build`                       | Release-EXE bauen                           |
| `npm test`                                  | Frontend-Tests (Vitest)                     |
| `npm run lint` / `npm run typecheck`        | ESLint / TypeScript-Prüfung                 |
| `npm run format` / `npm run format:check`   | Prettier anwenden / prüfen                  |
| `cargo test --lib` (in `src-tauri`)         | Backend-Tests, erzeugt auch `src/bindings/` |
| `cargo clippy --all-targets -- -D warnings` | Rust-Linter wie in der CI                   |

Vor jedem Commit prüft der Hook in `.githooks/pre-commit` die Rust-Formatierung sowie Prettier, ESLint und Typen für das gesamte Frontend (`npm install` aktiviert ihn über `core.hooksPath`). Die CI (`.github/workflows/ci.yml`) führt zusätzlich alle Vitest-Tests, Clippy und `cargo test --lib` aus und schlägt fehl, wenn die generierten Typen in `src/bindings/` nicht aktuell sind.

### Release

Die Version wird **nur** in `src-tauri/Cargo.toml` gepflegt. `build.rs` überträgt sie nach `tauri.conf.json` und in `releases/latest.json`, `scripts/sync-version.cjs` (läuft vor `npm run build`) nach `package.json`. Release-EXEs werden **nicht** in Git versioniert (`releases/*.exe` in `.gitignore`), sondern als Assets eines GitHub-Releases verteilt.

1. **Version anheben:** in `src-tauri/Cargo.toml`, dazu `npm version X.Y.Z --no-git-tag-version` für `package.json` und `package-lock.json`.
2. **CHANGELOG:** Abschnitt `## [vX.Y.Z] - JJJJ-MM-TT` anlegen und die Versionszeile oben in diesem README anpassen. Der CHANGELOG ist per `include_str!` in die EXE eingebaut (Einstellungen → Changelog) und muss daher **vor** dem Build fertig sein.
3. **Manifest vorbereiten:** in `releases/latest.json` `filename` auf `Adminium_vX.Y.Z.exe` und `changelog` auf den Kurztext für den Update-Dialog setzen. `build.rs` übernimmt beide Felder unverändert und maskiert Sonderzeichen beim Schreiben (serde_json).
4. **Bauen:** `npm run tauri build`. Ergebnis in `src-tauri/target/release/`: `adminium.exe` und `Adminium_WebSetup.exe`.
5. **Nach `releases/` kopieren:** die App als `Adminium_vX.Y.Z.exe` (für den Updater) und als `Adminium.exe` (fester Name für den direkten Download), das Web-Setup als `Adminium_WebSetup.exe`.
6. **SHA-256 eintragen:** `build.rs` läuft vor dem Kompilieren und kennt die neue EXE noch nicht. Den Hash daher nach dem Kopieren in `latest.json` setzen:
   ```powershell
   (Get-FileHash releases\Adminium_vX.Y.Z.exe -Algorithm SHA256).Hash
   ```
   Wird die EXE signiert, ändert sich der Hash. Er wird dann erst nach dem Signieren berechnet. Dabei auch `release_date` prüfen: `build.rs` setzt das UTC-Datum, bei Builds zwischen 0 und 2 Uhr steht dort noch der Vortag.
7. **Release-EXE von Hand testen**, jeden Startweg einmal: normal, „Als Administrator ausführen“, „Admin-Neustart“ und Admin-Neustart mit Domain-Admin-Zugangsdaten in der Sitzung eines Standardbenutzers. Jedes Mal muss die Oberfläche laden. Diese Wege erreicht kein automatischer Test; ein Fehler dort zeigte früher mit Adminrechten nur ein leeres Fenster.
8. **GitHub-Release anlegen:** Tag `vX.Y.Z`, als Assets `Adminium_vX.Y.Z.exe`, `Adminium.exe`, `Adminium_WebSetup.exe` und `latest.json` hochladen. Tool und Web-Setup lesen `latest.json` aus dem neuesten Release (`releases/latest/download/`) und laden die Datei, die dort in `filename` steht; sie muss daher im selben Release liegen.
9. **Committen:** Version, `Cargo.lock`, `package-lock.json`, CHANGELOG, README und `latest.json`.

### Dokumentation

| Datei                                            | Inhalt                                    |
| ------------------------------------------------ | ----------------------------------------- |
| [CHANGELOG.md](CHANGELOG.md)                     | Änderungen je Version                     |
| [docs/decisions/](docs/decisions/)               | Architekturentscheidungen (ADR 0001–0017) |

---

## Lizenz

[MIT](LICENSE), © 2026 SleeperXr.
