/**
 * @file diskCards.ts - Storage Drives Cards & SMART Diagnostics Drawers
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { renderRow, setupCopyListeners } from "./rowRenderer";

function refreshIcons() {
  createIcons({ icons });
}

export function populateDiskHoverPopover(disks: any[]): void {
  const list = document.getElementById("db-disk-hover-list");
  if (!list) return;
  if (!disks || disks.length === 0) {
    list.innerHTML = `<div class="db-profile-empty">Keine Laufwerke erkannt</div>`;
    return;
  }

  list.innerHTML = disks
    .map((disk) => {
      const percent = disk.percent ?? 0;
      const pctClass = percent > 85 ? "high" : percent > 70 ? "medium" : "low";
      const barColor =
        percent > 85 ? "var(--error)" : percent > 70 ? "var(--warning)" : "var(--success)";

      const totalStr = disk.total || "—";
      const usedStr = disk.used || "—";
      const fsType = disk.fstype || "—";

      return `
        <div class="disk-hover-item">
          <div class="disk-hover-item-header">
            <span class="disk-hover-item-drive">${escapeHtml(disk.drive)}</span>
            <span class="disk-hover-item-pct ${pctClass}">${percent}%</span>
          </div>
          <div class="disk-hover-item-bar">
            <div class="disk-hover-item-bar-fill" style="width: ${percent}%; background-color: ${barColor};"></div>
          </div>
          <div class="disk-hover-item-meta">
            <span>${escapeHtml(usedStr)} / ${escapeHtml(totalStr)}</span>
            <span>${escapeHtml(fsType)}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

export function renderDisksCards(disks: any[]): void {
  const container = document.getElementById("dynamic-disks-container");
  if (!container) return;
  container.innerHTML = "";

  disks.forEach((disk) => {
    const card = document.createElement("div");
    card.className = "card system-card disk-info-card";
    card.id = `disk-card-${disk.drive.replace(":", "")}`;

    let smartText = "Nicht geprüft";
    let smartColorClass = "row-value";
    if (disk.smart_ok === true) {
      smartText = "GUT (OK)";
      smartColorClass = "row-value highlight-value";
    } else if (disk.smart_ok === false) {
      smartText = "WARNUNG";
      smartColorClass = "row-value text-error";
    }

    const percent = disk.percent;
    let diskColor = "var(--success)";
    if (percent > 85) {
      diskColor = "var(--error)";
    } else if (percent > 70) {
      diskColor = "var(--warning)";
    }

    const html = `
      <div class="card-header">
        <i data-lucide="hard-drive"></i>
        <h2>Laufwerk ${escapeHtml(disk.drive)}</h2>
      </div>
      <div class="card-body">
        ${renderRow("Format:", disk.fstype)}
        ${renderRow("Gesamt:", disk.total)}
        ${renderRow("Frei:", disk.free)}
        <div class="info-row" style="margin-bottom: 2px;">
          <span class="row-label">Belegt:</span>
          <div class="row-value-wrapper">
            <span class="row-value highlight-value">${percent}%</span>
          </div>
        </div>
        <div class="memory-progress-wrapper" style="margin-bottom: 8px;">
          <div class="memory-progress-bg">
            <div class="memory-progress-fill" style="width: ${percent}%; background-color: ${diskColor};"></div>
          </div>
        </div>
        <div class="info-row smart-trigger-row" style="cursor: pointer;">
          <span class="row-label">Gesundheit:</span>
          <div class="row-value-wrapper">
            <span class="${smartColorClass}">${smartText}</span>
            <i data-lucide="chevron-down" style="width: 14px; height: 14px; margin-left: 4px; color: var(--text-muted);"></i>
          </div>
        </div>
        <div class="expandable-drawer collapsed smart-drawer">
          <div class="inline-details-section">
            <div class="empty-state-small"><p>Lade SMART details...</p></div>
          </div>
        </div>
      </div>
    `;
    card.innerHTML = html;
    container.appendChild(card);
    setupCopyListeners(card);

    const trigger = card.querySelector(".smart-trigger-row")!;
    const drawer = card.querySelector(".smart-drawer") as HTMLElement;
    const icon = trigger.querySelector("i") as HTMLElement;

    trigger.addEventListener("click", async () => {
      const isCollapsed = drawer.classList.toggle("collapsed");
      if (icon) {
        icon.style.transform = isCollapsed ? "rotate(0deg)" : "rotate(180deg)";
        icon.style.transition = "transform var(--dur-base) var(--ease-out)";
      }
      if (!isCollapsed) {
        const detailSection = drawer.querySelector(".inline-details-section") as HTMLElement;
        try {
          const details: Record<string, string> = await invoke("get_smart_details", {
            drive: disk.drive,
          });
          let detailsHtml = `<div class="smart-model">${escapeHtml(details["Modell"] || "Unbekannt")}</div>`;
          Object.entries(details).forEach(([key, val]) => {
            if (key === "Modell") return;
            let valColor = "var(--text-primary)";
            if (key.includes("fehler") && val !== "0") valColor = "var(--warning)";
            if (key.includes("Wear") && !val.includes("100")) valColor = "var(--warning)";

            detailsHtml += `
              <div class="smart-counter">
                <span class="row-label">${escapeHtml(key)}</span>
                <span style="color: ${valColor}">${escapeHtml(val)}</span>
              </div>
            `;
          });
          detailSection.innerHTML = detailsHtml;
        } catch (err) {
          detailSection.innerHTML = `<div class="empty-state-small"><p class="text-error">Fehler: ${escapeHtml(err)}</p></div>`;
        }
      }
    });
  });
  refreshIcons();
}
