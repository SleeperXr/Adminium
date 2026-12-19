/**
 * @file systemView.ts - System Hardware & Overview Details Module (Facade)
 */

export * from "./system/rowRenderer";
export * from "./system/cardRenderers";
export * from "./system/exportHandlers";
export * from "./system/state";
export * from "./system/tabNavigation";
export * from "./system/powerControls";
export * from "./system/usbDrawer";
export * from "./system/viewLoader";
export * from "./system/eventListeners";

import { setSystemGetters } from "./system/state";
import { setupSystemEventListeners } from "./system/eventListeners";
import { loadSystemView } from "./system/viewLoader";

let isSystemInitialized = false;

export function setupSystemView(
  loadSystemViewFn: (force?: boolean) => void,
  getSystemInfoFn?: () => any,
  getUsbDevicesFn?: () => any[],
  getSecurityInfoFn?: () => any
): void {
  setSystemGetters(getSystemInfoFn, getUsbDevicesFn, getSecurityInfoFn);

  if (isSystemInitialized) return;
  isSystemInitialized = true;

  setupSystemEventListeners(loadSystemViewFn);
}

export { loadSystemView };
