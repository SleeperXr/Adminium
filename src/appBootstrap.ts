/**
 * @file appBootstrap.ts - Application Bootstrap Orchestrator
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { startVitalStatsPolling } from "./modules/liveMonitor";
import { initializeDiskAnalyzerView } from "./modules/diskAnalyzerView";
import { setupToolsDrawer, setWidgetSystemInfoGetter } from "./modules/toolsDrawer";
import { loadAppSettings } from "./modules/settingsView";
import {
  populateDiskHoverPopover,
  loadSystemView,
  renderCachedSystemCards,
  setupSystemView,
} from "./modules/systemView";
import { navigateToTab } from "./modules/navigation";
import { checkForAppUpdatesSilent } from "./modules/appUpdatesUI";
import { logPerf, loadAppStartupData } from "./appStartup";
import { bindDashboardTiles, bindModalListeners, bindScrollWheelSpeedOverride } from "./appEvents";
import {
  getSystemInfo,
  setSystemInfo,
  getSecurityInfo,
  setSecurityInfo,
  getUsbDevices,
  setUsbDevices,
  setPublicIpAddress,
  loadDashboardView,
  handleSystemRefresh,
} from "./appState";
import { setupNavigation } from "./modules/tabRouter";

function refreshIcons() {
  createIcons({ icons });
}

export function fetchAndDisplayAppVersion(): void {
  const verStartTime = performance.now();
  invoke<string>("get_app_version")
    .then((version) => {
      logPerf("IPC get_app_version", verStartTime, `v${version}`);
      const versionEl = document.getElementById("status-version");
      if (versionEl) {
        versionEl.textContent = `v${version}`;
      }
    })
    .catch((err) => console.error("Failed to load app version:", err));
}

export function setupWindowControls(): void {
  document.getElementById("btn-minimize-to-tray")?.addEventListener("click", () => {
    invoke("hide_window").catch((err) => {
      console.error("Failed to hide window:", err);
    });
  });

  document.getElementById("btn-admin-restart")?.addEventListener("click", () => {
    invoke("restart_as_admin").catch((err) => {
      console.error("Failed to restart as admin:", err);
      alert(`Fehler beim Admin-Neustart: ${err}`);
    });
  });
}

export function setupDataTargetNavigation(): void {
  document.querySelectorAll<HTMLElement>("[data-target-tab]").forEach((el) => {
    const activate = () => {
      const tab = el.dataset.targetTab!;
      const subtab = el.dataset.targetSubtab;
      navigateToTab(tab, subtab);
    };
    el.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      if (target.closest("button") && !target.closest("[data-target-tab]")) return;
      activate();
    });
    // Cards with role="button"/tabindex="0" are keyboard-focusable but not
    // natively activatable like a real <button> - wire Enter/Space by hand.
    if (el.getAttribute("role") === "button") {
      el.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        activate();
      });
    }
  });
}

export function setupDiskHoverPopover(): void {
  const diskCard = document.getElementById("db-disk-card");
  const diskPopover = document.getElementById("db-disk-hover-popover");
  let diskPopoverHideTimer: number | null = null;

  if (!diskCard || !diskPopover) return;

  diskCard.addEventListener("mouseenter", () => {
    if (diskPopoverHideTimer !== null) {
      clearTimeout(diskPopoverHideTimer);
      diskPopoverHideTimer = null;
    }
    const sysInfo = getSystemInfo();
    if (sysInfo && Array.isArray(sysInfo.disks) && sysInfo.disks.length > 0) {
      populateDiskHoverPopover(sysInfo.disks);
      diskPopover.classList.add("is-visible");
    }
  });

  diskCard.addEventListener("mouseleave", () => {
    diskPopoverHideTimer = window.setTimeout(() => {
      diskPopover.classList.remove("is-visible");
      diskPopoverHideTimer = null;
    }, 120);
  });

  diskPopover.addEventListener("mouseenter", () => {
    if (diskPopoverHideTimer !== null) {
      clearTimeout(diskPopoverHideTimer);
      diskPopoverHideTimer = null;
    }
  });

  diskPopover.addEventListener("mouseleave", () => {
    diskPopoverHideTimer = window.setTimeout(() => {
      diskPopover.classList.remove("is-visible");
      diskPopoverHideTimer = null;
    }, 120);
  });
}

export function initApp(): void {
  const startupStartTime = performance.now();

  setupNavigation();
  setupSystemView(
    (force) => {
      if (force) {
        handleSystemRefresh(true);
      } else {
        loadSystemView(false);
      }
    },
    () => getSystemInfo(),
    () => getUsbDevices(),
    () => getSecurityInfo()
  );
  initializeDiskAnalyzerView();
  refreshIcons();

  invoke("show_window").catch(() => {});

  loadAppStartupData((data) => {
    if (data.systemInfo) setSystemInfo(data.systemInfo);
    if (data.securityInfo) setSecurityInfo(data.securityInfo);
    // The answers arrive in any order; draw the System cards as soon as their
    // data is there, not only with the USB list.
    if (data.systemInfo || data.securityInfo) renderCachedSystemCards();
    if (data.usbDevices) {
      setUsbDevices(data.usbDevices);
      loadSystemView();
    }
    if (data.publicIp !== undefined) setPublicIpAddress(data.publicIp);
    loadDashboardView();
  }, startVitalStatsPolling);

  logPerf("Full App Startup (initApp)", startupStartTime);

  const settingsStartTime = performance.now();
  loadAppSettings().then(() => logPerf("IPC load_app_settings", settingsStartTime));

  fetchAndDisplayAppVersion();
  setupWindowControls();
  setupDataTargetNavigation();
  bindDashboardTiles(() => getSystemInfo());
  setupDiskHoverPopover();
  checkForAppUpdatesSilent(() => loadDashboardView());

  setWidgetSystemInfoGetter(() => getSystemInfo());
  setupToolsDrawer();

  bindScrollWheelSpeedOverride();
  bindModalListeners();
}
