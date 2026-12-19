/**
 * @file types.ts - Disk Analyzer Data Structures
 */

import type { ScanNode, DriveInfo, ScanResponse } from "../../types";

export type { ScanNode, DriveInfo, ScanResponse };

export interface DiskAnalyzerState {
  rootNode: ScanNode | null;
  currentNode: ScanNode | null;
  historyStack: ScanNode[];
  allDrives: DriveInfo[];
  isScanning: boolean;
  scanStartTime: number;
  currentSortColumn: string;
  currentSortAsc: boolean;
  contextNode: ScanNode | null;
}
