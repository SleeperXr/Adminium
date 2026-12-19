/**
 * @file usbDrawer.ts - USB Peripherals Drawer & Device Listing
 */

import { invoke } from "@tauri-apps/api/core";
import { renderUsbTable } from "./cardRenderers";

export function setupUsbExpandHandler(): void {
  const expandBtn = document.getElementById("usb-expand-btn");
  const drawer = document.getElementById("usb-details-drawer");
  if (expandBtn && drawer) {
    expandBtn.addEventListener("click", () => {
      const isOpening = drawer.classList.contains("collapsed");
      drawer.classList.toggle("collapsed");

      if (isOpening) {
        const countEl = document.getElementById("usb-count-val");
        if (countEl) countEl.textContent = "Lade Peripherie...";
        invoke<any[]>("get_usb_devices")
          .then((devs) => renderUsbTable(devs))
          .catch((err) => {
            console.error("Failed to load USB devices on expand:", err);
            renderUsbTable([]);
          });
      }
    });
  }
}
