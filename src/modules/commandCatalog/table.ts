/**
 * @file table.ts - Command Catalog Table Filter & Rendering
 */

import { escapeHtml } from "../../utils/html";
import { CatalogEntry, categoryDisplayNames } from "./types";

export function filterCatalogEntries(
  catalog: CatalogEntry[],
  activeCategory: string,
  searchQuery: string,
  expertMode: boolean
): CatalogEntry[] {
  return catalog.filter((e) => {
    if (e.expert_only && !expertMode) return false;
    if (activeCategory !== "All" && e.category !== activeCategory) return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase().trim();
      const matchName = e.name.toLowerCase().includes(q);
      const matchDesc = e.short_description.toLowerCase().includes(q);
      const matchCmd = e.command.toLowerCase().includes(q);
      const catName = (categoryDisplayNames[e.category] || "").toLowerCase();
      const matchCat = catName.includes(q);

      if (!matchName && !matchDesc && !matchCmd && !matchCat) return false;
    }

    return true;
  });
}

export function renderCommandsTable(
  tableBody: HTMLElement,
  filtered: CatalogEntry[],
  selectedId: string | null,
  onEntrySelect: (entry: CatalogEntry) => void
): void {
  if (filtered.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: var(--text-muted); padding: 20px;">Keine Befehle gefunden.</td></tr>`;
    return;
  }

  let html = "";
  filtered.forEach((e) => {
    let riskClass = "risk-low";
    let riskText = "Niedrig";
    if (e.risk === "Medium") {
      riskClass = "risk-med";
      riskText = "Mittel";
    } else if (e.risk === "High") {
      riskClass = "risk-high";
      riskText = "Hoch";
    }

    const selectedClass = selectedId === e.id ? "selected" : "";
    const adminShield = e.requires_admin ? "🛡️ " : "";

    html += `
      <tr class="maint-row ${selectedClass}" data-id="${escapeHtml(e.id)}">
        <td style="font-weight: 500;">${adminShield}${escapeHtml(e.name)}</td>
        <td><span class="risk-badge ${riskClass}">${riskText}</span></td>
        <td style="color: var(--text-secondary);">${escapeHtml(e.estimated_duration)}</td>
      </tr>
    `;
  });

  tableBody.innerHTML = html;

  const rows = tableBody.querySelectorAll(".maint-row");
  rows.forEach((row) => {
    row.addEventListener("click", () => {
      const id = row.getAttribute("data-id") || "";
      const entry = filtered.find((item) => item.id === id);
      if (entry) {
        onEntrySelect(entry);
      }
    });
  });
}
