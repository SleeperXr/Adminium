/**
 * @file diskAnalyzerView.ts - Disk Storage Analyzer Component (Facade)
 *
 * Re-exports submodules for disk storage scanning, table rendering, tree navigation,
 * capacity calculations, and explorer triggers.
 */

export * from "./diskAnalyzer/types";
export * from "./diskAnalyzer/tableRenderer";
export * from "./diskAnalyzer/navigationTree";
export * from "./diskAnalyzer/scannerControls";
export * from "./diskAnalyzer/tableGrid";
export * from "./diskAnalyzer/eventListeners";

import { setupDiskAnalyzerEventListeners } from "./diskAnalyzer/eventListeners";

export function initializeDiskAnalyzerView(): void {
  setupDiskAnalyzerEventListeners();
}
