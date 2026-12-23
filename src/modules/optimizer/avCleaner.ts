/**
 * @file avCleaner.ts - WMI Antivirus Orphan Entry Cleaner Submodule
 */

import { invoke } from "@tauri-apps/api/core";
import { escapeHtml } from "../../utils/html";

export interface AvProduct {
  name: string;
  guid: string;
  status: string;
}

/**
 * Turns a WMI instance GUID into a safe element id. The GUID comes from the
 * SecurityCenter2 namespace, where any program can register itself as an
 * antivirus product, so it is kept to letters and digits: stripping only
 * `{}-` left quotes in place, and the id attribute could be broken out of.
 */
export function sanitizeGuidForId(guid: string): string {
  if (!guid) return "";
  return guid.replace(/[^A-Za-z0-9]/g, "");
}

export function buildAvProductRowHtml(prod: AvProduct): string {
  const badgeClass = prod.status === "Aktiv" ? "status-badge success" : "status-badge warning";
  const cleanId = sanitizeGuidForId(prod.guid);

  return `
    <div style="display: flex; flex-direction: column; gap: 3px;">
      <strong style="font-size: 13px;">${escapeHtml(prod.name)}</strong>
      <span style="font-size: 10px; color: var(--text-secondary); font-family: monospace;">${escapeHtml(prod.guid)}</span>
    </div>
    <div style="display: flex; align-items: center; gap: 12px;">
      <span class="${badgeClass}">${escapeHtml(prod.status)}</span>
      <button id="av-cleaner-btn-remove-${cleanId}" class="btn btn-danger btn-small">Löschen</button>
    </div>
  `;
}

export function openAvCleanerModal(): void {
  const modal = document.getElementById("av-cleaner-modal");
  if (modal) modal.classList.remove("hidden");
  loadWmiAvs();
}

export function closeAvCleanerModal(): void {
  const modal = document.getElementById("av-cleaner-modal");
  if (modal) modal.classList.add("hidden");
}

export async function loadWmiAvs(): Promise<void> {
  const container = document.getElementById("av-cleaner-list");
  if (!container) return;

  container.innerHTML = `<div class="empty-state-small"><p>Lade WMI Antivirus Produkte...</p></div>`;

  try {
    const list = await invoke<AvProduct[]>("list_wmi_avs");
    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state-small"><p>Keine Registrierungen im WMI SecurityCenter2 gefunden.</p></div>`;
      return;
    }

    container.innerHTML = "";
    list.forEach((prod) => {
      const row = document.createElement("div");
      row.className = "card-row";
      row.style.display = "flex";
      row.style.justifyContent = "space-between";
      row.style.alignItems = "center";
      row.style.padding = "10px 14px";
      row.style.background = "rgba(255, 255, 255, 0.02)";
      row.style.border = "1px solid var(--border)";
      row.style.borderRadius = "6px";
      row.innerHTML = buildAvProductRowHtml(prod);

      container.appendChild(row);

      const cleanId = sanitizeGuidForId(prod.guid);
      const removeBtn = document.getElementById(`av-cleaner-btn-remove-${cleanId}`);
      removeBtn?.addEventListener("click", () => removeWmiAv(prod));
    });
  } catch (err) {
    container.innerHTML = `<div class="empty-state-small"><p class="text-error">Fehler beim Laden: ${escapeHtml(err)}</p></div>`;
  }
}

export async function removeWmiAv(prod: { name: string; guid: string }): Promise<void> {
  if (
    !confirm(`Soll der WMI-Eintrag für "${prod.name}" (${prod.guid}) wirklich entfernt werden?`)
  ) {
    return;
  }

  try {
    await invoke("remove_wmi_av", { guid: prod.guid });
    loadWmiAvs();
  } catch (err) {
    alert(`Fehler beim Entfernen: ${err}`);
  }
}
