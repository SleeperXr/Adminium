/**
 * @file rowRenderer.ts - System View Row & Copy Formatting Helpers
 */

import { createIcons, icons } from "lucide";
import { escapeHtml } from "../../utils/html";
import { showStatusMsg } from "../../utils/status";

function refreshIcons() {
  createIcons({ icons });
}

export function getRamColor(ramPct: number): string {
  if (typeof ramPct !== "number" || isNaN(ramPct)) return "var(--success)";
  if (ramPct > 85) return "var(--error)";
  if (ramPct > 70) return "var(--warning)";
  return "var(--success)";
}

export function cleanStatusTextValue(text: string, prefix: string): string {
  if (!text) return "";
  return text.replace(prefix, "").trim();
}

export function renderRow(
  label: string,
  value: string,
  copyable = true,
  highlight = false,
  customId = ""
): string {
  const highlightClass = highlight ? "highlight-value" : "";
  const idAttr = customId ? `id="${customId}"` : "";
  if (!copyable) {
    return `
      <div class="info-row">
        <span class="row-label">${escapeHtml(label)}</span>
        <span class="row-value ${highlightClass}" ${idAttr}>${escapeHtml(value)}</span>
      </div>
    `;
  }
  const targetId = customId || `val-${Math.random().toString(36).substr(2, 9)}`;
  return `
    <div class="info-row">
      <span class="row-label">${escapeHtml(label)}</span>
      <div class="row-value-wrapper">
        <span class="row-value ${highlightClass}" id="${targetId}">${escapeHtml(value)}</span>
        <button class="copy-btn" data-copy-target="${targetId}" title="Wert kopieren"><i data-lucide="copy"></i></button>
      </div>
    </div>
  `;
}

export function setupCopyListeners(container: HTMLElement): void {
  container.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-copy-target");
      if (targetId) {
        const valEl = document.getElementById(targetId);
        if (valEl) {
          navigator.clipboard.writeText(valEl.textContent || "");
          showStatusMsg("Wert in die Zwischenablage kopiert!");
        }
      }
    });
  });
  refreshIcons();
}

let footerCopyBound = false;

/** Runs on every load of the system view, but the footer elements stay the same. */
export function setupFooterCopyListeners(): void {
  if (footerCopyBound) return;
  footerCopyBound = true;

  document.getElementById("status-admin")?.addEventListener("click", () => {
    const text = document.getElementById("status-admin")?.textContent || "";
    const cleanVal = cleanStatusTextValue(text, "System: ");
    navigator.clipboard.writeText(cleanVal);
    showStatusMsg(`Admin-Status kopiert: ${cleanVal}`);
  });

  document.getElementById("status-ip")?.addEventListener("click", () => {
    const text = document.getElementById("status-ip")?.textContent || "";
    const cleanVal = cleanStatusTextValue(text, "📡 ");
    navigator.clipboard.writeText(cleanVal);
    showStatusMsg(`IP kopiert: ${cleanVal}`);
  });

  document.getElementById("status-host")?.addEventListener("click", () => {
    const text = document.getElementById("status-host")?.textContent || "";
    const cleanVal = cleanStatusTextValue(text, "🖥️ ");
    navigator.clipboard.writeText(cleanVal);
    showStatusMsg(`Hostname kopiert: ${cleanVal}`);
  });

  document.getElementById("status-serial")?.addEventListener("click", () => {
    const text = document.getElementById("status-serial")?.textContent || "";
    const cleanVal = cleanStatusTextValue(text, "🔢 ");
    navigator.clipboard.writeText(cleanVal);
    showStatusMsg(`Seriennummer kopiert: ${cleanVal}`);
  });
}
