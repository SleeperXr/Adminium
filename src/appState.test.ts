// @vitest-environment jsdom
/**
 * @file appState.test.ts - Unit Tests for Global Application State & System Status Bar
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getSystemInfo,
  setSystemInfo,
  getSecurityInfo,
  setSecurityInfo,
  getUsbDevices,
  setUsbDevices,
  setPublicIpAddress,
  resolveActiveSubnet,
  updateSystemStatusBar,
} from "./appState";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("./appStartup", () => ({
  logPerf: vi.fn(),
}));

vi.mock("./modules/liveMonitor", () => ({
  setLiveMonitorSystemInfo: vi.fn(),
}));

vi.mock("./modules/systemView", () => ({
  loadSystemView: vi.fn(),
}));

vi.mock("./modules/toolsDrawer", () => ({
  loadWidgetAdapters: vi.fn(),
}));

vi.mock("./modules/network/subnetScanner", () => ({
  populateSubnetDropdown: vi.fn(),
}));

vi.mock("./modules/dashboardView", () => ({
  loadDashboardView: vi.fn(),
}));

vi.mock("./modules/appUpdatesUI", () => ({
  getAppUpdateInfo: vi.fn(),
  triggerAppUpdate: vi.fn(),
}));

describe("appState Module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="status-ip"></div>
      <div id="status-host"></div>
      <div id="status-serial"></div>
      <div id="status-subnet"></div>
    `;
  });

  it("sets and gets basic application state", () => {
    setSystemInfo({ hostname: "TEST-PC" });
    expect(getSystemInfo()).toEqual({ hostname: "TEST-PC" });

    setSecurityInfo({ secure_boot: true });
    expect(getSecurityInfo()).toEqual({ secure_boot: true });

    setUsbDevices([{ name: "USB Stick" }]);
    expect(getUsbDevices()).toEqual([{ name: "USB Stick" }]);

    setPublicIpAddress("8.8.8.8");
  });

  describe("resolveActiveSubnet", () => {
    it("resolves subnet for matching adapter IP and netmask", () => {
      const info: any = {
        main_ip: "192.168.1.50",
        adapters: [{ name: "Ethernet", ipv4: "192.168.1.50", netmask: "255.255.255.0" }],
      };
      const subnet = resolveActiveSubnet(info);
      expect(subnet).toBe("192.168.1.0/24");
    });

    it("falls back to /24 when subnet cannot be calculated", () => {
      const info: any = {
        main_ip: "10.0.0.1",
        adapters: [],
      };
      const subnet = resolveActiveSubnet(info);
      expect(subnet).toBe("10.0.0.0/24");
    });

    it("returns N/A when main_ip is empty", () => {
      const info: any = {
        main_ip: "",
        adapters: [],
      };
      const subnet = resolveActiveSubnet(info);
      expect(subnet).toBe("N/A");
    });
  });

  describe("updateSystemStatusBar", () => {
    it("updates DOM elements with system information", () => {
      const info: any = {
        main_ip: "192.168.178.20",
        hostname: "DESKTOP-TEST",
        bios_serial: "SERIAL12345",
        adapters: [{ name: "Wi-Fi", ipv4: "192.168.178.20", netmask: "255.255.255.0" }],
      };

      updateSystemStatusBar(info);

      expect(document.getElementById("status-ip")?.textContent).toBe("📡 192.168.178.20");
      expect(document.getElementById("status-host")?.textContent).toBe("🖥️ DESKTOP-TEST");
      expect(document.getElementById("status-serial")?.textContent).toBe("🔢 SERIAL12345");
      expect(document.getElementById("status-subnet")?.textContent).toBe("🕸️ 192.168.178.0/24");
    });

    it("handles missing serial number with fallback N/A", () => {
      const info: any = {
        main_ip: "10.10.10.5",
        hostname: "SERVER-NODE",
        bios_serial: "",
        adapters: [],
      };

      updateSystemStatusBar(info);

      expect(document.getElementById("status-serial")?.textContent).toBe("🔢 N/A");
    });
  });
});
