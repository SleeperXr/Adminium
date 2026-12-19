/**
 * @file eventListeners.ts - DOM Event Handlers for System View
 */

import { invoke } from "@tauri-apps/api/core";
import { copySystemReport } from "./exportHandlers";
import { getGlobalSystemInfoGetter, getGlobalSecurityGetter } from "./state";
import { setupSubTabSwitching } from "./tabNavigation";
import { setupPowerControlHandlers } from "./powerControls";
import { setupUsbExpandHandler } from "./usbDrawer";
import { initLiveMonitorControls } from "../liveMonitor";

export function setupSystemEventListeners(loadSystemViewFn: (force?: boolean) => void): void {
  const refreshBtn =
    document.getElementById("btn-system-refresh") || document.getElementById("btn-refresh-sys");
  refreshBtn?.addEventListener("click", () => {
    loadSystemViewFn(true);
  });

  const copyBtn =
    document.getElementById("btn-copy-all") || document.getElementById("btn-copy-report");
  copyBtn?.addEventListener("click", () =>
    copySystemReport(getGlobalSystemInfoGetter(), getGlobalSecurityGetter())
  );

  const hwinfoBtn = document.getElementById("btn-hwinfo");
  hwinfoBtn?.addEventListener("click", async () => {
    try {
      await invoke("launch_admin_tool", { toolId: "msinfo32" });
    } catch (err) {
      console.error("Failed to launch system info:", err);
    }
  });

  setupSubTabSwitching();
  setupPowerControlHandlers();
  setupUsbExpandHandler();
  initLiveMonitorControls();
}
