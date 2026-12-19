// @vitest-environment jsdom
/**
 * @file systemView.test.ts - Unit Tests for System Hardware & Overview Details Module
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getRamColor,
  cleanStatusTextValue,
  renderRow,
  renderOSCard,
  renderMemoryCard,
} from "./systemView";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue({}),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

describe("systemView Module", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("getRamColor Helper", () => {
    it("returns var(--success) for normal RAM utilization (<= 70%)", () => {
      expect(getRamColor(50)).toBe("var(--success)");
      expect(getRamColor(70)).toBe("var(--success)");
    });

    it("returns var(--warning) for elevated RAM utilization (> 70% and <= 85%)", () => {
      expect(getRamColor(75)).toBe("var(--warning)");
      expect(getRamColor(85)).toBe("var(--warning)");
    });

    it("returns var(--error) for critical RAM utilization (> 85%)", () => {
      expect(getRamColor(86)).toBe("var(--error)");
      expect(getRamColor(99)).toBe("var(--error)");
    });
  });

  describe("cleanStatusTextValue Helper", () => {
    it("strips status bar label prefixes for clean clipboard copying", () => {
      expect(cleanStatusTextValue("System: Admin (Elevated)", "System: ")).toBe("Admin (Elevated)");
      expect(cleanStatusTextValue("📡 192.168.1.100", "📡 ")).toBe("192.168.1.100");
      expect(cleanStatusTextValue("🖥️ WIN-SERVER01", "🖥️ ")).toBe("WIN-SERVER01");
      expect(cleanStatusTextValue("🔢 ABC-12345", "🔢 ")).toBe("ABC-12345");
    });
  });

  describe("renderRow Helper", () => {
    it("renders static non-copyable info row HTML", () => {
      const html = renderRow("Uptime:", "5 days, 4 hours", false, false, "uptime-val");
      expect(html).toContain("Uptime:");
      expect(html).toContain("5 days, 4 hours");
      expect(html).toContain('id="uptime-val"');
      expect(html).not.toContain("copy-btn");
    });

    it("renders copyable info row HTML with copy button", () => {
      const html = renderRow("Hostname:", "DESKTOP-PRO", true, false, "host-val");
      expect(html).toContain("Hostname:");
      expect(html).toContain("DESKTOP-PRO");
      expect(html).toContain('id="host-val"');
      expect(html).toContain("copy-btn");
    });
  });

  describe("DOM Card Renderers", () => {
    it("renders OS card details into container", () => {
      document.body.innerHTML = `<div id="os-card-body"></div>`;

      renderOSCard({
        os_name: "Windows 11 Pro",
        os_version: "23H2",
        os_build: "22631",
        boot_mode: "UEFI",
        bios_serial: "SN12345",
        hostname: "WORKSTATION-01",
        domain: "WORKGROUP",
        username: "Admin",
        uptime: "2 days",
      });

      const body = document.getElementById("os-card-body");
      expect(body?.textContent).toContain("Windows 11 Pro");
      expect(body?.textContent).toContain("WORKSTATION-01");
    });

    it("renders Memory card details into container", () => {
      document.body.innerHTML = `<div id="memory-card-body"></div>`;

      renderMemoryCard({
        ram_total: "32 GB",
        ram_available: "16 GB",
        ram_usage_pct: 50,
      });

      const body = document.getElementById("memory-card-body");
      expect(body?.textContent).toContain("32 GB");
      expect(body?.textContent).toContain("50%");
    });
  });
});
