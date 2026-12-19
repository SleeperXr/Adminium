/**
 * @file secureBootView.ts - UEFI Secure Boot, Certificates & BitLocker Telemetry Module (Facade)
 */

export * from "./secureBoot/renderers";
export * from "./secureBoot/eventListeners";
export * from "./secureBoot/viewLoader";

import { setupSecureBootEventListeners } from "./secureBoot/eventListeners";
import { loadSecureBootStatus } from "./secureBoot/viewLoader";

let isSecureBootInitialized = false;

export function initializeSecureBootView(): void {
  if (!isSecureBootInitialized) {
    isSecureBootInitialized = true;
    setupSecureBootEventListeners(loadSecureBootStatus);
  }

  loadSecureBootStatus();
}
