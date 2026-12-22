/**
 * @file securityCard.ts - Security, BitLocker, AV, TPM & UEFI Status Card Renderer
 */

import { escapeHtml } from "../../utils/html";
import { setupCopyListeners } from "./rowRenderer";

export function renderSecurityCard(sec: any): void {
  const body = document.getElementById("security-card-body");
  if (!body || !sec) return;
  let html = "";

  const entraStr = sec.entra || "Unbekannt";
  const joinBadgeClass = entraStr.includes("Workgroup")
    ? "status-badge info"
    : "status-badge success";
  html += `
    <div class="info-row">
      <span class="row-label">Join Status:</span>
      <div class="row-value-wrapper">
        <span class="${joinBadgeClass}" id="val-sec-join">${escapeHtml(entraStr)}</span>
        <button class="copy-btn" data-copy-target="val-sec-join"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  const avList: any[] = Array.isArray(sec.antivirus) ? sec.antivirus : [];
  html += `<div class="info-row header-row" style="margin-top: 12px; margin-bottom: 6px;"><span>Antivirus-Schutz</span><span>(${avList.length} erkannt)</span></div>`;
  html += `<div class="av-container">`;
  avList.forEach((av: any, i: number) => {
    const avStatus = av?.status || "Inaktiv";
    const avName = av?.name || "Antivirus";
    const avBadgeClass = avStatus === "Aktiv" ? "status-badge success" : "status-badge warning";
    const avId = `val-sec-av-${i}`;
    html += `
      <div class="av-row">
        <span class="av-title" id="${avId}">${escapeHtml(avName)}</span>
        <div class="row-value-wrapper">
          <span class="${avBadgeClass}">${escapeHtml(avStatus)}</span>
          <button class="copy-btn" data-copy-target="${avId}"><i data-lucide="copy"></i></button>
        </div>
      </div>
    `;
  });
  html += `</div>`;

  html += `<div class="info-row header-row" style="margin-top: 12px; margin-bottom: 6px;"><span>System-Sicherheit</span></div>`;

  const fwStr = sec.firewall || "Unbekannt";
  const fwBadgeClass = fwStr === "Aktiv" ? "status-badge success" : "status-badge danger";
  html += `
    <div class="info-row">
      <span class="row-label">Firewall:</span>
      <div class="row-value-wrapper">
        <span class="${fwBadgeClass}" id="val-sec-fw">${escapeHtml(fwStr)}</span>
        <button class="copy-btn" data-copy-target="val-sec-fw"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  const blStr = sec.bitlocker || "Unbekannt";
  let blBadgeClass = "status-badge info";
  if (blStr.includes("Geschützt")) blBadgeClass = "status-badge success";
  else if (blStr.includes("Nicht") || blStr.includes("Unbekannt"))
    blBadgeClass = "status-badge warning";
  else if (blStr.includes("Admin")) blBadgeClass = "status-badge danger";
  html += `
    <div class="info-row">
      <span class="row-label">Verschlüsselung:</span>
      <div class="row-value-wrapper">
        <span class="${blBadgeClass}" id="val-sec-bl">${escapeHtml(blStr)}</span>
        <button class="copy-btn" data-copy-target="val-sec-bl"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  const wuReboot = sec.updates?.reboot;
  const wuText = wuReboot ? "Neustart ausstehend" : "OK";
  const wuBadgeClass = wuReboot ? "status-badge warning" : "status-badge success";
  html += `
    <div class="info-row">
      <span class="row-label">Win Update:</span>
      <div class="row-value-wrapper">
        <span class="${wuBadgeClass}" id="val-sec-wu">${wuText}</span>
        <button class="copy-btn" data-copy-target="val-sec-wu"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  const tpmStatus = sec.tpm?.status || "Unbekannt";
  let tpmBadgeClass = "status-badge danger";
  if (tpmStatus.includes("Bereit")) tpmBadgeClass = "status-badge success";
  else if (tpmStatus.includes("Gefunden") || tpmStatus.includes("Admin benötigt"))
    tpmBadgeClass = "status-badge warning";
  html += `
    <div class="info-row">
      <span class="row-label">TPM Status:</span>
      <div class="row-value-wrapper">
        <span class="${tpmBadgeClass}" id="val-sec-tpm">${escapeHtml(tpmStatus)}</span>
        <button class="copy-btn" data-copy-target="val-sec-tpm"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  const sbText = sec.secureboot ? "Aktiviert" : "Deaktiviert";
  const sbBadgeClass = sec.secureboot ? "status-badge success" : "status-badge danger";
  html += `
    <div class="info-row">
      <span class="row-label">Secure Boot:</span>
      <div class="row-value-wrapper">
        <span class="${sbBadgeClass}" id="val-sec-sb">${sbText}</span>
        <button class="copy-btn" data-copy-target="val-sec-sb"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  const lotusStr = sec.blacklotus || "Unbekannt";
  let blPatchBadgeClass = "status-badge danger";
  if (lotusStr.includes("Gepatcht")) blPatchBadgeClass = "status-badge success";
  else if (lotusStr.includes("Teilweise")) blPatchBadgeClass = "status-badge warning";
  html += `
    <div class="info-row">
      <span class="row-label">UEFI (BlackLotus):</span>
      <div class="row-value-wrapper">
        <span class="${blPatchBadgeClass}" id="val-sec-lotus">${escapeHtml(lotusStr)}</span>
        <button class="copy-btn" data-copy-target="val-sec-lotus"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;

  body.innerHTML = html;
  setupCopyListeners(body);
}
