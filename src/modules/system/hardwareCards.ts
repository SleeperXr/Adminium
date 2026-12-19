/**
 * @file hardwareCards.ts - Core Hardware Display Cards (OS, CPU, Memory, GPU, Network)
 */

import { createIcons, icons } from "lucide";
import { getRamColor, renderRow, setupCopyListeners } from "./rowRenderer";
import { getPublicIp } from "../publicIp";
import { escapeHtml } from "../../utils/html";

function refreshIcons() {
  createIcons({ icons });
}

export function renderOSCard(info: any): void {
  const body = document.getElementById("os-card-body");
  if (!body) return;
  let html = "";
  html += renderRow("Name:", info.os_name);
  html += renderRow("Version:", `${info.os_version} (Build ${info.os_build})`);
  html += renderRow("BIOS Modus:", info.boot_mode);
  html += renderRow("Seriennummer:", info.bios_serial);
  html += renderRow("Hostname:", info.hostname);
  html += renderRow("Domain:", info.domain);
  html += renderRow("Benutzer:", info.username);
  html += renderRow("Uptime:", info.uptime, false, false);
  body.innerHTML = html;
  refreshIcons();
  setupCopyListeners(body);
}

export function renderCPUCard(info: any): void {
  const body = document.getElementById("cpu-card-body");
  if (!body) return;
  let html = "";
  html += renderRow("Name:", info.cpu_name);
  html += renderRow("Kerne (phys/log):", `${info.physical_cores}/${info.logical_cores}`);
  html += `
    <div class="info-row">
      <span class="row-label">Auslastung:</span>
      <div class="row-value-wrapper">
        <span class="row-value highlight-value" id="cpu-usage-val">0%</span>
      </div>
    </div>
  `;
  body.innerHTML = html;
  setupCopyListeners(body);
}

export function renderMemoryCard(info: any): void {
  const body = document.getElementById("memory-card-body");
  if (!body) return;
  let html = "";
  html += renderRow("Gesamt:", info.ram_total);
  html += renderRow("Verfügbar:", info.ram_available);

  const ramPct = info.ram_usage_pct;
  const ramColor = getRamColor(ramPct);

  html += `
    <div class="info-row" style="margin-bottom: 2px;">
      <span class="row-label">Auslastung:</span>
      <div class="row-value-wrapper">
        <span class="row-value highlight-value" id="ram-usage-val">${ramPct}%</span>
      </div>
    </div>
    <div class="memory-progress-wrapper">
      <div class="memory-progress-bg">
        <div class="memory-progress-fill" style="width: ${ramPct}%; background-color: ${ramColor};"></div>
      </div>
    </div>
  `;
  body.innerHTML = html;
  setupCopyListeners(body);
}

export function renderGPUCard(info: any): void {
  const body = document.getElementById("gpu-card-body");
  if (!body) return;
  if (!info.gpus || info.gpus.length === 0) {
    body.innerHTML = `<div class="empty-state-small"><p>Keine Grafikkarte erkannt.</p></div>`;
    return;
  }
  let html = "";
  info.gpus.forEach((gpu: any, i: number) => {
    const prefix = info.gpus.length > 1 ? `GPU ${i + 1} ` : "";
    html += renderRow(`${prefix}Modell:`, gpu.name, true);
    html += renderRow(`${prefix}Treiber:`, gpu.driver);
    html += renderRow(`${prefix}Speicher:`, gpu.memory);
    html += `
      <div class="info-row">
        <span class="row-label">${prefix}Auslastung:</span>
        <div class="row-value-wrapper">
          <span class="row-value highlight-value" id="gpu-usage-val-${i}">N/A</span>
        </div>
      </div>
      <div class="info-row">
        <span class="row-label">${prefix}Temp:</span>
        <div class="row-value-wrapper">
          <span class="row-value highlight-value" id="gpu-temp-val-${i}">N/A</span>
        </div>
      </div>
    `;
  });
  body.innerHTML = html;
  setupCopyListeners(body);
}

export function renderNetworkCard(info: any): void {
  const body = document.getElementById("network-card-body");
  if (!body) return;
  let html = "";
  html += renderRow(
    "Öffentliche IP:",
    escapeHtml(getPublicIp()) || "Lade...",
    true,
    true,
    "public-ip-val"
  );
  html += renderRow("Standard Gateway:", info.gateway);
  html += renderRow("DNS Server:", info.dns_server);

  html += `<div class="info-row header-row"><span>Netzwerkadapter</span><span>(${info.adapters.length} gefunden)</span></div>`;

  info.adapters.forEach((adapter: any, i: number) => {
    const detailId = `adapter-detail-${i}`;
    html += `
      <div class="network-adapter-row" data-adapter-idx="${i}">
        <div class="info-row" style="cursor: pointer; border-bottom: 1px solid rgba(43, 58, 82,0.15)">
          <span class="row-label" style="padding-left: 10px;">  ${adapter.name.substring(0, 25)}${adapter.name.length > 25 ? ".." : ""}:</span>
          <div class="row-value-wrapper">
            <span class="row-value highlight-value">${adapter.ipv4}</span>
            <i data-lucide="chevron-down" style="width: 14px; height: 14px; color: var(--text-muted);"></i>
          </div>
        </div>
        <div id="${detailId}" class="expandable-drawer collapsed" style="padding: 0 10px 5px 20px; font-size: 11px; border-bottom: 1px solid rgba(43, 58, 82,0.15)">
          ${renderRow("Status:", adapter.ipv4 ? "Aktiv" : "Inaktiv")}
          ${renderRow("Port Speed:", adapter.speed > 0 ? `${adapter.speed} Mbit/s` : "Unbekannt")}
          ${renderRow("Subnetzmaske:", adapter.netmask)}
          ${renderRow("IPv6 Adresse:", adapter.ipv6 || "N/A")}
          ${renderRow("MAC Adresse:", adapter.mac)}
        </div>
      </div>
    `;
  });
  body.innerHTML = html;
  refreshIcons();
  setupCopyListeners(body);

  body.querySelectorAll(".network-adapter-row").forEach((el) => {
    el.querySelector(".info-row")?.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest(".copy-btn")) return;
      const drawer = el.querySelector(".expandable-drawer") as HTMLElement;
      const icon = el.querySelector(".info-row i") as HTMLElement;
      const isCollapsed = drawer.classList.toggle("collapsed");
      if (icon) {
        icon.style.transform = isCollapsed ? "rotate(0deg)" : "rotate(180deg)";
        icon.style.transition = "transform var(--dur-base) var(--ease-out)";
      }
    });
    setupCopyListeners(el as HTMLElement);
  });
}
