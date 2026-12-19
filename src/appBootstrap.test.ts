// @vitest-environment jsdom
/**
 * @file appBootstrap.test.ts - Unit Tests for Application Bootstrap Orchestrator
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  fetchAndDisplayAppVersion,
  setupWindowControls,
  setupDataTargetNavigation,
  setupDiskHoverPopover,
  initApp,
} from "./appBootstrap";
import { navigateToTab } from "./modules/navigation";
import {
  populateDiskHoverPopover,
  loadSystemView,
  renderCachedSystemCards,
} from "./modules/systemView";
import * as appStartup from "./appStartup";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

vi.mock("./modules/liveMonitor", () => ({
  startVitalStatsPolling: vi.fn(),
}));

vi.mock("./modules/diskAnalyzerView", () => ({
  initializeDiskAnalyzerView: vi.fn(),
}));

vi.mock("./modules/toolsDrawer", () => ({
  setupToolsDrawer: vi.fn(),
  setWidgetSystemInfoGetter: vi.fn(),
}));

vi.mock("./modules/settingsView", () => ({
  loadAppSettings: vi.fn().mockResolvedValue({}),
}));

vi.mock("./modules/systemView", () => ({
  populateDiskHoverPopover: vi.fn(),
  loadSystemView: vi.fn(),
  renderCachedSystemCards: vi.fn(),
  setupSystemView: vi.fn(),
}));

vi.mock("./modules/navigation", () => ({
  navigateToTab: vi.fn(),
}));

vi.mock("./modules/appUpdatesUI", () => ({
  checkForAppUpdatesSilent: vi.fn(),
}));

vi.mock("./appStartup", () => ({
  logPerf: vi.fn(),
  showStatusMsg: vi.fn(),
  loadAppStartupData: vi.fn(),
}));

vi.mock("./appEvents", () => ({
  bindDashboardTiles: vi.fn(),
  bindModalListeners: vi.fn(),
  bindScrollWheelSpeedOverride: vi.fn(),
}));

vi.mock("./appState", () => ({
  getSystemInfo: vi.fn().mockReturnValue({
    disks: [{ device_id: "C:", size: 100000 }],
  }),
  setSystemInfo: vi.fn(),
  getSecurityInfo: vi.fn(),
  setSecurityInfo: vi.fn(),
  getUsbDevices: vi.fn().mockReturnValue([]),
  setUsbDevices: vi.fn(),
  setPublicIpAddress: vi.fn(),
  loadDashboardView: vi.fn(),
  handleSystemRefresh: vi.fn(),
}));

vi.mock("./modules/tabRouter", () => ({
  setupNavigation: vi.fn(),
}));

describe("appBootstrap Module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockResolvedValue(undefined as any);
    window.alert = vi.fn();

    document.body.innerHTML = `
      <div id="status-version"></div>
      <button id="btn-minimize-to-tray"></button>
      <button id="btn-admin-restart"></button>
      <div data-target-tab="network" data-target-subtab="diagnostics"></div>
      <div id="db-disk-card"></div>
      <div id="db-disk-hover-popover"></div>
    `;
  });

  describe("fetchAndDisplayAppVersion", () => {
    it("updates status-version DOM element with app version", async () => {
      vi.mocked(invoke).mockResolvedValueOnce("1.2.3");

      fetchAndDisplayAppVersion();

      await new Promise((r) => setTimeout(r, 0));

      expect(invoke).toHaveBeenCalledWith("get_app_version");
      expect(document.getElementById("status-version")?.textContent).toBe("v1.2.3");
    });
  });

  describe("setupWindowControls", () => {
    it("binds minimize and restart button event listeners", () => {
      setupWindowControls();

      document.getElementById("btn-minimize-to-tray")?.click();
      expect(invoke).toHaveBeenCalledWith("hide_window");

      document.getElementById("btn-admin-restart")?.click();
      expect(invoke).toHaveBeenCalledWith("restart_as_admin");
    });
  });

  describe("setupDataTargetNavigation", () => {
    it("triggers tab navigation on clicking data-target-tab element", () => {
      setupDataTargetNavigation();

      const navEl = document.querySelector<HTMLElement>("[data-target-tab]")!;
      navEl.click();

      expect(navigateToTab).toHaveBeenCalledWith("network", "diagnostics");
    });
  });

  describe("setupDiskHoverPopover", () => {
    it("shows disk popover on mouseenter and populates disk data", () => {
      setupDiskHoverPopover();

      const diskCard = document.getElementById("db-disk-card")!;
      const popover = document.getElementById("db-disk-hover-popover")!;

      diskCard.dispatchEvent(new MouseEvent("mouseenter"));

      expect(populateDiskHoverPopover).toHaveBeenCalled();
      expect(popover.classList.contains("is-visible")).toBe(true);
    });
  });

  describe("initApp", () => {
    it("runs complete initialization routine without error", () => {
      expect(() => initApp()).not.toThrow();
    });

    it("draws the System cards when system info arrives after the USB list", () => {
      initApp();
      const onData = vi.mocked(appStartup.loadAppStartupData).mock.calls[0][0];

      // Real order at startup: USB devices after about 1 s, system info after about 4 s.
      onData({ usbDevices: [] });
      expect(loadSystemView).toHaveBeenCalledTimes(1);
      vi.mocked(renderCachedSystemCards).mockClear();

      onData({ systemInfo: { hostname: "PC" } as any });
      expect(renderCachedSystemCards).toHaveBeenCalledTimes(1);

      onData({ securityInfo: { firewall: "Aktiv" } as any });
      expect(renderCachedSystemCards).toHaveBeenCalledTimes(2);
      // Only the cards are redrawn: loadSystemView would also re-query power settings.
      expect(loadSystemView).toHaveBeenCalledTimes(1);
    });
  });
});
