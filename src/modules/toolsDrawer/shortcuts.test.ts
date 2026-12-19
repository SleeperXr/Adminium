// @vitest-environment jsdom
/**
 * @file shortcuts.test.ts - Unit Tests for Tools Drawer Shortcuts
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  AVAILABLE_SHORTCUTS,
  getShortcutIconName,
  formatAdapterCopyText,
  renderDrawerShortcuts,
} from "./shortcuts";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue({}),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

describe("toolsDrawer shortcuts", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="widget-shortcuts-grid"></div>`;
    vi.clearAllMocks();
  });

  describe("AVAILABLE_SHORTCUTS", () => {
    it("contains essential Windows system diagnostic shortcuts", () => {
      expect(AVAILABLE_SHORTCUTS.length).toBeGreaterThanOrEqual(6);
      const ids = AVAILABLE_SHORTCUTS.map((s) => s.id);
      expect(ids).toContain("taskmgr");
      expect(ids).toContain("services");
      expect(ids).toContain("devmgmt");
      expect(ids).toContain("powershell");
    });
  });

  describe("getShortcutIconName", () => {
    it("resolves icon names based on command and name keywords", () => {
      expect(getShortcutIconName({ name: "Task-Manager", cmd: "taskmgr" })).toBe("activity");
      expect(getShortcutIconName({ name: "Dienste", cmd: "services.msc" })).toBe("cpu");
      expect(getShortcutIconName({ name: "Geräte", cmd: "devmgmt.msc" })).toBe("terminal");
      expect(getShortcutIconName({ name: "Ereignisanzeige", cmd: "eventvwr.msc" })).toBe(
        "file-text"
      );
      expect(getShortcutIconName({ name: "Netzwerk", cmd: "ncpa.cpl" })).toBe("wifi");
      expect(getShortcutIconName({ name: "Bereinigung", cmd: "cleanmgr.exe" })).toBe("trash-2");
      expect(getShortcutIconName({ name: "PowerShell", cmd: "powershell" })).toBe("terminal");
    });
  });

  describe("formatAdapterCopyText", () => {
    it("formats adapter details into readable multi-line summary", () => {
      const status = {
        name: "Ethernet 1",
        status: "Up",
        dhcp_enabled: true,
        ip: "192.168.100.50",
        netmask: "255.255.255.0",
        gateway: "192.168.100.1",
        dns_servers: ["1.1.1.1", "8.8.8.8"],
        speed: "1 Gbps",
        mac: "00:11:22:33:44:55",
      };

      const result = formatAdapterCopyText(status, "DefaultAdapter");
      expect(result).toContain("Adapter: Ethernet 1");
      expect(result).toContain("Status: Aktiv");
      expect(result).toContain("Modus: DHCP");
      expect(result).toContain("IPv4: 192.168.100.50");
      expect(result).toContain("Subnetz: 255.255.255.0");
      expect(result).toContain("Gateway: 192.168.100.1");
      expect(result).toContain("DNS: 1.1.1.1, 8.8.8.8");
      expect(result).toContain("MAC-Adresse: 00:11:22:33:44:55");
    });

    it("handles fallback values for missing properties", () => {
      const status = {};
      const result = formatAdapterCopyText(status, "FallbackAdapter");
      expect(result).toContain("Adapter: FallbackAdapter");
      expect(result).toContain("Status: Inaktiv");
      expect(result).toContain("Modus: Statisch");
      expect(result).toContain("IPv4: —");
    });
  });

  describe("renderDrawerShortcuts", () => {
    it("renders default shortcut tiles when no list is specified", () => {
      renderDrawerShortcuts();
      const grid = document.getElementById("widget-shortcuts-grid");
      const tiles = grid?.querySelectorAll(".shortcut-tile");
      expect(tiles?.length).toBe(6);
    });

    it("renders custom selected shortcut tiles", () => {
      renderDrawerShortcuts(["taskmgr", "regedit"]);
      const grid = document.getElementById("widget-shortcuts-grid");
      const tiles = grid?.querySelectorAll(".shortcut-tile");
      expect(tiles?.length).toBe(2);
      expect(grid?.innerHTML).toContain("Registrierungs-Editor");
    });
  });
});
