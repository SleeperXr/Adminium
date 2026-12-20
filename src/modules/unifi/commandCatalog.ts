/**
 * @file commandCatalog.ts - UniFi SSH commands with explanations, by device family
 *
 * Every command in this list runs over the console's one-shot SSH call
 * (`unifi_ssh_exec`), which loads the device's shell profile first, so the
 * shortcuts known from an interactive session (`info`, `set-inform`) work.
 * Interactive tools (`mca-cli`, `telnet localhost`, `vi`) and commands that
 * never end on their own (`logread -f`, `tcpdump` without a count) are left
 * out on purpose: the console waits for the command to finish.
 *
 * The family decides which commands a device is offered. It comes from the
 * model the discovery reports, either the internal code (`U7PG2`, `UAL6`,
 * `US24P250`, `UDRULT`) or the marketing name `info` prints (`U6-Lite`,
 * `USW-24`). Devices without a model (silent, found through ARP only) start
 * as "unknown" with the basic commands; running `info` fills the model in.
 */

export type UnifiFamily =
  | "ap"
  | "legacy-ap"
  | "switch"
  | "bridge"
  | "usg"
  | "gateway"
  | "console"
  | "camera"
  | "no-ssh"
  | "unknown";

export interface FamilyInfo {
  id: UnifiFamily;
  label: string;
  /** What the technician should know about this kind of device. */
  hint: string;
}

export type CommandCategory =
  | "Info & Status"
  | "Adoption & Controller"
  | "Netzwerk"
  | "WLAN"
  | "Switch-Ports & PoE"
  | "Gateway"
  | "UniFi OS"
  | "Logs & Diagnose"
  | "Wartung";

export interface UnifiCommand {
  id: string;
  /**
   * The command line. `{controller}` becomes the host from the controller
   * field, `{inform}` the inform URL the backend builds from it. Text in
   * angle brackets (`<port>`) has to be replaced by the technician.
   */
  command: string;
  title: string;
  explanation: string;
  category: CommandCategory;
  families: readonly UnifiFamily[];
  /** Set for commands that interrupt or change the device; asked before running. */
  danger?: string;
  /** Runs through the Set-Inform flow (with the TLS route for SSH-less switches). */
  special?: "set-inform";
}

export const FAMILIES: readonly FamilyInfo[] = [
  {
    id: "ap",
    label: "Access Point (AC, U6, U7, Outdoor, Mesh)",
    hint: "Access Points der AC-, WiFi-6- und WiFi-7-Serie. Werkslogin ubnt / ubnt, nach der Adoption gelten die Geräte-SSH-Daten aus dem Controller (Einstellungen › System › Geräte-SSH).",
  },
  {
    id: "legacy-ap",
    label: "Access Point 1. Generation (UAP, LR, Pro, Outdoor)",
    hint: "802.11n-Geräte mit Firmware 3.x/4.x. Neuere Controller adoptieren sie nicht mehr; ein Controller bis Version 7.x (Legacy-Support) ist nötig. Einige neuere Befehle fehlen dort.",
  },
  {
    id: "switch",
    label: "Switch (US, USW, Lite, Pro, Pro Max, Enterprise, Aggregation)",
    hint: "Alle Switches mit SSH, von der US-Serie der ersten Generation bis Pro Max, Enterprise und Aggregation. Port- und PoE-Befehle laufen über swctrl; PoE-Befehle nur auf PoE-Modellen.",
  },
  {
    id: "bridge",
    label: "Building/Device Bridge (UBB, UDB)",
    hint: "Punkt-zu-Punkt-Bridges. Beide Seiten werden einzeln adoptiert; WLAN-Befehle zeigen die Funkstrecke.",
  },
  {
    id: "usg",
    label: "Security Gateway (USG, USG-Pro, USG-XG)",
    hint: "Klassische Gateways auf EdgeOS-Basis. show-Befehle laufen über den Vyatta-Wrapper; Konfiguration nur über den Controller ändern, sonst wird sie beim nächsten Provisioning überschrieben.",
  },
  {
    id: "gateway",
    label: "Next-Gen Gateway (UXG-Lite, UXG-Pro, UXG-Max)",
    hint: "Gateways, die von einem externen Controller adoptiert werden. Debian-basiert; info und set-inform gibt es ab aktueller Firmware.",
  },
  {
    id: "console",
    label: "UniFi-OS-Konsole (UDM, UDR, UCG, Cloud Key, NVR)",
    hint: "Konsolen mit eigenem Controller. Login root mit dem SSH-Passwort aus den Konsoleneinstellungen; set-inform und info gibt es hier nicht.",
  },
  {
    id: "camera",
    label: "Protect-Kamera (G3, G4, G5, G6, AI)",
    hint: "Kameras werden in UniFi Protect adoptiert, nicht per Set-Inform. SSH ist nur im Werkszustand (ubnt / ubnt) oder mit aktiviertem SSH im Protect offen; nur allgemeine Linux-Befehle.",
  },
  {
    id: "no-ssh",
    label: "Ohne SSH (Flex Mini, Flex 2.5G, Ethernet-Switches, USP)",
    hint: "Diese Geräte haben keine SSH-Shell. Set-Inform läuft hier automatisch über den TLS-Weg der Adoption; weitere Befehle gibt es nicht.",
  },
  {
    id: "unknown",
    label: "Unbekannt (Basisbefehle)",
    hint: "Modell unbekannt, meist weil das Gerät nur an der MAC erkannt wurde. „info“ ausführen: das Modell wird dann übernommen und die passende Liste erscheint. Die Familie lässt sich auch hier oben von Hand wählen.",
  },
];

/** SSH-less models, the same list as `TLS_ADOPT_MODELS` in `tls_adopt.rs`. */
const NO_SSH_MODELS = new Set([
  "USMINI",
  "USM8P60",
  "USM8P",
  "USM8P210",
  "USMINI2",
  "USM25G5",
  "USWED5",
  "USWED35",
  "USM25G8",
  "USM25G8P",
  "UPS23",
  "UPS24",
  "UPS25",
  "UPS26",
  "UPSPROUS",
]);

/** Marketing names of the SSH-less models, as the controller shows them. */
const NO_SSH_NAME = /^(USW-?FLEX-?MINI|USW-?FLEX-?2\.5G|USP-?PDU)/;

/** 802.11n access points: internal codes and marketing names. */
const LEGACY_AP_CODES = new Set([
  "BZ2",
  "BZ2LR",
  "U2HSR",
  "U2IW",
  "U2L48",
  "U2LV2",
  "U2M",
  "U2O",
  "U2S48",
  "U2SV2",
  "U5O",
  "U7P",
]);
const LEGACY_AP_NAMES = new Set([
  "UAP",
  "UAP-LR",
  "UAP-PRO",
  "UAP-OUTDOOR",
  "UAP-OUTDOOR+",
  "UAP-OUTDOOR5",
  "UAP-IW",
  "UAP-V2",
  "UAP-LR-V2",
]);

const ALL_SSH: readonly UnifiFamily[] = [
  "ap",
  "legacy-ap",
  "switch",
  "bridge",
  "usg",
  "gateway",
  "console",
  "camera",
  "unknown",
];
/** Devices a controller adopts: they know info, set-inform and the mca tools. */
const ADOPTABLE: readonly UnifiFamily[] = ["ap", "legacy-ap", "switch", "bridge", "usg", "gateway"];
/** Busybox-based network devices with syswrapper, mca-ctrl and /etc/version. */
const BUSYBOX_NET: readonly UnifiFamily[] = ["ap", "legacy-ap", "switch", "bridge", "usg"];
const WIRELESS: readonly UnifiFamily[] = ["ap", "legacy-ap", "bridge"];
const DEBIAN: readonly UnifiFamily[] = ["gateway", "console"];
const BUSYBOX_ANY: readonly UnifiFamily[] = [...BUSYBOX_NET, "camera", "unknown"];

const VYATTA = "/opt/vyatta/bin/vyatta-op-cmd-wrapper";

export const COMMANDS: readonly UnifiCommand[] = [
  // ── Info & Status ────────────────────────────────────────────────
  {
    id: "info",
    command: "info",
    title: "Kurzübersicht",
    explanation:
      "Modell, Firmware, MAC, IP, Inform-URL und Status (Connected, Timeout, Default …). Der erste Befehl bei jedem Gerät; das Modell wird in die Liste übernommen.",
    category: "Info & Status",
    families: [...ADOPTABLE, "unknown"],
  },
  {
    id: "mca-info",
    command: "mca-cli-op info",
    title: "Kurzübersicht ohne Shell-Kürzel",
    explanation:
      "Gleiche Ausgabe wie info, ruft das Programm aber direkt auf. Hilft, wenn info mit „not found“ antwortet (alte Firmware, abweichendes Profil).",
    category: "Info & Status",
    families: [...BUSYBOX_NET, "unknown"],
  },
  {
    id: "system-info",
    command: "cat /proc/ubnthal/system.info",
    title: "Hardware-Kennung",
    explanation:
      "System-ID, Seriennummer, Board-Revision und Basis-MAC direkt aus dem Treiber. Ordnet ein Gerät ohne Modell eindeutig zu.",
    category: "Info & Status",
    families: [...BUSYBOX_NET, ...DEBIAN, "unknown"],
  },
  {
    id: "board-info",
    command: "cat /etc/board.info",
    title: "Board-Daten",
    explanation: "Modellname, interne Board-ID (board.sysid) und Hardware-Revision.",
    category: "Info & Status",
    families: ["ap", "legacy-ap", "switch", "bridge"],
  },
  {
    id: "version",
    command: "cat /etc/version",
    title: "Firmware-Version",
    explanation: "Exakte Firmware-Version mit Build-Nummer, wie sie der Controller vergleicht.",
    category: "Info & Status",
    families: ["ap", "legacy-ap", "switch", "bridge"],
  },
  {
    id: "device-info",
    command: "ubnt-device-info summary",
    title: "Geräteübersicht (UniFi OS)",
    explanation:
      "Modell, Firmware, Seriennummer und MAC einer Konsole oder eines Next-Gen-Gateways.",
    category: "Info & Status",
    families: DEBIAN,
  },
  {
    id: "mca-dump",
    command: "mca-dump",
    title: "Vollständiger Status (JSON)",
    explanation:
      "Alles, was das Gerät dem Controller meldet: Ports, Clients, Funkmodule, Temperaturen, Last. Lange Ausgabe, gut zum Kopieren in ein Ticket.",
    category: "Info & Status",
    families: ADOPTABLE,
  },
  {
    id: "uptime",
    command: "uptime",
    title: "Laufzeit und Last",
    explanation:
      "Seit wann das Gerät läuft und die Systemlast über 1, 5 und 15 Minuten. Kurze Laufzeit heißt: es hat kürzlich neu gestartet.",
    category: "Info & Status",
    families: ALL_SSH,
  },
  {
    id: "free",
    command: "free",
    title: "Arbeitsspeicher",
    explanation:
      "Belegter und freier Arbeitsspeicher in KiB. Wenig freier Speicher erklärt hängende Dienste.",
    category: "Info & Status",
    families: ALL_SSH,
  },
  {
    id: "df",
    command: "df -h",
    title: "Speicherplatz",
    explanation:
      "Belegung der Dateisysteme. Ist /tmp oder /var/log voll, scheitern Firmware-Updates und Provisioning.",
    category: "Info & Status",
    families: ALL_SSH,
  },
  {
    id: "top",
    command: "top -b -n 1 | head -n 25",
    title: "Prozesse",
    explanation: "Momentaufnahme der Prozesse mit CPU- und Speicherverbrauch.",
    category: "Info & Status",
    families: ALL_SSH,
  },

  // ── Adoption & Controller ────────────────────────────────────────
  {
    id: "set-inform",
    command: "set-inform {inform}",
    title: "Set-Inform",
    explanation:
      "Sagt dem Gerät, bei welchem Controller es sich melden soll (Adresse aus dem Feld „Controller für Set-Inform“). Danach im Controller adoptieren. Hängt das Gerät auf „Adopting“, den Befehl nach der Adoption ein zweites Mal senden.",
    category: "Adoption & Controller",
    families: [...ADOPTABLE, "no-ssh", "unknown"],
    special: "set-inform",
  },
  {
    id: "dump-cfg",
    command: "mca-ctrl -t dump-cfg",
    title: "Konfiguration vom Controller",
    explanation:
      "Die Konfiguration, die der Controller zuletzt geschickt hat: Netze, VLANs, SSIDs, Port-Profile. Im Werkszustand fast leer.",
    category: "Adoption & Controller",
    families: BUSYBOX_NET,
  },
  {
    id: "mgmt",
    command: "cat /etc/persistent/cfg/mgmt",
    title: "Gespeicherte Controller-Daten",
    explanation:
      "Inform-URL und Schlüssel, mit denen sich das Gerät beim Controller meldet. Zeigt, wohin ein Gerät wirklich berichtet. Enthält den Geräteschlüssel, nicht weitergeben.",
    category: "Adoption & Controller",
    families: BUSYBOX_NET,
  },
  {
    id: "ping-controller",
    command: "ping -c 4 {controller}",
    title: "Controller anpingen",
    explanation:
      "Prüft aus Sicht des Geräts, ob der Controller erreichbar ist. Schlägt das fehl, hilft auch kein Set-Inform.",
    category: "Adoption & Controller",
    families: ALL_SSH,
  },
  {
    id: "nslookup-controller",
    command: "nslookup {controller}",
    title: "Controller-Namen auflösen",
    explanation:
      "Löst den Controller-Namen über den DNS-Server des Geräts auf. Nötig, wenn die Inform-URL einen Namen statt einer IP enthält.",
    category: "Adoption & Controller",
    families: BUSYBOX_ANY,
  },

  // ── Netzwerk ─────────────────────────────────────────────────────
  {
    id: "ifconfig",
    command: "ifconfig",
    title: "Schnittstellen",
    explanation: "Alle Schnittstellen mit IP, MAC, Zustand und Paket-/Fehlerzählern.",
    category: "Netzwerk",
    families: BUSYBOX_ANY,
  },
  {
    id: "ip-addr",
    command: "ip addr",
    title: "Schnittstellen und Adressen",
    explanation: "Alle Schnittstellen mit ihren IPv4- und IPv6-Adressen.",
    category: "Netzwerk",
    families: DEBIAN,
  },
  {
    id: "route",
    command: "route -n",
    title: "Routing-Tabelle",
    explanation:
      "Standard-Gateway und Routen. Ohne Standard-Gateway erreicht das Gerät keinen Controller in einem anderen Netz.",
    category: "Netzwerk",
    families: BUSYBOX_ANY,
  },
  {
    id: "ip-route",
    command: "ip route",
    title: "Routing-Tabelle",
    explanation: "Alle Routen der Konsole oder des Gateways, inklusive VLANs und VPN.",
    category: "Netzwerk",
    families: DEBIAN,
  },
  {
    id: "resolv",
    command: "cat /etc/resolv.conf",
    title: "DNS-Server",
    explanation: "Die DNS-Server, die das Gerät per DHCP oder fest bekommen hat.",
    category: "Netzwerk",
    families: ALL_SSH,
  },
  {
    id: "arp",
    command: "cat /proc/net/arp",
    title: "ARP-Tabelle",
    explanation: "IP- und MAC-Adressen, die das Gerät zuletzt im Netz gesehen hat.",
    category: "Netzwerk",
    families: ALL_SSH,
  },

  // ── WLAN ─────────────────────────────────────────────────────────
  {
    id: "iwconfig",
    command: "iwconfig",
    title: "WLAN-Schnittstellen",
    explanation: "Jede SSID bzw. Funkstrecke mit Kanal, Sendeleistung und Modus.",
    category: "WLAN",
    families: WIRELESS,
  },
  {
    id: "iw-dev",
    command: "iw dev",
    title: "WLAN-Schnittstellen (neuere Firmware)",
    explanation:
      "Funkschnittstellen mit Kanal und Kanalbreite. Auf WiFi-6/7-Geräten aussagekräftiger als iwconfig.",
    category: "WLAN",
    families: ["ap", "bridge"],
  },
  {
    id: "wlan-clients",
    command: "wlanconfig ath0 list",
    title: "Verbundene Clients (ath0)",
    explanation:
      "Clients der ersten SSID mit Signal und Datenrate. Nur auf Qualcomm-basierten APs (AC-Serie, U6 Pro/Enterprise, 1. Generation); weitere SSIDs heißen ath1, ath2 …",
    category: "WLAN",
    families: ["ap", "legacy-ap"],
  },

  // ── Switch-Ports & PoE ───────────────────────────────────────────
  {
    id: "port-show",
    command: "swctrl port show",
    title: "Port-Status",
    explanation: "Alle Ports mit Link, Geschwindigkeit und Duplex.",
    category: "Switch-Ports & PoE",
    families: ["switch"],
  },
  {
    id: "mac-show",
    command: "swctrl mac show",
    title: "MAC-Tabelle",
    explanation:
      "Welche MAC-Adresse an welchem Port und in welchem VLAN gelernt wurde. Findet das Gerät hinter einer Dose.",
    category: "Switch-Ports & PoE",
    families: ["switch"],
  },
  {
    id: "poe-show",
    command: "swctrl poe show",
    title: "PoE-Status",
    explanation: "PoE-Modus, Klasse und Leistung in Watt pro Port. Nur auf PoE-Modellen.",
    category: "Switch-Ports & PoE",
    families: ["switch"],
  },
  {
    id: "poe-restart",
    command: "swctrl poe restart id <port>",
    title: "PoE an einem Port neu starten",
    explanation:
      "Schaltet PoE an einem Port kurz aus und wieder ein, z. B. um einen hängenden AP oder eine Kamera neu zu starten. <port> durch die Port-Nummer ersetzen.",
    category: "Switch-Ports & PoE",
    families: ["switch"],
    danger: "Das Gerät an diesem Port verliert kurz den Strom.",
  },

  // ── Gateway (USG) ────────────────────────────────────────────────
  {
    id: "usg-interfaces",
    command: `${VYATTA} show interfaces`,
    title: "show interfaces",
    explanation: "Alle Schnittstellen des USG mit IP-Adresse und Status (WAN, LAN, VLANs).",
    category: "Gateway",
    families: ["usg"],
  },
  {
    id: "usg-version",
    command: `${VYATTA} show version`,
    title: "show version",
    explanation: "EdgeOS-Version, Laufzeit und Hardware des USG.",
    category: "Gateway",
    families: ["usg"],
  },
  {
    id: "usg-dhcp",
    command: `${VYATTA} show dhcp leases`,
    title: "show dhcp leases",
    explanation: "Vergebene DHCP-Adressen mit MAC, Ablaufzeit und Pool.",
    category: "Gateway",
    families: ["usg"],
  },
  {
    id: "usg-ipsec",
    command: `${VYATTA} show vpn ipsec sa`,
    title: "show vpn ipsec sa",
    explanation: "Aufgebaute Site-to-Site-VPN-Tunnel mit Datenmenge und Laufzeit.",
    category: "Gateway",
    families: ["usg"],
  },

  // ── UniFi OS ─────────────────────────────────────────────────────
  {
    id: "unifi-status",
    command: "systemctl status unifi --no-pager",
    title: "Status der Network-Anwendung",
    explanation:
      "Ob die Network-Anwendung (der Controller) läuft, seit wann und mit welchen letzten Meldungen.",
    category: "UniFi OS",
    families: ["console"],
  },
  {
    id: "unifi-restart",
    command: "systemctl restart unifi",
    title: "Network-Anwendung neu starten",
    explanation:
      "Startet nur den Controller neu, nicht die Konsole. Geräte und Internet bleiben online, die Verwaltung ist 1–2 Minuten weg.",
    category: "UniFi OS",
    families: ["console"],
    danger: "Der Controller ist für 1–2 Minuten nicht erreichbar.",
  },
  {
    id: "journal",
    command: "journalctl -n 100 --no-pager",
    title: "Systemprotokoll",
    explanation: "Die letzten 100 Meldungen aller Dienste.",
    category: "UniFi OS",
    families: DEBIAN,
  },

  // ── Logs & Diagnose ──────────────────────────────────────────────
  {
    id: "logread",
    command: "logread | tail -n 100",
    title: "Systemprotokoll",
    explanation:
      "Die letzten 100 Protokollzeilen: Inform-Fehler, Adoption, Funkereignisse. Bei Adoptionsproblemen nach „inform“ suchen.",
    category: "Logs & Diagnose",
    families: ["ap", "legacy-ap", "bridge", "unknown"],
  },
  {
    id: "messages",
    command: "tail -n 100 /var/log/messages",
    title: "Systemprotokoll (Datei)",
    explanation:
      "Die letzten 100 Zeilen aus /var/log/messages, wo Switches, USG und Kameras protokollieren.",
    category: "Logs & Diagnose",
    families: ["switch", "usg", "camera", "unknown"],
  },
  {
    id: "dmesg",
    command: "dmesg | tail -n 50",
    title: "Kernel-Meldungen",
    explanation: "Link-Wechsel an Ports, Treiberfehler, Abstürze von Funkmodulen.",
    category: "Logs & Diagnose",
    families: ALL_SSH,
  },

  // ── Wartung ──────────────────────────────────────────────────────
  {
    id: "reboot",
    command: "reboot",
    title: "Neu starten",
    explanation: "Startet das Gerät neu. Die SSH-Verbindung bricht dabei ab, das ist normal.",
    category: "Wartung",
    families: ALL_SSH,
    danger: "Das Gerät startet neu und ist 1–3 Minuten offline.",
  },
  {
    id: "upgrade",
    command: "upgrade <firmware-url>",
    title: "Firmware von URL installieren",
    explanation:
      "Lädt die Firmware von der URL (z. B. von dl.ui.com) und installiert sie. <firmware-url> ersetzen. Während des Updates den Strom nicht trennen.",
    category: "Wartung",
    families: BUSYBOX_NET,
    danger: "Die Firmware wird ersetzt und das Gerät startet neu.",
  },
  {
    id: "factory-reset",
    command: "syswrapper.sh restore-default",
    title: "Auf Werkseinstellungen zurücksetzen",
    explanation:
      "Löscht die Konfiguration und die Controller-Bindung; danach gilt wieder ubnt / ubnt und das Gerät wartet auf eine neue Adoption.",
    category: "Wartung",
    families: BUSYBOX_NET,
    danger: "Die gesamte Konfiguration wird gelöscht. Das lässt sich nicht rückgängig machen.",
  },
];

export const CATEGORY_ORDER: readonly CommandCategory[] = [
  "Info & Status",
  "Adoption & Controller",
  "Netzwerk",
  "WLAN",
  "Switch-Ports & PoE",
  "Gateway",
  "UniFi OS",
  "Logs & Diagnose",
  "Wartung",
];

export function familyInfo(family: UnifiFamily): FamilyInfo {
  return FAMILIES.find((info) => info.id === family) ?? FAMILIES[FAMILIES.length - 1];
}

export function isFamily(value: string): value is UnifiFamily {
  return FAMILIES.some((info) => info.id === value);
}

/** Which family a model belongs to; see the file comment for the inputs. */
export function detectFamily(model: string | null | undefined): UnifiFamily {
  const name = (model ?? "").trim().toUpperCase().replace(/\s+/g, "-");
  if (!name) return "unknown";
  const code = name.replace(/-/g, "");

  if (NO_SSH_MODELS.has(code) || NO_SSH_NAME.test(name)) return "no-ssh";
  if (code.startsWith("UVC")) return "camera";
  if (/^(UXG|UXGPRO|UXGB)/.test(code)) return "gateway";
  if (/^(UDM|UDR|UDW|UCG|UCK|UNVR|ENVR|UNAS|EFG)/.test(code)) return "console";
  if (/^(UGW|USG)/.test(code)) return "usg";
  if (/^(UBB|UDB)/.test(code)) return "bridge";
  if (LEGACY_AP_CODES.has(code) || LEGACY_AP_NAMES.has(name)) return "legacy-ap";
  if (/^(US|ECS)/.test(code)) return "switch";
  if (/^(UA|U6|U7|UHD|UFL|UXSDM|UXBSDM|U2|U5|E7|UMA)/.test(code)) return "ap";
  return "unknown";
}

export function commandsFor(family: UnifiFamily): UnifiCommand[] {
  return COMMANDS.filter((command) => command.families.includes(family));
}

export function filterCommands(commands: UnifiCommand[], query: string): UnifiCommand[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return commands;
  return commands.filter((command) =>
    [command.command, command.title, command.explanation, command.category].some((value) =>
      value.toLowerCase().includes(needle)
    )
  );
}

/**
 * "http://unifi.firma.local:8080/inform" → "unifi.firma.local". Returns null
 * for anything but a plain host name or IPv4 address, since the result ends
 * up on a shell command line.
 */
export function controllerHost(controller: string): string | null {
  const host = controller
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split(":")[0];
  return /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(host) ? host : null;
}

/** The first `<placeholder>` still in a command, or null when it is complete. */
export function openPlaceholder(command: string): string | null {
  return /<[^<>\s]+>/.exec(command)?.[0] ?? null;
}

/**
 * Fills `{controller}` and `{inform}`. A missing value leaves an angle-bracket
 * placeholder behind, which blocks running until it is replaced.
 */
export function fillCommand(
  template: string,
  values: { controller: string | null; inform: string | null }
): string {
  return template
    .replace(/\{controller\}/g, values.controller ?? "<controller>")
    .replace(/\{inform\}/g, values.inform ?? "<inform-url>");
}

/** "Model:       U6-Lite" in the output of `info` → "U6-Lite". */
export function modelFromInfo(stdout: string): string | null {
  const match = /^\s*Model:\s*(\S.*?)\s*$/im.exec(stdout);
  return match ? match[1] : null;
}
