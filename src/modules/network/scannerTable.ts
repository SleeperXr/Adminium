/**
 * @file scannerTable.ts - Network Host Scan Results Table Renderer
 */

import { createIcons, icons } from "lucide";
import { openUrl } from "@tauri-apps/plugin-opener";
import { parseIpToNumber } from "./scanUtils";
import { switchTab } from "../navigation";
import { showStatusMsg } from "../../utils/status";
import { escapeHtml } from "../../utils/html";

const networkHostsMap = new Map<string, any>();
let actionsBound = false;

function refreshIcons() {
  createIcons({ icons });
}

export function getNetworkHostsMap(): Map<string, any> {
  return networkHostsMap;
}

/** Opens `http://<ip>` in the system browser, falling back to a new window. */
export function openWebTarget(ip: string): void {
  openUrl(`http://${ip}`).catch(() => window.open(`http://${ip}`));
}

/**
 * Switches to the network diagnostics sub-tab, pre-fills the scanned host as
 * the target and starts the run, so a technician reaches a ping or traceroute
 * for a discovered host in one click.
 */
export function diagnoseTarget(ip: string, diagTab: "ping" | "traceroute"): void {
  switchTab("network");
  (
    document.querySelector('.sub-tab-btn[data-subtab="diagnose"]') as HTMLButtonElement | null
  )?.click();
  (
    document.querySelector(`.diag-tab-btn[data-diagtab="${diagTab}"]`) as HTMLButtonElement | null
  )?.click();

  const isPing = diagTab === "ping";
  const targetInput = document.getElementById(
    isPing ? "ping-target" : "trace-target"
  ) as HTMLInputElement | null;
  if (!targetInput) return;

  targetInput.value = ip;
  (
    document.getElementById(
      isPing ? "ping-start-btn" : "trace-start-btn"
    ) as HTMLButtonElement | null
  )?.click();
}

async function copyToClipboard(value: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    showStatusMsg(message);
  } catch {
    showStatusMsg("Kopieren fehlgeschlagen.");
  }
}

/**
 * Binds a single delegated click handler to the table body.
 *
 * The rows are rebuilt via `innerHTML` on every scan update, so per-element
 * listeners would be lost each render; the listener sits on the container
 * instead and survives. This replaces the inline `onclick` attributes the
 * table used to emit, which depended on `window.*` functions that no longer
 * existed and let scan data reach an executable context.
 */
export function bindNetworkTableActions(): void {
  const tableBody = document.getElementById("net-table-body");
  if (!tableBody || actionsBound) return;
  actionsBound = true;

  tableBody.addEventListener("click", (event) => {
    const trigger = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-net-action]");
    if (!trigger) return;

    const value = trigger.getAttribute("data-net-value") || "";
    if (!value) return;

    switch (trigger.getAttribute("data-net-action")) {
      case "open-web":
        openWebTarget(value);
        break;
      case "ping":
        diagnoseTarget(value, "ping");
        break;
      case "traceroute":
        diagnoseTarget(value, "traceroute");
        break;
      case "copy-ip":
        void copyToClipboard(value, `IP kopiert: ${value}`);
        break;
      case "copy-mac":
        void copyToClipboard(value, `MAC kopiert: ${value}`);
        break;
    }
  });
}

/** Resets the delegated binding. Test-only seam. */
export function resetNetworkTableActionsBinding(): void {
  actionsBound = false;
}

/** Shape of a `network-scan-host` payload (Rust `HostInfo`). */
export interface ScannedHost {
  ip: string;
  hostname?: string;
  mac?: string;
  status?: string;
  ports?: string[];
  vendor?: string;
  netbios_name?: string;
  dns_name?: string;
  mdns_name?: string;
  workgroup?: string;
  rtt_ms?: number;
}

export type HostSortKey = "status" | "name" | "ip" | "vendor" | "mac" | "rtt" | "ports";

let sortKey: HostSortKey = "ip";
let sortAsc = true;
let filterText = "";

const isBlank = (value?: string) => !value || value === "-" || value === "N/A";

/**
 * The bold name plus a muted second line with every other name the host goes
 * by. Advanced IP Scanner shows one name; a technician mapping a NAS also
 * wants to see that DNS calls it something else, and in which workgroup it is.
 */
export function describeHostNames(host: ScannedHost): {
  primary: string;
  secondary: string;
  tooltip: string;
} {
  const primary = isBlank(host.hostname) ? "" : host.hostname!;
  const firstLabel = (name: string) => name.split(".")[0].toLowerCase();
  const others: string[] = [];
  for (const name of [host.dns_name, host.netbios_name, host.mdns_name]) {
    if (!name) continue;
    const lower = name.toLowerCase();
    const known = [primary, ...others].some(
      (n) => n.toLowerCase() === lower || (n && firstLabel(n) === lower)
    );
    if (!known) others.push(name);
  }
  if (host.workgroup) others.push(host.workgroup);

  const tooltip = [
    host.netbios_name && `NetBIOS: ${host.netbios_name}`,
    host.workgroup && `Arbeitsgruppe: ${host.workgroup}`,
    host.dns_name && `DNS: ${host.dns_name}`,
    host.mdns_name && `mDNS: ${host.mdns_name}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { primary, secondary: others.join(" · "), tooltip };
}

function portNumbers(host: ScannedHost): number[] {
  return (host.ports || []).map((p) => parseInt(p, 10)).filter((n) => !isNaN(n));
}

function textKey(value?: string): string {
  return isBlank(value) ? "" : value!.toLowerCase();
}

/** Compares two hosts for the chosen column; empty values always sort last. */
export function compareHosts(a: ScannedHost, b: ScannedHost, key: HostSortKey, asc = true): number {
  const dir = asc ? 1 : -1;
  const byText = (x: string, y: string) => {
    if (!x && !y) return 0;
    if (!x) return 1;
    if (!y) return -1;
    return x.localeCompare(y, "de", { numeric: true }) * dir;
  };
  let result = 0;
  switch (key) {
    case "status":
      result = (a.status === "Offline" ? 1 : 0) - (b.status === "Offline" ? 1 : 0);
      result *= dir;
      break;
    case "name":
      result = byText(textKey(a.hostname), textKey(b.hostname));
      break;
    case "vendor":
      result = byText(textKey(a.vendor), textKey(b.vendor));
      break;
    case "mac":
      result = byText(textKey(a.mac), textKey(b.mac));
      break;
    case "rtt":
      if (a.rtt_ms == null || b.rtt_ms == null) {
        result = (a.rtt_ms == null ? 1 : 0) - (b.rtt_ms == null ? 1 : 0);
      } else {
        result = (a.rtt_ms - b.rtt_ms) * dir;
      }
      break;
    case "ports":
      result = (portNumbers(b).length - portNumbers(a).length) * dir;
      break;
    case "ip":
      break;
  }
  return result || (parseIpToNumber(a.ip) - parseIpToNumber(b.ip)) * (key === "ip" ? dir : 1);
}

export function matchesHostFilter(host: ScannedHost, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  return [
    host.ip,
    host.hostname,
    host.dns_name,
    host.netbios_name,
    host.mdns_name,
    host.workgroup,
    host.mac,
    host.vendor,
    ...(host.ports || []),
  ].some((value) => value?.toLowerCase().includes(needle));
}

export function setNetworkTableSort(key: HostSortKey, asc: boolean): void {
  sortKey = key;
  sortAsc = asc;
}

export function setNetworkTableFilter(text: string): void {
  filterText = text;
}

function rttCell(host: ScannedHost, offline: boolean): string {
  if (offline) return "";
  if (host.rtt_ms == null) {
    return '<span class="net-rtt no-ping" title="Antwortet nicht auf Ping (Firewall/Energiesparen) – per ARP oder TCP gefunden">kein Ping</span>';
  }
  const ms = host.rtt_ms;
  const tone = ms < 20 ? "fast" : ms < 100 ? "medium" : "slow";
  return `<span class="net-rtt ${tone}">${ms < 1 ? "&lt;1" : ms} ms</span>`;
}

const ACTION_BTN_STYLE =
  "width:24px; height:24px; padding:0; display:inline-flex; justify-content:center; align-items:center; margin-left:6px;";

function hostRowHtml(host: ScannedHost): string {
  const ip = escapeHtml(host.ip);
  const mac = escapeHtml(host.mac || "");
  const offline = host.status === "Offline";
  const names = describeHostNames(host);

  const nameCell = names.primary
    ? `<div class="net-name-primary">${escapeHtml(names.primary)}</div>${
        names.secondary
          ? `<div class="net-name-secondary">${escapeHtml(names.secondary)}</div>`
          : ""
      }`
    : '<span class="net-name-empty">—</span>';

  const vendor = host.vendor || "";
  const vendorMuted = !vendor || vendor.startsWith("Private MAC");
  const vendorCell = vendor
    ? `<span class="${vendorMuted ? "net-value-muted" : ""}">${escapeHtml(vendor)}</span>`
    : '<span class="net-value-muted">—</span>';

  const portsHtml = (host.ports || [])
    .map(
      (p) =>
        `<span class="status-badge info" style="margin-right: 4px; text-transform: none; font-size: 10px;">${escapeHtml(p)}</span>`
    )
    .join("");

  const webPorts = portNumbers(host).filter((n) => [80, 443, 8080, 8443].includes(n));
  let actionsHtml = "";
  if (webPorts.length > 0) {
    actionsHtml += `<button class="btn btn-secondary btn-icon-only" title="Im Browser öffnen" aria-label="Im Browser öffnen" data-net-action="open-web" data-net-value="${ip}" style="${ACTION_BTN_STYLE}"><i data-lucide="external-link" style="width:12px; height:12px;"></i></button>`;
  }
  actionsHtml += `<button class="btn btn-secondary btn-icon-only" title="Ping" aria-label="Ping" data-net-action="ping" data-net-value="${ip}" style="${ACTION_BTN_STYLE}"><i data-lucide="activity" style="width:12px; height:12px;"></i></button>`;
  actionsHtml += `<button class="btn btn-secondary btn-icon-only" title="Traceroute" aria-label="Traceroute" data-net-action="traceroute" data-net-value="${ip}" style="${ACTION_BTN_STYLE}"><i data-lucide="git-commit" style="width:12px; height:12px;"></i></button>`;

  const statusBadge = offline
    ? '<span class="status-badge danger">Offline</span>'
    : '<span class="status-badge success">Online</span>';

  return `
      <tr class="network-adapter-row${offline ? " is-offline" : ""}" data-ip="${ip}" data-mac="${mac}">
        <td>${statusBadge}</td>
        <td${names.tooltip ? ` title="${escapeHtml(names.tooltip)}"` : ""}>${nameCell}</td>
        <td class="net-mono net-ip" title="IP kopieren" data-net-action="copy-ip" data-net-value="${ip}">${ip}</td>
        <td class="net-vendor" title="${escapeHtml(vendor)}">${vendorCell}</td>
        <td class="net-mono net-mac" title="MAC kopieren" data-net-action="copy-mac" data-net-value="${mac}">${mac || "-"}</td>
        <td>${rttCell(host, offline)}</td>
        <td>
          <div style="display: flex; align-items: center; justify-content: space-between; width: 100%;">
            <div>${portsHtml}</div>
            <div style="display: flex; align-items: center;">${actionsHtml}</div>
          </div>
        </td>
      </tr>
    `;
}

function updateHostCount(shown: number, total: number): void {
  const el = document.getElementById("net-host-count");
  if (!el) return;
  const online = Array.from(networkHostsMap.values()).filter((h) => h.status !== "Offline").length;
  const base = shown === total ? `${total} Hosts` : `${shown} von ${total} Hosts`;
  el.textContent = online === total ? base : `${base} · ${online} online`;
}

let controlsBound = false;

/** Header clicks sort, the search field filters; both survive re-renders. */
export function bindNetworkTableControls(): void {
  if (controlsBound) return;
  const headers = document.querySelectorAll<HTMLElement>("#net-scan-table th.sortable");
  const filter = document.getElementById("net-host-filter") as HTMLInputElement | null;
  if (headers.length === 0 && !filter) return;
  controlsBound = true;

  headers.forEach((header) => {
    header.addEventListener("click", () => {
      const key = (header.getAttribute("data-sort") || "ip") as HostSortKey;
      setNetworkTableSort(key, key === sortKey ? !sortAsc : true);
      headers.forEach((h) => h.classList.remove("asc", "desc"));
      header.classList.add(sortAsc ? "asc" : "desc");
      renderNetworkTable();
    });
  });

  filter?.addEventListener("input", () => {
    setNetworkTableFilter(filter.value);
    renderNetworkTable();
  });
}

/** Resets the control binding and view state. Test-only seam. */
export function resetNetworkTableControls(): void {
  controlsBound = false;
  sortKey = "ip";
  sortAsc = true;
  filterText = "";
}

let renderQueued = false;

/**
 * Coalesces the per-host scan events into one render per frame. Rebuilding
 * the whole table for each of 50 hosts arriving within a second made the
 * view stutter while the scan ran.
 */
export function scheduleNetworkTableRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderNetworkTable();
  });
}

export function renderNetworkTable(): void {
  const tableBody = document.getElementById("net-table-body");
  if (!tableBody) return;

  bindNetworkTableActions();
  bindNetworkTableControls();

  const allHosts = Array.from(networkHostsMap.values()) as ScannedHost[];
  const visible = allHosts
    .filter((host) => matchesHostFilter(host, filterText))
    .sort((a, b) => compareHosts(a, b, sortKey, sortAsc));
  updateHostCount(visible.length, allHosts.length);

  if (allHosts.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="7" class="empty-state">
      <i data-lucide="search" size="48"></i>
      <p>Keine Hosts gefunden. Wähle ein Subnetz und starte den Scan.</p>
    </td></tr>`;
    refreshIcons();
    return;
  }

  if (visible.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="7" class="empty-state">
      <p>Kein Host passt zu „${escapeHtml(filterText.trim())}“.</p>
    </td></tr>`;
    return;
  }

  tableBody.innerHTML = visible.map(hostRowHtml).join("");
  refreshIcons();
}
