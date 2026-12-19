/**
 * @file optimizerView.ts - System Optimizer & Cleanup Targets View Facade
 *
 * Coordinates Windows temporary file cleanup analysis, icon cache flushing,
 * Cleanmgr execution, and WMI Antivirus orphan entry remediation.
 */

import { invoke } from "@tauri-apps/api/core";
import { scanCleanupTargets, clearIconCache } from "./optimizer/cleanupTargets";
import { openAvCleanerModal, closeAvCleanerModal } from "./optimizer/avCleaner";

// Explicit Public API Re-exports
export type { CleanupTarget } from "./optimizer/cleanupTargets";
export {
  formatTargetStatsText,
  buildTargetCardHtml,
  scanCleanupTargets,
  clearIconCache,
} from "./optimizer/cleanupTargets";
export type { AvProduct } from "./optimizer/avCleaner";
export {
  sanitizeGuidForId,
  buildAvProductRowHtml,
  openAvCleanerModal,
  closeAvCleanerModal,
  loadWmiAvs,
  removeWmiAv,
} from "./optimizer/avCleaner";

let isOptimizerInitialized = false;

/**
 * Initializes optimizer button bindings and triggers target directory scanning.
 */
export function initializeOptimizerView(): void {
  if (isOptimizerInitialized) return;
  isOptimizerInitialized = true;

  document.getElementById("opt-btn-scan")?.addEventListener("click", scanCleanupTargets);
  document.getElementById("opt-btn-cleanmgr")?.addEventListener("click", () => {
    invoke("launch_admin_tool", { toolId: "cleanmgr" }).catch((err) =>
      alert(`Fehler beim Starten von Cleanmgr: ${err}`)
    );
  });
  document.getElementById("opt-btn-iconcache")?.addEventListener("click", clearIconCache);
  document.getElementById("opt-btn-avclean")?.addEventListener("click", openAvCleanerModal);
  document.getElementById("av-cleaner-modal-close")?.addEventListener("click", closeAvCleanerModal);

  scanCleanupTargets();
}
