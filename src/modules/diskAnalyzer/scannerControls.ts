/**
 * @file scannerControls.ts - Disk Storage Scanner & Drive Capacity Controls
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { formatBytes } from "../../utils/formatters";
import { calculateCapacityPercentages } from "../../utils/capacity";
import type { DriveInfo } from "../../types";
import { getRootNode } from "./navigationTree";
import { getDiskSize } from "./diskSize";

let allDrives: DriveInfo[] = [];
let isScanning = false;
let scanStartTime = 0;

export function getAllDrives(): DriveInfo[] {
  return allDrives;
}

export function setAllDrives(drives: DriveInfo[]): void {
  allDrives = drives;
}

export function getIsScanning(): boolean {
  return isScanning;
}

export function setIsScanning(scanning: boolean): void {
  isScanning = scanning;
}

export function getScanStartTime(): number {
  return scanStartTime;
}

export function setScanStartTime(time: number): void {
  scanStartTime = time;
}

export function getSelectedDriveInfo(): DriveInfo | undefined {
  const driveSelect = document.getElementById("drive-select") as HTMLSelectElement | null;
  if (!driveSelect) return undefined;
  return allDrives.find((d) => d.path === driveSelect.value);
}

export function resolveDriveFreeColor(gbFree: number): string {
  if (gbFree < 5) return "#c0392b";
  if (gbFree < 20) return "#d68910";
  return "#27ae60";
}

function renderEmptyCapacity(
  capacityText: HTMLElement | null,
  capacityBarScanned: HTMLElement | null,
  capacityBarOther: HTMLElement | null
): void {
  if (capacityText) capacityText.textContent = "Laufwerks-Info nicht verfügbar";
  if (capacityBarScanned) capacityBarScanned.style.width = "0%";
  if (capacityBarOther) capacityBarOther.style.width = "0%";
}

export function updateCapacityBar(): void {
  const capacityText = document.getElementById("capacity-text");
  const capacityBarScanned = document.getElementById("capacity-bar-scanned") as HTMLElement | null;
  const capacityBarOther = document.getElementById("capacity-bar-other") as HTMLElement | null;
  const drive = getSelectedDriveInfo();

  if (!drive || drive.total === 0) {
    renderEmptyCapacity(capacityText, capacityBarScanned, capacityBarOther);
    return;
  }

  const root = getRootNode();
  const scanned = root ? getDiskSize(root) : 0;
  const { pScanned, pOther, other } = calculateCapacityPercentages(
    scanned,
    drive.free,
    drive.total
  );

  if (capacityBarScanned) capacityBarScanned.style.width = `${pScanned}%`;
  if (capacityBarOther) {
    capacityBarOther.style.width = `${pOther}%`;
    const gbFree = drive.free / 1024 ** 3;
    capacityBarOther.style.backgroundColor = resolveDriveFreeColor(gbFree);
  }

  if (capacityText) {
    capacityText.textContent = `Belegt: ${formatBytes(scanned)} | Sonstige: ${formatBytes(other)} | Frei: ${formatBytes(drive.free)}`;
  }
}

export function resetScanState(): void {
  isScanning = false;
  const startScanBtn = document.getElementById("start-scan-btn") as HTMLButtonElement | null;
  const abortScanBtn = document.getElementById("abort-scan-btn") as HTMLButtonElement | null;
  if (startScanBtn) startScanBtn.removeAttribute("disabled");
  if (abortScanBtn) abortScanBtn.setAttribute("disabled", "");
}

/**
 * Reads the drives and their free space, keeping the selected drive.
 *
 * Free space changes while the tool is open, e.g. when files are deleted in
 * Explorer. The list used to be read once when the view was set up, so a
 * rescan still showed the free space from the app start; it is now re-read
 * after every scan and when the drive cards are shown.
 */
export async function loadDrives(): Promise<void> {
  const driveSelect = document.getElementById("drive-select") as HTMLSelectElement | null;
  if (!driveSelect) return;
  const previous = driveSelect.value;
  try {
    allDrives = await invoke<DriveInfo[]>("get_drives");
    driveSelect.innerHTML = "";
    allDrives.forEach((drive) => {
      const opt = document.createElement("option");
      opt.value = drive.path;
      opt.textContent = `${drive.path}  (${formatBytes(drive.total)})`;
      driveSelect.appendChild(opt);
    });
    if (allDrives.length > 0) {
      if (allDrives.some((d) => d.path === previous)) driveSelect.value = previous;
      else driveSelect.selectedIndex = 0;
      updateCapacityBar();
    }
  } catch (err) {
    console.error("Failed to load drives:", err);
  }
}

function applyScanningActiveUi(path?: string): void {
  const startScanBtn = document.getElementById("start-scan-btn") as HTMLButtonElement | null;
  const abortScanBtn = document.getElementById("abort-scan-btn") as HTMLButtonElement | null;
  const progressCard = document.getElementById("progress-card");
  const progressStatus = document.getElementById("progress-status");
  const statusIndicator = document.getElementById("status-indicator");
  const statusText = document.getElementById("status-text");
  const tableBody = document.getElementById("table-body");
  const topFilesList = document.getElementById("top-files-list");
  const pathCard = document.getElementById("disk-path-card");

  pathCard?.classList.add("hidden");
  startScanBtn?.setAttribute("disabled", "");
  abortScanBtn?.removeAttribute("disabled");
  progressCard?.classList.remove("hidden");
  if (statusIndicator) statusIndicator.className = "status-indicator scanning";
  if (statusText) statusText.textContent = "Analysiere Dateisystem...";
  if (progressStatus) {
    progressStatus.textContent = "Ordnerstrukturen werden parallel eingelesen...";
  }
  if (tableBody) {
    tableBody.innerHTML = `<tr><td colspan="6" class="empty-state"><p>Analysiere ${escapeHtml(path || "")}...</p></td></tr>`;
  }
  if (topFilesList) topFilesList.innerHTML = "";
}

function applyScanningStoppedUi(): void {
  resetScanState();
  const progressCard = document.getElementById("progress-card");
  const statusIndicator = document.getElementById("status-indicator");
  progressCard?.classList.add("hidden");
  if (statusIndicator) statusIndicator.className = "status-indicator ready";
}

export function setScanningUiState(starting: boolean, path?: string): void {
  if (starting) {
    applyScanningActiveUi(path);
  } else {
    applyScanningStoppedUi();
  }
}

function handleScanStartError(err: unknown): void {
  const statusIndicator = document.getElementById("status-indicator");
  const statusText = document.getElementById("status-text");
  const progressCard = document.getElementById("progress-card");
  const tableBody = document.getElementById("table-body");

  if (statusIndicator) statusIndicator.className = "status-indicator ready";
  if (statusText) statusText.textContent = "Scan-Start fehlgeschlagen";
  if (progressCard) progressCard.classList.add("hidden");
  if (tableBody) {
    tableBody.innerHTML = `<tr><td colspan="6" class="empty-state"><p>Fehler: ${escapeHtml(err)}</p></td></tr>`;
  }
  resetScanState();
}

export async function startScan(): Promise<void> {
  const driveSelect = document.getElementById("drive-select") as HTMLSelectElement | null;
  if (!driveSelect) return;
  const path = driveSelect.value;
  if (!path || isScanning) return;

  const methodSelect = document.getElementById("scan-method-select") as HTMLSelectElement | null;
  const method = methodSelect ? methodSelect.value : "auto";

  isScanning = true;
  setScanningUiState(true, path);
  scanStartTime = performance.now();

  try {
    await invoke("start_scan", { path, method });
  } catch (err) {
    handleScanStartError(err);
  }
}

export async function abortScan(): Promise<void> {
  const statusText = document.getElementById("status-text");
  try {
    await invoke("abort_scan");
    if (statusText) statusText.textContent = "Scan-Abbruch angefordert...";
  } catch (err) {
    console.error("Abort error:", err);
  }
}
