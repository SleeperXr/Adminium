/**
 * @file adapterLiveStatus.ts - Network Adapter Live Status Card Renderer
 */

import { createIcons, icons } from "lucide";
import { formatAdapterCopyText } from "./shortcuts";
import { escapeHtml } from "../../utils/html";

function refreshIcons() {
  createIcons({ icons });
}

/**
 * Renders the alias addresses below the primary one.
 *
 * The compact widget lists them as a single line: a technician needs to see
 * that a secondary IP is actually bound, which nothing in this view showed
 * before.
 */
function renderWidgetAliasRow(status: any): string {
  const extra = Array.isArray(status.addresses) ? status.addresses.slice(1) : [];
  if (extra.length === 0) return "";

  const list = extra
    .map((a: any) => `${escapeHtml(a.ip)}/${escapeHtml(String(a.prefix ?? ""))}`)
    .join(", ");

  return `
        <div class="widget-net-prop-item widget-net-prop-item-wide">
          <span class="prop-label">Alias:</span>
          <span class="prop-val prop-alias" title="${escapeHtml(list)}">${list}</span>
        </div>`;
}

export function renderAdapterLiveProperties(status: any, adapterName: string): string {
  const isUp = status.status === "Up" || status.status === "Aktiv";
  const modeText = status.dhcp_enabled ? "DHCP" : "Statisch";
  const dnsVal = Array.isArray(status.dns_servers)
    ? status.dns_servers.join(", ")
    : status.dns_servers || status.dns || "—";
  const speedVal = status.speed || "Unbekannt";

  return `
    <div class="widget-net-properties">
      <div class="widget-net-prop-title-row">
        <div style="display: flex; align-items: center; gap: 5px; min-width: 0; max-width: 65%;">
          <span class="widget-net-prop-title" title="${escapeHtml(status.name || adapterName)}">${escapeHtml(status.name || adapterName)}</span>
          <span class="widget-net-prop-badge ${isUp ? "badge-active" : "badge-inactive"}">${isUp ? "🟢 Aktiv" : "🔴 Inaktiv"}</span>
        </div>
        <button id="btn-widget-copy-adapter" class="btn btn-secondary btn-small copy-btn-compact" style="padding: 2px 6px; font-size: 10px; height: auto;" title="Schnittstellen-Details kopieren">
          <i data-lucide="copy" style="width: 11px; height: 11px;"></i>
          <span>Kopieren</span>
        </button>
      </div>
      <div class="widget-net-prop-grid">
        <div class="widget-net-prop-item">
          <span class="prop-label">IP:</span>
          <span class="prop-val prop-ip">${escapeHtml(status.ip || "—")}</span>
        </div>
        <div class="widget-net-prop-item">
          <span class="prop-label">Maske:</span>
          <span class="prop-val">${escapeHtml(status.netmask || status.mask || "—")}</span>
        </div>${renderWidgetAliasRow(status)}
        <div class="widget-net-prop-item">
          <span class="prop-label">Gateway:</span>
          <span class="prop-val">${escapeHtml(status.gateway || "—")}</span>
        </div>
        <div class="widget-net-prop-item">
          <span class="prop-label">DNS:</span>
          <span class="prop-val">${escapeHtml(dnsVal)}</span>
        </div>
        <div class="widget-net-prop-item">
          <span class="prop-label">Modus:</span>
          <span class="prop-val prop-mode">${modeText}</span>
        </div>
        <div class="widget-net-prop-item">
          <span class="prop-label">Speed:</span>
          <span class="prop-val prop-speed">⚡ ${escapeHtml(speedVal)}</span>
        </div>
      </div>
    </div>`;
}

export function bindAdapterCopyButton(status: any, adapterName: string): void {
  refreshIcons();
  document.getElementById("btn-widget-copy-adapter")?.addEventListener("click", () => {
    const text = formatAdapterCopyText(status, adapterName);
    navigator.clipboard.writeText(text);
    const btn = document.getElementById("btn-widget-copy-adapter");
    const span = btn?.querySelector("span");
    if (span) {
      const orig = span.textContent;
      span.textContent = "Kopiert!";
      setTimeout(() => {
        span.textContent = orig;
      }, 1500);
    }
  });
}
