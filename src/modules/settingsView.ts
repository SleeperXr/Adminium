/**
 * @file settingsView.ts - App Settings, Shortcuts & Configuration View Facade
 */

import { setupSettingsEventListeners } from "./settings/eventListeners";

// Explicit Public API Re-exports
export type { AppSettings } from "./settings/types";
export { calculateClampedZoom, applyZoomScale } from "./settings/zoomScale";
export { setupShortcutsModalHandlers } from "./settings/shortcutsModal";
export {
  DEFAULT_APP_SETTINGS,
  appSettings,
  getAppSettings,
  setAppSettings,
  loadAppSettings,
  saveAppSettings,
} from "./settings/storage";
export { setupSettingsEventListeners } from "./settings/eventListeners";

/**
 * Initializes settings event listeners and synchronizes persistent state with the UI.
 */
export function initializeSettingsView(): void {
  setupSettingsEventListeners();
}
