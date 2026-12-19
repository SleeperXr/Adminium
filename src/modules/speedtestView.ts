/**
 * @file speedtestView.ts - Speedtest & iPerf Diagnostic View Module (Facade)
 *
 * Re-exports all speedtest utilities and orchestrates view initialization, sub-tab switching,
 * and IPC event listeners.
 */

export * from "./speedtest/types";
export * from "./speedtest/gaugeUtils";
export * from "./speedtest/iperfControls";
export * from "./speedtest/wanControls";

import { createIcons, icons } from "lucide";
import { checkIperfInstalled, bindIperfSpeedtestControls } from "./speedtest/iperfControls";
import {
  bindInternetSpeedtestControls,
  bindInternetSpeedtestEvents,
  loadSpeedtestPublicIp,
  checkSpeedtestServerStatus,
} from "./speedtest/wanControls";

let isSpeedtestInitialized = false;

function refreshIcons() {
  createIcons({ icons });
}

export function bindSpeedtestTabButtons(): void {
  const tabButtons = document.querySelectorAll("#speedtest-view .sub-tab-btn");
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetPane = (btn as HTMLElement).dataset.subtab;

      const panes = document.querySelectorAll("#speedtest-view .sub-pane");
      panes.forEach((pane) => pane.classList.add("hidden"));

      const activePane = document.getElementById(`speed-pane-${targetPane}`);
      if (activePane) activePane.classList.remove("hidden");
    });
  });
}

export function initializeSpeedtestView(): void {
  if (isSpeedtestInitialized) {
    loadSpeedtestPublicIp();
    checkSpeedtestServerStatus();
    checkIperfInstalled();
    return;
  }
  isSpeedtestInitialized = true;
  checkIperfInstalled();

  bindSpeedtestTabButtons();
  bindInternetSpeedtestControls();
  bindInternetSpeedtestEvents();
  bindIperfSpeedtestControls();

  loadSpeedtestPublicIp();
  checkSpeedtestServerStatus();
  refreshIcons();
}
