/**
 * @file tabRouter.ts - Application Tab Navigation & Sub-View Routing Engine
 *
 * Manages view switching, title resolution, active tab lifecycle,
 * and lazy-initialization of application sub-modules.
 */

import { startVitalStatsPolling, stopVitalStatsPolling } from "./liveMonitor";
import { initializeSoftwareView } from "./softwareView";
import { loadDrives } from "./diskAnalyzerView";
import { initializeMaintenanceView } from "./commandCatalogUI";
import { initializeNetworkView, initializeIpProfileView } from "./networkView";
import { initializeSpeedtestView } from "./speedtestView";
import { initializeUnifiView } from "./unifiView";
import { initializeOptimizerView } from "./optimizerView";
import { initializeUpdatesView } from "./updatesView";
import { initializeSecureBootView } from "./secureBootView";
import { initializeSettingsView } from "./settingsView";
import { loadSystemView } from "./systemView";
import { resolveTabTitle } from "./navigation";
import { initializeToolsView, initializeLinksView } from "./toolboxView";
import { logPerf } from "../appStartup";
import { getSystemInfo, loadDashboardView } from "../appState";

export function handleTabSwitch(tab: string, navStartTime: number): void {
  const titleEl = document.getElementById("module-title");
  if (!titleEl) return;

  titleEl.textContent = resolveTabTitle(tab);

  try {
    document.querySelectorAll(".view-panel").forEach((panel) => {
      panel.classList.remove("active");
    });

    const systemActions = document.getElementById("system-actions");
    if (systemActions) {
      systemActions.classList.toggle("hidden", tab !== "system");
    }

    const diskStats = document.getElementById("status-disk-stats");
    if (diskStats) {
      diskStats.style.display = tab === "disk_analyzer" ? "inline-flex" : "none";
    }

    const viewId = tab === "disk_analyzer" ? "disk-view" : `${tab}-view`;
    const targetView = document.getElementById(viewId);
    if (targetView) {
      targetView.classList.add("active");
    } else {
      console.warn(`Target view panel not found for tab: ${tab} (expected ID: ${viewId})`);
    }

    const tabHandlers: Record<string, () => void> = {
      dashboard: () => {
        loadDashboardView();
        startVitalStatsPolling();
      },
      system: () => {
        loadSystemView();
        startVitalStatsPolling();
      },
      disk_analyzer: () => {
        stopVitalStatsPolling();
        loadDrives();
      },
      network: () => {
        stopVitalStatsPolling();
        initializeNetworkView(() => getSystemInfo());
      },
      unifi: () => {
        stopVitalStatsPolling();
        initializeUnifiView();
      },
      speedtest: () => {
        stopVitalStatsPolling();
        initializeSpeedtestView();
      },
      software: () => {
        stopVitalStatsPolling();
        initializeSoftwareView();
      },
      updates: () => {
        stopVitalStatsPolling();
        initializeUpdatesView();
      },
      secureboot: () => {
        stopVitalStatsPolling();
        initializeSecureBootView();
      },
      optimizer: () => {
        stopVitalStatsPolling();
        initializeOptimizerView();
      },
      maintenance: () => {
        stopVitalStatsPolling();
        initializeMaintenanceView();
      },
      tools: () => {
        stopVitalStatsPolling();
        initializeToolsView();
      },
      links: () => {
        stopVitalStatsPolling();
        initializeLinksView();
      },
      settings: () => {
        stopVitalStatsPolling();
        initializeSettingsView();
      },
      ipprofile: () => {
        stopVitalStatsPolling();
        initializeIpProfileView(getSystemInfo);
      },
    };

    const actionStartTime = performance.now();
    const handler = tabHandlers[tab];
    if (handler) {
      handler();
    }

    logPerf(
      `Tab Switch -> '${tab}'`,
      navStartTime,
      `init action took ${(performance.now() - actionStartTime).toFixed(2)}ms`
    );
  } catch (err) {
    console.error(`Error switching view for tab ${tab}:`, err);
  }
}

export function setupNavigation(): void {
  const navItems = document.querySelectorAll(".nav-item");
  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      const navStartTime = performance.now();

      navItems.forEach((n) => n.classList.remove("active"));
      item.classList.add("active");
      const tab = (item as HTMLElement).dataset.tab;
      if (tab) handleTabSwitch(tab, navStartTime);
    });
  });
}
