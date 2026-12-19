// @vitest-environment jsdom
/**
 * @file exportHandlers.test.ts - Unit Tests for System Report Clipboard Handler
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { copySystemReport, showStatusMsg, buildSystemReportText } from "./exportHandlers";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

describe("exportHandlers module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="status-text">Ready</div>
    `;
    vi.clearAllMocks();
  });

  describe("buildSystemReportText", () => {
    it("returns empty string if system info is null", () => {
      expect(buildSystemReportText(null)).toBe("");
    });

    it("formats system and security report text properly", () => {
      const mockSys = {
        hostname: "WORKSTATION-01",
        os_name: "Windows 11 Pro",
        os_version: "23H2",
        os_build: "22631.3007",
        boot_mode: "UEFI",
        bios_serial: "ABC12345",
        domain: "CORP",
        username: "admin",
        uptime: "2d 4h",
        cpu_name: "Intel Core i7-13700K",
        physical_cores: 16,
        logical_cores: 24,
        ram_total: "32.0 GB",
        ram_available: "18.5 GB",
        main_ip: "192.168.1.50",
        gateway: "192.168.1.1",
        dns_server: "1.1.1.1",
      };

      const mockSec = {
        entra: "Joined",
        firewall: "Aktiv",
        bitlocker: "Verschlüsselt",
        tpm: { status: "2.0 Ready", ready: true },
        secureboot: true,
        blacklotus: "Mitigated",
      };

      const report = buildSystemReportText(mockSys as any, mockSec as any, "2026-08-15 12:00:00");

      expect(report).toContain("=== ADMINIUM - SYSTEM REPORT ===");
      expect(report).toContain("Datum/Uhrzeit: 2026-08-15 12:00:00");
      expect(report).toContain("Computername: WORKSTATION-01");
      expect(report).toContain("OS Name: Windows 11 Pro");
      expect(report).toContain("Secure Boot: Aktiviert");
      expect(report).toContain("BlackLotus Patch Status: Mitigated");
    });
  });

  describe("copySystemReport", () => {
    it("writes formatted report text to clipboard", async () => {
      const sysGetter = () => ({ hostname: "TEST-HOST", main_ip: "10.0.0.1" });
      const secGetter = () => ({ firewall: "Aktiv" });

      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, {
        clipboard: {
          writeText: writeTextMock,
        },
      });

      await copySystemReport(sysGetter, secGetter);

      expect(writeTextMock).toHaveBeenCalled();
      const clipboardArg = writeTextMock.mock.calls[0][0];
      expect(clipboardArg).toContain("Computername: TEST-HOST");
      expect(clipboardArg).toContain("Netzwerk Haupt-IP: 10.0.0.1");
    });
  });

  describe("showStatusMsg", () => {
    it("updates status text temporarily", () => {
      vi.useFakeTimers();
      showStatusMsg("Export finished");
      const el = document.getElementById("status-text");
      expect(el?.textContent).toBe("Export finished");

      vi.advanceTimersByTime(2000);
      expect(el?.textContent).toBe("Ready");
      vi.useRealTimers();
    });
  });
});
