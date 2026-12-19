// @vitest-environment jsdom
/**
 * @file toolsDrawer.test.ts - Unit Tests for Slide-out Tools Drawer Widget Hub Module
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  formatStopwatchTime,
  getShortcutIconName,
  formatAdapterCopyText,
  updateStopwatchDisplay,
  resetStopwatch,
  toggleToolsDrawer,
  clampDrawerWidth,
  restoreSavedDrawerWidth,
} from "./toolsDrawer";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("./networkView", () => ({
  openIpProfileManager: vi.fn(),
}));

vi.mock("./network/profileModal", () => ({
  openIpProfileManager: vi.fn(),
}));

describe("toolsDrawer Module", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  describe("formatStopwatchTime Helper", () => {
    it("formats 0 seconds as 00:00:00", () => {
      expect(formatStopwatchTime(0)).toBe("00:00:00");
    });

    it("formats seconds, minutes, and hours correctly", () => {
      expect(formatStopwatchTime(45)).toBe("00:00:45");
      expect(formatStopwatchTime(125)).toBe("00:02:05");
      expect(formatStopwatchTime(3661)).toBe("01:01:01");
      expect(formatStopwatchTime(36000)).toBe("10:00:00");
    });
  });

  describe("getShortcutIconName Helper", () => {
    it("maps Task Manager commands and names to activity icon", () => {
      expect(getShortcutIconName({ name: "Taskmanager", cmd: "taskmgr" })).toBe("activity");
      expect(getShortcutIconName({ name: "Prozess-Liste", cmd: "taskmgr.exe" })).toBe("activity");
    });

    it("maps Services to cpu icon", () => {
      expect(getShortcutIconName({ name: "Dienste", cmd: "services.msc" })).toBe("cpu");
    });

    it("maps Event Viewer to file-text icon", () => {
      expect(getShortcutIconName({ name: "Ereignisanzeige", cmd: "eventvwr.msc" })).toBe(
        "file-text"
      );
    });

    it("maps Disk Cleanup to trash-2 icon", () => {
      expect(getShortcutIconName({ name: "Datenträgerbereinigung", cmd: "cleanmgr.exe" })).toBe(
        "trash-2"
      );
    });

    it("maps Network Connections to wifi icon", () => {
      expect(getShortcutIconName({ name: "Netzwerkverbindungen", cmd: "ncpa.cpl" })).toBe("wifi");
    });

    it("defaults to terminal icon for unmatched shortcuts", () => {
      expect(getShortcutIconName({ name: "Custom Tool", cmd: "custom.exe" })).toBe("terminal");
    });
  });

  describe("formatAdapterCopyText Helper", () => {
    it("formats network adapter details into formatted plain text", () => {
      const mockStatus = {
        name: "Ethernet 1",
        status: "Up",
        dhcp_enabled: true,
        ip: "192.168.1.50",
        netmask: "255.255.255.0",
        gateway: "192.168.1.1",
        dns_servers: ["1.1.1.1", "8.8.8.8"],
        speed: "1 Gbps",
        mac: "00:11:22:33:44:55",
      };

      const formatted = formatAdapterCopyText(mockStatus, "Ethernet 1");

      expect(formatted).toContain("Adapter: Ethernet 1");
      expect(formatted).toContain("Status: Aktiv");
      expect(formatted).toContain("Modus: DHCP");
      expect(formatted).toContain("IPv4: 192.168.1.50");
      expect(formatted).toContain("Subnetz: 255.255.255.0");
      expect(formatted).toContain("DNS: 1.1.1.1, 8.8.8.8");
      expect(formatted).toContain("MAC-Adresse: 00:11:22:33:44:55");
    });
  });

  describe("updateStopwatchDisplay & resetStopwatch", () => {
    it("updates stopwatch DOM display text", () => {
      document.body.innerHTML = `<span id="widget-stopwatch-time">00:00:00</span>`;
      updateStopwatchDisplay();
      expect(document.getElementById("widget-stopwatch-time")?.textContent).toBe("00:00:00");
    });

    it("resets stopwatch time and button state", () => {
      document.body.innerHTML = `
        <span id="widget-stopwatch-time">01:23:45</span>
        <button id="widget-stopwatch-start">Pause</button>
      `;

      resetStopwatch();

      expect(document.getElementById("widget-stopwatch-time")?.textContent).toBe("00:00:00");
      expect(document.getElementById("widget-stopwatch-start")?.innerHTML).toContain("Start");
    });
  });

  describe("toggleToolsDrawer", () => {
    it("toggles the open CSS class on the tools drawer element", () => {
      document.body.innerHTML = `
        <div id="tools-drawer"></div>
        <div id="tools-drawer-handle"><span class="handle-arrow">‹</span></div>
      `;

      const drawer = document.getElementById("tools-drawer");
      const arrow = document.querySelector(".handle-arrow");

      toggleToolsDrawer();
      expect(drawer?.classList.contains("open")).toBe(true);
      expect(arrow?.textContent).toBe("›");

      toggleToolsDrawer();
      expect(drawer?.classList.contains("open")).toBe(false);
      expect(arrow?.textContent).toBe("‹");
    });
  });

  describe("clampDrawerWidth", () => {
    it("clamps values below minimum to minimum", () => {
      expect(clampDrawerWidth(300, 450, 800)).toBe(450);
    });

    it("clamps values above maximum to maximum", () => {
      expect(clampDrawerWidth(1000, 450, 800)).toBe(800);
    });

    it("leaves values within range unchanged", () => {
      expect(clampDrawerWidth(600, 450, 800)).toBe(600);
    });
  });

  describe("restoreSavedDrawerWidth", () => {
    it("restores valid width from localStorage", () => {
      localStorage.setItem("tools-drawer-width", "520");
      const drawer = document.createElement("div");
      restoreSavedDrawerWidth(drawer);
      expect(drawer.style.width).toBe("520px");
    });

    it("ignores out of bounds saved width", () => {
      localStorage.setItem("tools-drawer-width", "100");
      const drawer = document.createElement("div");
      restoreSavedDrawerWidth(drawer);
      expect(drawer.style.width).toBe("");
    });
  });
});
