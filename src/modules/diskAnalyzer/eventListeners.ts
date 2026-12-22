/**
 * @file eventListeners.ts - Disk Storage Analyzer Event Listeners & IPC Listeners
 */

import { escapeHtml } from "../../utils/html";
import { listen } from "@tauri-apps/api/event";
import type { ScanResponse } from "../../types";
import { formatBytes } from "../../utils/formatters";
import { getCurrentNode, getRootNode, navigateUp, setRootNode } from "./navigationTree";
import {
  abortScan,
  getScanStartTime,
  loadDrives,
  resetScanState,
  startScan,
  updateCapacityBar,
} from "./scannerControls";
import {
  onSearch,
  openInExplorer,
  renderTable,
  setupContextMenu,
  setupSorting,
  toggleView,
} from "./tableGrid";
import { renderTopFiles } from "./tableRenderer";
import { getDiskSize } from "./diskSize";

/** The (i) next to "Scan-Methode" toggles its popover; a click elsewhere closes it. */
export function setupScanMethodInfoPopover(): void {
  const icon = document.getElementById("scan-method-info-icon");
  const popover = document.getElementById("scan-method-popover");
  if (!icon || !popover || icon.dataset.bound === "true") return;
  icon.dataset.bound = "true";

  icon.addEventListener("click", (e) => {
    e.stopPropagation();
    popover.classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    const target = e.target as Node;
    if (!popover.contains(target) && !icon.contains(target)) {
      popover.classList.add("hidden");
    }
  });
}

/** Copy and Explorer buttons next to "Aktueller Pfad" act on the folder shown in the table. */
export function setupPathBarButtons(): void {
  document.getElementById("btn-path-copy")?.addEventListener("click", () => {
    const node = getCurrentNode();
    if (node) navigator.clipboard.writeText(node.path);
  });
  document.getElementById("btn-path-explorer")?.addEventListener("click", () => {
    const node = getCurrentNode();
    if (node) openInExplorer(node.path, true);
  });
}

export function setupDiskAnalyzerEventListeners(): void {
  const driveSelect = document.getElementById("drive-select") as HTMLSelectElement | null;
  const startScanBtn = document.getElementById("start-scan-btn") as HTMLButtonElement | null;
  const abortScanBtn = document.getElementById("abort-scan-btn") as HTMLButtonElement | null;
  const searchInput = document.getElementById("search-input") as HTMLInputElement | null;
  const viewListBtn = document.getElementById("view-list-btn") as HTMLButtonElement | null;
  const viewVisualBtn = document.getElementById("view-visual-btn") as HTMLButtonElement | null;
  const backBtn = document.getElementById("back-btn") as HTMLButtonElement | null;

  startScanBtn?.addEventListener("click", startScan);
  abortScanBtn?.addEventListener("click", abortScan);
  backBtn?.addEventListener("click", () => navigateUp(renderTable));
  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") onSearch();
  });
  driveSelect?.addEventListener("change", updateCapacityBar);
  viewListBtn?.addEventListener("click", () => toggleView("list"));
  viewVisualBtn?.addEventListener("click", () => toggleView("visual"));

  setupScanMethodInfoPopover();
  setupPathBarButtons();
  setupSorting();
  setupContextMenu();
  loadDrives();

  listen<number>("scan-progress", (event) => {
    const count = event.payload;
    const progressStatus = document.getElementById("progress-status");
    if (progressStatus) {
      progressStatus.textContent = `Bereits ${count.toLocaleString()} Objekte eingelesen...`;
    }
  });

  listen<ScanResponse>("scan-finished", (event) => {
    const response = event.payload;
    setRootNode(response.root);

    const progressCard = document.getElementById("progress-card");
    const statusIndicator = document.getElementById("status-indicator");
    const statusText = document.getElementById("status-text");

    if (progressCard) progressCard.classList.add("hidden");
    if (statusIndicator) statusIndicator.className = "status-indicator ready";

    const dt = ((performance.now() - getScanStartTime()) / 1000).toFixed(2);
    const rootNode = getRootNode();

    if (rootNode && statusText) {
      statusText.textContent = `Fertig: ${(rootNode.item_count || 0).toLocaleString()} Objekte | ${formatBytes(getDiskSize(rootNode))} in ${dt}s`;
      renderTable();
      updateCapacityBar();
      renderTopFiles(response.top_files, (path) => openInExplorer(path, false));
    }

    resetScanState();
    // Files may have been deleted since the drives were last read.
    loadDrives();
  });

  listen<string>("scan-failed", (event) => {
    const errorMsg = event.payload;
    const progressCard = document.getElementById("progress-card");
    const statusIndicator = document.getElementById("status-indicator");
    const statusText = document.getElementById("status-text");
    const tableBody = document.getElementById("table-body");

    if (statusIndicator) statusIndicator.className = "status-indicator ready";
    if (statusText) statusText.textContent = "Scan fehlgeschlagen";
    if (progressCard) progressCard.classList.add("hidden");
    if (tableBody) {
      tableBody.innerHTML = `<tr><td colspan="6" class="empty-state"><p>Fehler: ${escapeHtml(errorMsg)}</p></td></tr>`;
    }

    resetScanState();
  });
}
