/**
 * @file tableRenderer.ts - Disk Storage Table & Breadcrumbs Renderer
 */

import { escapeHtml } from "../../utils/html";
import { createIcons, icons } from "lucide";
import { formatBytes } from "../../utils/formatters";
import { getDiskSize, getSizeTooltip } from "./diskSize";

function refreshIcons() {
  createIcons({ icons });
}

export function renderTopFiles(
  topFiles: { path: string; name: string; size: number; allocated_size?: number }[] | undefined,
  onOpenExplorer: (path: string) => void
): void {
  const container = document.getElementById("top-files-list");
  if (!container) return;
  if (!topFiles || topFiles.length === 0) {
    container.innerHTML = `<div class="empty-state-small"><p>Keine großen Dateien gefunden.</p></div>`;
    return;
  }

  container.innerHTML = topFiles
    .map(
      (file) => `
    <div class="top-file-item" style="display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; border-bottom: 1px solid rgba(255,255,255,0.04);">
      <div style="display: flex; flex-direction: column; overflow: hidden; margin-right: 8px;">
        <span style="font-size: 12px; font-weight: 600; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${escapeHtml(file.name)}</span>
        <span style="font-size: 10px; color: var(--text-muted); text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${escapeHtml(file.path)}</span>
      </div>
      <div style="display: flex; align-items: center; gap: 8px;">
        <span style="font-size: 11px; font-weight: 700; color: var(--accent); white-space: nowrap;" title="${escapeHtml(getSizeTooltip(file))}">${formatBytes(getDiskSize(file))}</span>
        <button class="btn btn-secondary btn-small open-top-file-btn" data-file-path="${escapeHtml(file.path)}" title="Im Explorer anzeigen">
          <i data-lucide="external-link" style="width: 12px; height: 12px;"></i>
        </button>
      </div>
    </div>
  `
    )
    .join("");

  refreshIcons();

  container.querySelectorAll(".open-top-file-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const filePath = btn.getAttribute("data-file-path");
      if (filePath) onOpenExplorer(filePath);
    });
  });
}
