/**
 * @file adapterLiveStatus.ts - Network Adapter Live Status Properties Card
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { showStatusMsg } from "../../utils/status";
import { escapeHtml } from "../../utils/html";

function refreshIcons() {
  createIcons({ icons });
}

function formatDnsString(dnsServers: any): string {
  if (Array.isArray(dnsServers)) {
    return dnsServers.join(", ");
  }
  return dnsServers || "N/A";
}

/**
 * Renders every address beyond the primary one.
 *
 * The backend used to report only the first IPv4 address, so an alias a
 * technician had just applied was invisible and looked like it had not been
 * set at all.
 */
function renderAdditionalAddresses(statusData: any): string {
  const addresses = Array.isArray(statusData.addresses) ? statusData.addresses.slice(1) : [];
  if (addresses.length === 0) return "";

  const chips = addresses
    .map((addr: any) => {
      const muted = addr.skip_as_source ? " live-alias-muted" : "";
      const note = addr.skip_as_source
        ? '<span class="live-alias-note">nicht als Quelle</span>'
        : "";
      return `<span class="live-alias${muted}">${escapeHtml(addr.ip)} / ${escapeHtml(addr.netmask)}${note}</span>`;
    })
    .join("");

  return `
      <div class="live-item live-item-wide">
        <span class="live-label">Weitere IP-Adressen (${addresses.length})</span>
        <div class="live-alias-list">${chips}</div>
      </div>`;
}

function liveItem(label: string, value: string, valueClass = ""): string {
  return `
      <div class="live-item">
        <span class="live-label">${label}</span>
        <strong class="live-val ${valueClass}">${value}</strong>
      </div>`;
}

function renderAdapterStatusHtml(statusData: any, adapterName: string): string {
  const isUp = statusData.status === "Up" || statusData.status === "Aktiv";
  const modeText = statusData.dhcp_enabled ? "DHCP" : "Statisch";
  const dnsStr = formatDnsString(statusData.dns_servers);
  const speedStr = statusData.speed || "Unbekannt";
  const name = statusData.name || adapterName;

  return `
    <div class="profile-live-status-header">
      <div class="profile-live-status-top-row">
        <div class="profile-live-status-title-group">
          <strong class="profile-live-status-name" title="${escapeHtml(name)}">${escapeHtml(name)}</strong>
          <span class="status-pill ${isUp ? "pill-active" : "pill-inactive"}">${isUp ? "🟢 Aktiv" : "🔴 Inaktiv"}</span>
          <span class="status-pill pill-mode">${modeText}</span>
        </div>
        <div class="profile-live-status-actions">
          <button id="btn-copy-adapter-info" class="btn btn-secondary btn-small copy-btn-compact" title="Schnittstellen-Details kopieren">
            <i data-lucide="copy" style="width: 12px; height: 12px;"></i>
            <span>Kopieren</span>
          </button>
        </div>
      </div>
    </div>

    <div class="profile-live-status-grid">
      ${liveItem("IPv4-Adresse", escapeHtml(statusData.ip) || "—", "live-ip")}
      ${liveItem("Subnetzmaske", escapeHtml(statusData.netmask) || "—")}
      ${liveItem("Standardgateway", escapeHtml(statusData.gateway) || "—")}
      ${liveItem("DNS-Server", escapeHtml(dnsStr) || "—")}
      ${liveItem("MAC-Adresse", escapeHtml(statusData.mac) || "—", "live-mac")}
      ${liveItem("Geschwindigkeit", `⚡ ${escapeHtml(speedStr)}`, "live-speed")}
      ${renderAdditionalAddresses(statusData)}
    </div>
  `;
}

function bindCopyAdapterInfo(statusData: any, adapterName: string): void {
  document.getElementById("btn-copy-adapter-info")?.addEventListener("click", () => {
    const isUp = statusData.status === "Up" || statusData.status === "Aktiv";
    const modeText = statusData.dhcp_enabled ? "DHCP" : "Statisch";
    const dnsStr = formatDnsString(statusData.dns_servers);
    const speedStr = statusData.speed || "Unbekannt";

    const text = [
      `Adapter: ${statusData.name || adapterName}`,
      `Status: ${isUp ? "Aktiv" : "Inaktiv"}`,
      `Modus: ${modeText}`,
      `IPv4: ${statusData.ip || "N/A"}`,
      `Subnetz: ${statusData.netmask || "N/A"}`,
      `Gateway: ${statusData.gateway || "N/A"}`,
      `DNS: ${dnsStr}`,
      `Geschwindigkeit: ${speedStr}`,
      `MAC-Adresse: ${statusData.mac || "N/A"}`,
    ].join("\n");

    navigator.clipboard.writeText(text);
    const copyBtn = document.getElementById("btn-copy-adapter-info");
    if (copyBtn) {
      copyBtn.innerHTML =
        '<i data-lucide="check" style="width: 11px; height: 11px; color: #4ade80;"></i> Kopiert!';
      setTimeout(() => {
        if (copyBtn) {
          copyBtn.innerHTML =
            '<i data-lucide="copy" style="width: 11px; height: 11px;"></i> Kopieren';
        }
        refreshIcons();
      }, 2000);
    }
    showStatusMsg(`Schnittstellen-Eigenschaften in Zwischenablage kopiert!`);
  });
}

function autofillProfileForm(statusData: any): void {
  const ipInput = document.getElementById("profile-ip") as HTMLInputElement | null;
  const maskInput = document.getElementById("profile-mask") as HTMLInputElement | null;
  const gwInput = document.getElementById("profile-gateway") as HTMLInputElement | null;
  const dns1Input = document.getElementById("profile-dns1") as HTMLInputElement | null;

  if (ipInput && statusData.ip && statusData.ip !== "N/A") ipInput.value = statusData.ip;
  if (maskInput && statusData.netmask && statusData.netmask !== "N/A") {
    maskInput.value = statusData.netmask;
  }
  if (gwInput && statusData.gateway && statusData.gateway !== "N/A") {
    gwInput.value = statusData.gateway;
  }
  if (dns1Input && statusData.dns_servers) {
    const firstDns = Array.isArray(statusData.dns_servers)
      ? statusData.dns_servers[0]
      : statusData.dns_servers;
    if (firstDns && firstDns !== "N/A") dns1Input.value = firstDns;
  }
}

/**
 * Spins a refresh button's icon while `task` runs and blocks double clicks.
 *
 * Shared by the manager view and the drawer widget, whose buttons carry the
 * same `adapter-refresh-btn` markup.
 */
export async function withRefreshButton(
  button: HTMLButtonElement | null,
  task: () => Promise<void>
): Promise<void> {
  if (button?.disabled) return;
  if (button) {
    button.disabled = true;
    button.classList.add("is-refreshing");
  }
  try {
    await task();
  } finally {
    if (button) {
      button.disabled = false;
      button.classList.remove("is-refreshing");
    }
  }
}

/**
 * Counts status requests so only the newest one may render.
 *
 * Switching adapters quickly left two requests in flight; whichever answered
 * last won, so the dropdown could say "Home-LAN" while the card showed
 * "Home-DockLAN".
 */
let liveStatusRequest = 0;

export interface LiveStatusOptions {
  /**
   * Copies the live values into the static fields. Only wanted when the
   * technician picks an adapter; a refresh or reopening the view must not
   * overwrite what they are typing.
   */
  autofill?: boolean;
}

export async function updateAdapterLiveStatus(
  adapterName: string,
  { autofill = true }: LiveStatusOptions = {}
): Promise<void> {
  const statusBox = document.getElementById("profile-adapter-live-status");
  if (!statusBox) return;

  const request = ++liveStatusRequest;

  if (!adapterName || adapterName.trim() === "") {
    statusBox.classList.add("hidden");
    return;
  }

  statusBox.classList.remove("hidden");
  statusBox.innerHTML = `
    <div style="font-size: 11px; color: var(--text-muted); display: flex; align-items: center; gap: 6px; padding: 6px;">
      <i data-lucide="loader" class="spin" style="width: 14px; height: 14px;"></i>
      <span>Lade Live-Status für '${adapterName}'...</span>
    </div>
  `;
  refreshIcons();

  try {
    const statusData: any = await invoke("get_adapter_live_status", { interface: adapterName });
    if (request !== liveStatusRequest) return;

    if (statusData) {
      statusBox.innerHTML = renderAdapterStatusHtml(statusData, adapterName);
      bindCopyAdapterInfo(statusData, adapterName);
      if (autofill) autofillProfileForm(statusData);
    }
  } catch (err) {
    if (request !== liveStatusRequest) return;
    statusBox.innerHTML = `
      <div style="font-size: 11px; color: var(--error); padding: 6px;">
        Fehler beim Abrufen des Status: ${err}
      </div>
    `;
  }
  refreshIcons();
}
