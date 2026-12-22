/**
 * @file renderer.ts - Software Inventory Table Row & Context Menu Renderer
 */

import { createIcons, icons } from "lucide";
import type { SoftwareInfo } from "../../types";
import { escapeHtml } from "../../utils/html";
import { filterSoftwareList, sortSoftwareList, calculateContextMenuPosition } from "./sorter";
import { getAllSoftware, getTbody } from "./loader";

let selectedSoftware: SoftwareInfo | null = null;

function refreshIcons() {
  createIcons({ icons });
}

export function getSelectedSoftware(): SoftwareInfo | null {
  return selectedSoftware;
}

export function setSelectedSoftware(sw: SoftwareInfo | null): void {
  selectedSoftware = sw;
}

export function renderSoftwareList(sortCol: string = "name", sortAsc: boolean = true): void {
  const tbody = getTbody();
  if (!tbody) return;

  const query = (document.getElementById("software-search") as HTMLInputElement)?.value || "";
  const allSoftware = getAllSoftware();
  const filtered = filterSoftwareList(allSoftware, query);
  const sorted = sortSoftwareList(filtered, sortCol, sortAsc);

  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:30px; color:var(--text-muted);">Keine Software gefunden.</td></tr>`;
    return;
  }

  tbody.innerHTML = sorted
    .map(
      (sw) => `
    <tr class="software-row" data-name="${escapeHtml(sw.name)}" data-publisher="${escapeHtml(sw.publisher || "")}">
      <td style="font-weight: 500;">${escapeHtml(sw.name)}</td>
      <td style="color: var(--text-muted);">${escapeHtml(sw.publisher || "—")}</td>
      <td style="color: var(--text-muted);">${escapeHtml(sw.version || "—")}</td>
      <td style="color: var(--text-muted); text-align: right;">${escapeHtml(sw.size || "—")}</td>
    </tr>
  `
    )
    .join("");

  refreshIcons();

  tbody.querySelectorAll(".software-row").forEach((row, index) => {
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      selectedSoftware = sorted[index];
      showContextMenu(e as MouseEvent);
    });
  });
}

export function showContextMenu(e: MouseEvent): void {
  const ctx = document.getElementById("software-context-menu");
  if (!ctx) return;

  const pos = calculateContextMenuPosition(
    e.clientX,
    e.clientY,
    window.innerWidth,
    window.innerHeight,
    180,
    80
  );

  ctx.style.left = `${pos.x}px`;
  ctx.style.top = `${pos.y}px`;
  ctx.classList.remove("hidden");
}
