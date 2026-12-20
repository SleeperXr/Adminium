# Changelog - Adminium

> **Wichtig:** Die Versionsnummer wird zentral in [`src-tauri/Cargo.toml`](src-tauri/Cargo.toml) gepflegt.
> `tauri.conf.json`, `package.json` und `releases/latest.json` werden automatisch beim Build synchronisiert.

## [v1.0.0] - 2026-12-19

### Neu

- **Erste öffentliche Version von Adminium**, ein portables Windows-Administrationswerkzeug für den Technikereinsatz (Tauri 2, Rust und TypeScript), unter der MIT-Lizenz.
- **Updates kommen von GitHub Releases.** Tool und Web-Setup laden `latest.json` und die EXE ohne Zugangsdaten aus dem neuesten Release und prüfen sie per SHA-256.
- **Netzwerkadapter im Netzwerk-Tab:** Adapter aktivieren, deaktivieren, umbenennen, MAC kopieren und die Energieverwaltung schalten.
- **Internet-Adapter zuerst:** Dashboard, System-Übersicht und Statusleiste zeigen IP, Gateway und DNS des Adapters mit der Standardroute (niedrigste Metrik). APIPA-Adressen (169.254.x.x) zählen nicht.
- **Supportende im Update-Risikobericht** kennt Windows 11 26H2 (Build 26300) und die Enterprise/Education-Laufzeiten; unbekannte neuere Builds erhalten keine falsche Warnung mehr.
- **Befehlsliste im UniFi-Tab:** über 40 UniFi-Befehle mit Erklärung, nach Kategorien gruppiert und durchsuchbar, passend zum Modell des gewählten Geräts (Access Points, Switches, Bridges, USG/UXG, UniFi-OS-Konsolen, Protect-Kameras). „Übernehmen“ trägt den Befehl ein, „Ausführen“ schickt ihn sofort; Neustart, Werksreset, Firmware-Update und PoE-Neustart fragen vorher nach.
