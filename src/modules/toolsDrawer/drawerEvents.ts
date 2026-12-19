/**
 * @file drawerEvents.ts - Tools Drawer DOM Event Initialization
 */

import { invoke } from "@tauri-apps/api/core";
import { openIpProfileManager } from "../network/profileModal";
import { startStopwatch, resetStopwatch, updateStopwatchDisplay } from "./stopwatch";
import { setupDrawerResizer, toggleToolsDrawer, closeToolsDrawer } from "./drawerLayout";
import { setupAdapterWidgetListeners } from "./adapterWidget";
import { setupSshQuickConnect } from "./sshQuickConnect";

let systemInfoGetterFn: (() => any) | null = null;

export function setWidgetSystemInfoGetter(getter: () => any): void {
  systemInfoGetterFn = getter;
}

export function getWidgetSystemInfo(): any {
  return systemInfoGetterFn ? systemInfoGetterFn() : null;
}

export function initializeToolsDrawer(): void {
  const toggleBtn =
    document.getElementById("tools-drawer-handle") ||
    document.getElementById("toggle-tools-drawer-btn");
  const overlay = document.getElementById("tools-drawer-overlay");
  const closeBtn = document.getElementById("tools-drawer-close");

  setupDrawerResizer();

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      toggleToolsDrawer();
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener("click", closeToolsDrawer);
  }

  if (overlay) {
    overlay.addEventListener("click", closeToolsDrawer);
  }

  // Bind IP Profile Manager open buttons from Widget Hub
  const openIpBtn =
    document.getElementById("widget-btn-ip-manager") ||
    document.getElementById("widget-open-ip-manager");
  if (openIpBtn) {
    openIpBtn.addEventListener("click", () => {
      closeToolsDrawer();
      openIpProfileManager(systemInfoGetterFn || undefined);
    });
  }

  // Stopwatch controls
  document.getElementById("widget-stopwatch-start")?.addEventListener("click", startStopwatch);
  document.getElementById("widget-stopwatch-reset")?.addEventListener("click", resetStopwatch);

  // SSH quick menu: new connection and the recent ones
  setupSshQuickConnect();

  // Reboot action
  document.getElementById("btn-widget-reboot")?.addEventListener("click", () => {
    if (confirm("Möchtest du das System wirklich jetzt neu starten?")) {
      invoke("reboot_system").catch((err) => alert(`Neustart fehlgeschlagen: ${err}`));
    }
  });

  setupAdapterWidgetListeners();
  updateStopwatchDisplay();
}
