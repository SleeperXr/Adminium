/**
 * @file networkView.ts - Network Discovery & Diagnostics View Facade
 */

import { LatencyGraph } from "./liveMonitor";
import { populateSubnetDropdown, setupNetworkContextMenu } from "./network/subnetScanner";
import { setupNetworkIpcListeners } from "./network/ipcListeners";
import {
  setupSubTabSwitching,
  bindNetworkScannerControls,
  bindDiagnosticsControls,
  bindDnsSecurityControls,
  bindWinMtrControls,
  bindSmbTesterControls,
  bindPrinterGuideControls,
} from "./network/eventBindings";
import { bindAdapterAdminActions, loadManagedAdapters } from "./network/adapterAdminTable";

// Explicit Public API Re-exports
export type { SpfRecordParams, DmarcRecordParams } from "./network/types";
export { DEFAULT_FAVORITE_PROFILES, DEFAULT_HISTORY_PROFILES } from "./network/types";
export {
  getFavoritesFromStorage,
  saveFavoritesToStorage,
  getHistoryFromStorage,
  saveHistoryToStorage,
} from "./network/storage";
export { buildSpfRecord, buildDmarcRecord } from "./network/dnsUtils";
export {
  parseIpToNumber,
  sortHostsByIp,
  parsePortList,
  calculatePingStats,
  formatNetworkHostRowHtml,
} from "./network/scanUtils";
export { openIpProfileManager, initializeIpProfileView } from "./network/profileModal";
export {
  populateSubnetDropdown,
  setupNetworkContextMenu,
  resetScannerButtons,
} from "./network/subnetScanner";
export { resetPingButtons, resetTraceButtons } from "./network/diagnostics";
export { setupNetworkIpcListeners } from "./network/ipcListeners";
export {
  setupSubTabSwitching,
  bindNetworkScannerControls,
  bindDiagnosticsControls,
  bindDnsSecurityControls,
  bindWinMtrControls,
  bindSmbTesterControls,
  bindPrinterGuideControls,
} from "./network/eventBindings";
export { startWinMtr, stopWinMtr, resetWinMtr, renderWinMtrTable } from "./network/winmtr";
export { runSmbDiagnostic, renderSmbResult } from "./network/smbTester";
export { formatAdapterRowHtml, type ManagedNetworkAdapter } from "./network/adapterAdmin";
export {
  loadManagedAdapters,
  bindAdapterAdminActions,
  getSelectedAdapter,
  setSelectedAdapter,
  updateAdapterActionButtons,
  resetAdapterAdminState,
} from "./network/adapterAdminTable";
export { generatePrinterConfigs, updatePrinterCalculatorUI } from "./network/printerSmbGuide";

let isNetworkInitialized = false;
let pingGraphInstance: LatencyGraph | null = null;

/**
 * Initializes all event bindings, subnet selectors, and IPC streams for the network view.
 */
export function initializeNetworkView(systemInfoGetter?: () => any): void {
  if (isNetworkInitialized) {
    populateSubnetDropdown(systemInfoGetter);
    return;
  }
  isNetworkInitialized = true;

  setupSubTabSwitching();
  populateSubnetDropdown(systemInfoGetter);
  bindNetworkScannerControls(systemInfoGetter);
  pingGraphInstance = bindDiagnosticsControls();
  bindWinMtrControls();
  bindSmbTesterControls();
  bindPrinterGuideControls();
  bindDnsSecurityControls();
  setupNetworkIpcListeners(pingGraphInstance);
  setupNetworkContextMenu();
  bindAdapterAdminActions();
  document
    .querySelector<HTMLElement>('#network-view .sub-tab-btn[data-subtab="adapters"]')
    ?.addEventListener("click", () => {
      loadManagedAdapters();
    });
}
