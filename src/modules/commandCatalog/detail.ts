/**
 * @file detail.ts - Command Catalog Detail Card Renderer
 */

import { escapeHtml } from "../../utils/html";
import { createIcons, icons } from "lucide";
import { CatalogEntry, categoryDisplayNames } from "./types";

export function renderDetailPanel(
  detailPanel: HTMLElement,
  entry: CatalogEntry | null,
  isMaintRunning: boolean,
  onExecute: (entry: CatalogEntry) => void
): void {
  if (!entry) {
    detailPanel.innerHTML = `
      <div style="text-align: center; color: var(--text-muted); margin-top: 80px; display: flex; flex-direction: column; align-items: center; gap: 10px;">
        <i data-lucide="info" style="width: 48px; height: 48px; stroke-width: 1.5;"></i>
        <p style="font-size: 13px; margin: 0;">Wähle einen Befehl aus der Liste aus, um Details anzuzeigen.</p>
      </div>
    `;
    createIcons({ icons });
    return;
  }

  let riskClass = "risk-low";
  let riskText = "Niedrig";
  if (entry.risk === "Medium") {
    riskClass = "risk-med";
    riskText = "Mittel";
  } else if (entry.risk === "High") {
    riskClass = "risk-high";
    riskText = "Hoch";
  }

  const categoryName = categoryDisplayNames[entry.category] || entry.category;
  const adminText = entry.requires_admin
    ? `<span style="color: #e74c3c; font-weight: 600;">🛡️ Ja (Admin)</span>`
    : `<span style="color: #2ecc71; font-weight: 600;">Nein</span>`;

  const execBtnText = isMaintRunning
    ? "Wird ausgeführt..."
    : entry.execution_mode === "CopyOnly"
      ? "In Zwischenablage kopieren"
      : "Befehl ausführen";
  const execBtnDisabled = isMaintRunning ? "disabled" : "";

  detailPanel.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 14px;">
      <div>
        <span style="font-size: 11px; text-transform: uppercase; color: var(--accent); font-weight: 600;">${escapeHtml(categoryName)}</span>
        <h3 style="margin: 4px 0 0 0; font-size: 18px; color: var(--text-primary); font-weight: 700;">${escapeHtml(entry.name)}</h3>
        <p style="margin: 8px 0 0 0; font-size: 13px; color: var(--text-secondary); line-height: 1.4;">${escapeHtml(entry.short_description)}</p>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; background: rgba(0,0,0,0.15); padding: 10px; border-radius: 6px; border: 1px solid var(--border); font-size: 12px;">
        <div><strong>Risiko:</strong> <span class="risk-badge ${riskClass}" style="padding: 1px 6px; font-size: 10px; vertical-align: middle;">${riskText}</span></div>
        <div><strong>Dauer:</strong> <span style="color: var(--text-primary);">${escapeHtml(entry.estimated_duration)}</span></div>
        <div style="grid-column: span 2; margin-top: 4px;"><strong>Adminrechte benötigt:</strong> ${adminText}</div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary);">Befehlszeile:</span>
        <div style="background: var(--bg-dark); padding: 8px 12px; border-radius: 4px; font-family: monospace; font-size: 11px; border: 1px solid var(--border); overflow-x: auto; position: relative;">
          <code>${escapeHtml(entry.command)}</code>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 10px; font-size: 12px; border-top: 1px solid var(--border); padding-top: 12px;">
        <div><strong>Zweck:</strong> <span style="color: var(--text-secondary);">${escapeHtml(entry.purpose)}</span></div>
        <div><strong>Typischer Einsatzfall:</strong> <span style="color: var(--text-secondary);">${escapeHtml(entry.use_case)}</span></div>
        <div><strong>Ausgabe-Einordnung:</strong> <span style="color: var(--text-secondary);">${escapeHtml(entry.output_hint)}</span></div>
        <div><strong>Einschränkungen/Grenzen:</strong> <span style="color: var(--text-secondary);">${escapeHtml(entry.limitations)}</span></div>
        <div><strong>Nächster Schritt:</strong> <span style="color: var(--text-secondary);">${escapeHtml(entry.next_step)}</span></div>
      </div>

      <div style="margin-top: 10px;">
        <button id="maint-btn-execute" class="btn btn-accent" style="width: 100%; justify-content: center; display: flex; align-items: center; gap: 8px;" ${execBtnDisabled}>
          <i data-lucide="${entry.execution_mode === "CopyOnly" ? "copy" : "play"}" style="width: 16px; height: 16px;"></i>
          <span>${execBtnText}</span>
        </button>
      </div>
    </div>
  `;

  createIcons({ icons });

  const execBtn = document.getElementById("maint-btn-execute");
  if (execBtn) {
    execBtn.addEventListener("click", () => onExecute(entry));
  }
}
