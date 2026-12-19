// @vitest-environment jsdom
/**
 * @file appStartup.test.ts - Unit Tests for App Startup & Diagnostic Loader
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  logPerf,
  showStatusMsg,
  checkAdminStatus,
  fetchSystemInfo,
  fetchPublicIp,
  fetchSecurityInfo,
  fetchUsbAndPower,
  loadAppStartupData,
} from "./appStartup";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd) => {
    if (cmd === "is_admin") return Promise.resolve(true);
    if (cmd === "get_system_info") {
      return Promise.resolve({
        hostname: "TEST-PC",
        main_ip: "192.168.1.100",
        bios_serial: "SERIAL123",
        adapters: [{ ipv4: "192.168.1.100", netmask: "255.255.255.0" }],
        disks: [{ name: "C:", total_space: 1000 }],
      });
    }
    if (cmd === "get_public_ip") return Promise.resolve("93.184.216.34");
    if (cmd === "get_security_info") {
      return Promise.resolve({
        antivirus: [{ name: "Windows Defender", status: "Aktiv" }],
        firewall: "Aktiv",
        tpm: { ready: true },
      });
    }
    if (cmd === "get_usb_devices") {
      return Promise.resolve([{ name: "USB Flash Drive", drive_letter: "E:" }]);
    }
    if (cmd === "get_power_settings") {
      return Promise.resolve({
        plans: [{ name: "Höchstleistung", active: true }],
      });
    }
    return Promise.resolve(null);
  }),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

vi.mock("./modules/toolsDrawer", () => ({
  loadWidgetAdapters: vi.fn(),
}));

describe("appStartup module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <span id="status-text">Bereit</span>
      <span id="status-admin"></span>
      <button id="btn-admin-restart" style="display: flex;"></button>
      <span id="status-ip"></span>
      <span id="status-host"></span>
      <span id="status-serial"></span>
      <span id="status-subnet"></span>
    `;
    vi.clearAllMocks();
  });

  describe("logPerf & showStatusMsg", () => {
    it("logs performance without error", () => {
      expect(() => logPerf("TestTag", performance.now(), "extra info")).not.toThrow();
    });

    it("displays temporary status message", () => {
      vi.useFakeTimers();
      showStatusMsg("Daten geladen");
      const statusText = document.getElementById("status-text");
      expect(statusText?.textContent).toBe("Daten geladen");

      vi.advanceTimersByTime(2000);
      expect(statusText?.textContent).toBe("Bereit");
      vi.useRealTimers();
    });
  });

  describe("checkAdminStatus", () => {
    it("updates admin status badge and hides restart button if admin", async () => {
      await checkAdminStatus();
      const adminEl = document.getElementById("status-admin");
      const restartBtn = document.getElementById("btn-admin-restart");

      expect(adminEl?.textContent).toBe("System: Admin");
      expect(adminEl?.className).toContain("admin");
      expect(restartBtn?.style.display).toBe("none");
    });
  });

  describe("fetchSystemInfo", () => {
    it("updates status bar elements with system details", async () => {
      const dataSpy = vi.fn();
      await fetchSystemInfo(dataSpy);

      expect(dataSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          systemInfo: expect.objectContaining({ hostname: "TEST-PC" }),
        })
      );

      expect(document.getElementById("status-ip")?.textContent).toBe("📡 192.168.1.100");
      expect(document.getElementById("status-host")?.textContent).toBe("🖥️ TEST-PC");
      expect(document.getElementById("status-serial")?.textContent).toBe("🔢 SERIAL123");
      expect(document.getElementById("status-subnet")?.textContent).toContain("192.168.1.0/24");
    });
  });

  describe("fetchPublicIp", () => {
    it("fetches public IP and notifies callback", async () => {
      const dataSpy = vi.fn();
      await fetchPublicIp(dataSpy);
      expect(dataSpy).toHaveBeenCalledWith({ publicIp: "93.184.216.34" });
    });
  });

  describe("fetchSecurityInfo", () => {
    it("fetches security details and notifies callback", async () => {
      const dataSpy = vi.fn();
      await fetchSecurityInfo(dataSpy);
      expect(dataSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          securityInfo: expect.objectContaining({ firewall: "Aktiv" }),
        })
      );
    });
  });

  describe("fetchUsbAndPower", () => {
    it("queries USB and power settings", async () => {
      const dataSpy = vi.fn();
      await fetchUsbAndPower(dataSpy);
      expect(dataSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          usbDevices: expect.arrayContaining([expect.objectContaining({ drive_letter: "E:" })]),
        })
      );
    });
  });

  describe("loadAppStartupData", () => {
    it("initializes startup routine and starts telemetry polling", async () => {
      const dataSpy = vi.fn();
      const pollingSpy = vi.fn();

      await loadAppStartupData(dataSpy, pollingSpy);
      expect(pollingSpy).toHaveBeenCalled();
      expect(dataSpy).toHaveBeenCalled();
    });
  });
});
