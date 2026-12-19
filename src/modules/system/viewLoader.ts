/**
 * @file viewLoader.ts - System Hardware & Overview Details View Loader
 */

import { invoke } from "@tauri-apps/api/core";
import { setupFooterCopyListeners } from "./rowRenderer";
import {
  renderOSCard,
  renderCPUCard,
  renderMemoryCard,
  renderGPUCard,
  renderNetworkCard,
  renderDisksCards,
  renderSecurityCard,
  renderUsbTable,
  refreshPowerSettings,
} from "./cardRenderers";
import { getGlobalSystemInfoGetter, getGlobalUsbGetter, getGlobalSecurityGetter } from "./state";

/**
 * Draws the cards fed by `get_system_info` and `get_security_info` from the
 * cache. At startup it runs whenever one of the two answers arrives: they come
 * back in any order, and drawing the view only with the USB list (about 1 s,
 * system info about 4 s) left the overview empty until "Aktualisieren".
 */
export function renderCachedSystemCards(): void {
  const info = getGlobalSystemInfoGetter()?.();
  if (info) {
    renderOSCard(info);
    renderCPUCard(info);
    renderMemoryCard(info);
    renderGPUCard(info);
    renderNetworkCard(info);
    renderDisksCards(info.disks || []);
  }

  const secInfo = getGlobalSecurityGetter()?.();
  if (secInfo) {
    renderSecurityCard(secInfo);
  }
}

export function loadSystemView(_force = false): void {
  setupFooterCopyListeners();
  renderCachedSystemCards();

  const globalUsbGetter = getGlobalUsbGetter();
  if (_force || !globalUsbGetter) {
    invoke<any[]>("get_usb_devices")
      .then((devices) => renderUsbTable(devices))
      .catch((err) => {
        console.error("Failed to load USB devices:", err);
        renderUsbTable([]);
      });
  } else {
    const devices = globalUsbGetter();
    renderUsbTable(devices || []);
  }

  refreshPowerSettings();
}
