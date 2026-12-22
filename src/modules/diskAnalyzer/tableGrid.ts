/**
 * @file tableGrid.ts - Disk Storage Table Grid, Context Menu & Visual Drives Grid
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { formatBytes, getSizeClass, formatModified } from "../../utils/formatters";
import type { ScanNode } from "../../types";
import { getDiskSize, getSizeTooltip } from "./diskSize";
import {
  getCurrentNode,
  getHistoryStack,
  navigateInto,
  navigateUp,
  navigateToPath,
  updateBreadcrumbs,
} from "./navigationTree";
import { getSelectedDriveInfo, getAllDrives, loadDrives, startScan } from "./scannerControls";

let currentSortColumn = "size";
let currentSortAsc = false;
let contextNode: ScanNode | null = null;

function refreshIcons() {
  createIcons({ icons });
}

export function openInExplorer(path: string, isDir: boolean): void {
  invoke("open_in_explorer", { path, isDir }).catch((err) =>
    console.error("Failed to open in explorer:", err)
  );
}

/**
 * Opens the row context menu (`#context-menu` in index.html) at the cursor,
 * kept inside the window near its right and bottom edges.
 */
export function showContextMenu(e: MouseEvent, node: ScanNode): void {
  e.preventDefault();
  contextNode = node;
  const ctxMenu = document.getElementById("context-menu");
  if (!ctxMenu) return;

  ctxMenu.classList.remove("hidden");
  const x = Math.min(e.clientX, window.innerWidth - ctxMenu.offsetWidth - 8);
  const y = Math.min(e.clientY, window.innerHeight - ctxMenu.offsetHeight - 8);
  ctxMenu.style.left = `${Math.max(0, x)}px`;
  ctxMenu.style.top = `${Math.max(0, y)}px`;
}

/**
 * Binds the two entries of the row context menu. The ids must match the
 * markup in index.html; tableGrid.test.ts loads it to keep both in step.
 */
export function setupContextMenu(): void {
  const ctxMenu = document.getElementById("context-menu");
  if (!ctxMenu) return;

  document.addEventListener("click", (e) => {
    if (!ctxMenu.contains(e.target as Node)) {
      ctxMenu.classList.add("hidden");
    }
  });

  // Folders open in Explorer, files are selected in theirs.
  document.getElementById("ctx-open-explorer")?.addEventListener("click", () => {
    if (contextNode) {
      openInExplorer(contextNode.path, contextNode.is_dir);
    }
    ctxMenu.classList.add("hidden");
  });

  document.getElementById("ctx-copy-path")?.addEventListener("click", () => {
    if (contextNode) {
      navigator.clipboard.writeText(contextNode.path);
    }
    ctxMenu.classList.add("hidden");
  });
}

export function setupSorting(): void {
  const headers = document.querySelectorAll("#scan-table th.sortable");
  headers.forEach((header) => {
    header.addEventListener("click", () => {
      const col = (header as HTMLElement).dataset.sort;
      if (!col) return;

      if (currentSortColumn === col) {
        currentSortAsc = !currentSortAsc;
      } else {
        currentSortColumn = col;
        currentSortAsc = col === "name";
      }

      headers.forEach((h) => h.classList.remove("asc", "desc"));
      header.classList.add(currentSortAsc ? "asc" : "desc");
      renderTable();
    });
  });

  // The table starts sorted by size, largest first.
  document.querySelector('#scan-table th[data-sort="size"]')?.classList.add("desc");
}

function getSortComparisonValue(node: ScanNode, sortCol: string): string | number {
  switch (sortCol) {
    case "name":
      return node.name.toLowerCase();
    case "pct":
    case "size":
      return getDiskSize(node);
    case "files":
      return node.is_dir ? node.item_count || 0 : 0;
    case "folders":
      return node.is_dir ? node.dir_count || 0 : 0;
    case "modified":
      return node.mtime;
    default:
      return getDiskSize(node);
  }
}

function sortScanChildren(children: ScanNode[], sortCol: string, sortAsc: boolean): ScanNode[] {
  return [...children].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;

    const valA = getSortComparisonValue(a, sortCol);
    const valB = getSortComparisonValue(b, sortCol);

    if (valA < valB) return sortAsc ? -1 : 1;
    if (valA > valB) return sortAsc ? 1 : -1;
    return 0;
  });
}

function createScanNodeRow(
  child: ScanNode,
  pctText: string,
  withContextMenu: boolean
): HTMLTableRowElement {
  const tr = document.createElement("tr");
  const childSize = getDiskSize(child);
  const sizeClass = getSizeClass(childSize);
  if (sizeClass) tr.className = sizeClass;

  if (child.is_dir) {
    tr.classList.add("directory");
    tr.addEventListener("dblclick", () => navigateInto(child, renderTable));
  }

  if (withContextMenu) {
    tr.addEventListener("contextmenu", (e) => {
      showContextMenu(e, child);
    });
  }

  const filesCount = child.is_dir && child.item_count ? child.item_count.toLocaleString() : "";
  const foldersCount = child.is_dir && child.dir_count ? child.dir_count.toLocaleString() : "";
  const icon = child.is_dir ? "folder" : "file";
  const iconClass = child.is_dir ? "node-icon-dir" : "node-icon-file";

  tr.innerHTML = `
    <td><div class="node-name-wrapper">
      <span class="node-icon ${iconClass}"><i data-lucide="${icon}"></i></span>
      <span>${escapeHtml(child.name)}</span>
    </div></td>
    <td>${pctText}</td>
    <td title="${escapeHtml(getSizeTooltip(child))}">${childSize > 0 ? formatBytes(childSize) : ""}</td>
    <td>${filesCount}</td>
    <td>${foldersCount}</td>
    <td>${formatModified(child.mtime)}</td>
  `;
  return tr;
}

function createParentDirectoryRow(): HTMLTableRowElement {
  const tr = document.createElement("tr");
  tr.className = "directory parent-directory";
  tr.addEventListener("dblclick", () => navigateUp(renderTable));
  tr.innerHTML = `
    <td><div class="node-name-wrapper">
      <span class="node-icon node-icon-dir"><i data-lucide="folder-up"></i></span>
      <span>..</span>
    </div></td>
    <td></td>
    <td></td>
    <td></td>
    <td></td>
    <td></td>
  `;
  return tr;
}

export function onSearch(): void {
  const searchInput = document.getElementById("search-input") as HTMLInputElement | null;
  const currentNode = getCurrentNode();
  if (!searchInput || !currentNode) return;
  const query = searchInput.value.trim().toLowerCase();
  if (!query) {
    renderTable();
    return;
  }

  const tableBody = document.getElementById("table-body");
  if (!tableBody) return;

  const matches = currentNode.children.filter(
    (child) => child.name.toLowerCase().includes(query) || child.path.toLowerCase().includes(query)
  );

  tableBody.innerHTML = "";
  if (matches.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="6" class="empty-state"><p>Keine Treffer für "${escapeHtml(query)}".</p></td></tr>`;
    return;
  }

  for (const child of matches) {
    tableBody.appendChild(createScanNodeRow(child, "", false));
  }
  refreshIcons();
}

export function renderTable(): void {
  const currentNode = getCurrentNode();
  const historyStack = getHistoryStack();
  const backBtn = document.getElementById("back-btn") as HTMLButtonElement | null;
  const tableBody = document.getElementById("table-body");
  const statusFiles = document.getElementById("status-files");
  const statusSize = document.getElementById("status-size");

  if (!currentNode || !tableBody) return;

  if (backBtn) {
    if (historyStack.length > 0) {
      backBtn.removeAttribute("disabled");
    } else {
      backBtn.setAttribute("disabled", "");
    }
  }

  const drive = getSelectedDriveInfo();
  const refSize = drive ? drive.total : getDiskSize(currentNode) || 1;

  const sortedChildren = sortScanChildren(currentNode.children, currentSortColumn, currentSortAsc);

  tableBody.innerHTML = "";

  if (historyStack.length > 0) {
    tableBody.appendChild(createParentDirectoryRow());
  }

  if (sortedChildren.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td colspan="6" class="empty-state" style="padding: 20px 0;">
        <p>Dieser Ordner ist leer.</p>
      </td>
    `;
    tableBody.appendChild(tr);
    refreshIcons();
    return;
  }

  for (const child of sortedChildren) {
    const childSize = getDiskSize(child);
    const pct = refSize > 0 && childSize > 0 ? `${((childSize / refSize) * 100).toFixed(1)}%` : "";
    tableBody.appendChild(createScanNodeRow(child, pct, true));
  }

  if (statusFiles)
    statusFiles.textContent = `${(currentNode.item_count || 0).toLocaleString()} Dateien`;
  if (statusSize) statusSize.textContent = formatBytes(getDiskSize(currentNode));
  updateBreadcrumbs((path) => navigateToPath(path, renderTable));
  refreshIcons();
}

export function renderVisualDrivesGrid(): void {
  const grid = document.getElementById("drives-grid");
  if (!grid) return;

  const allDrives = getAllDrives();
  if (!allDrives || allDrives.length === 0) {
    grid.innerHTML = `<div class="empty-state"><p>Keine Laufwerke gefunden.</p></div>`;
    return;
  }

  let html = "";
  allDrives.forEach((drive) => {
    const used = drive.total - drive.free;
    const pct = drive.total > 0 ? Math.round((used / drive.total) * 100) : 0;

    let barColor = "var(--accent)";
    if (pct > 90) barColor = "var(--danger)";
    else if (pct > 75) barColor = "var(--warning)";

    html += `
      <div class="drive-card" data-path="${escapeHtml(drive.path)}">
        <div class="drive-card-top">
          <div class="drive-card-name">
            <span class="drive-card-icon">💽</span>
            <span class="drive-card-label">Lokaler Datenträger (${escapeHtml(drive.path)})</span>
          </div>
          <span class="drive-card-pct" style="color: ${barColor}">${pct}% belegt</span>
        </div>
        <div class="drive-card-bar">
          <div class="drive-card-bar-fill" style="width: ${pct}%; background: ${barColor}"></div>
        </div>
        <div class="drive-card-stats">
          <span class="drive-card-stats-text">Belegt: ${formatBytes(used)} von ${formatBytes(drive.total)} (Frei: ${formatBytes(drive.free)})</span>
          <button class="drive-card-scan-btn" data-path="${escapeHtml(drive.path)}">Scan starten</button>
        </div>
      </div>
    `;
  });

  grid.innerHTML = html;

  grid.querySelectorAll(".drive-card-scan-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const path = (btn as HTMLElement).dataset.path;
      if (path) {
        const driveSelect = document.getElementById("drive-select") as HTMLSelectElement | null;
        if (driveSelect) driveSelect.value = path;
        toggleView("list");
        startScan();
      }
    });
  });
}

export function toggleView(viewType: string): void {
  const viewListBtn = document.getElementById("view-list-btn");
  const viewVisualBtn = document.getElementById("view-visual-btn");
  const mainSplit = document.querySelector("#disk-view .main-split") as HTMLElement | null;
  const visualView = document.getElementById("visual-view");

  if (viewType === "list") {
    viewListBtn?.classList.add("active");
    viewVisualBtn?.classList.remove("active");
    if (mainSplit) mainSplit.style.display = "flex";
    if (visualView) visualView.classList.add("hidden");
  } else {
    viewVisualBtn?.classList.add("active");
    viewListBtn?.classList.remove("active");
    if (mainSplit) mainSplit.style.display = "none";
    if (visualView) {
      visualView.classList.remove("hidden");
      renderVisualDrivesGrid();
      // Draw the cards at once, then again with the current free space.
      loadDrives().then(renderVisualDrivesGrid);
    }
  }
}
