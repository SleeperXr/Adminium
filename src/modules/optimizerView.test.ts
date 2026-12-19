// @vitest-environment jsdom
/**
 * @file optimizerView.test.ts - Unit Tests for System Optimizer & Cleanup Targets Module
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  formatTargetStatsText,
  sanitizeGuidForId,
  buildTargetCardHtml,
  buildAvProductRowHtml,
  openAvCleanerModal,
  closeAvCleanerModal,
} from "./optimizerView";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue([]),
}));

describe("optimizerView Module", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("formatTargetStatsText Helper", () => {
    it("returns 'Fehler beim Laden' when stats object or metrics are missing", () => {
      expect(formatTargetStatsText(null as any)).toBe("Fehler beim Laden");
      expect(formatTargetStatsText({ file_count: 0, size_mb: undefined as any })).toBe(
        "Fehler beim Laden"
      );
    });

    it("formats file counts and megabytes to 1 decimal place", () => {
      expect(formatTargetStatsText({ file_count: 15, size_mb: 120.456 })).toBe(
        "15 Dateien (120.5 MB)"
      );
      expect(formatTargetStatsText({ file_count: 0, size_mb: 0 })).toBe("0 Dateien (0.0 MB)");
    });
  });

  describe("sanitizeGuidForId Helper", () => {
    it("strips brackets and dashes from GUID strings", () => {
      expect(sanitizeGuidForId("{12345678-ABCD-ef01-2345-6789ABCDEF01}")).toBe(
        "12345678ABCDef0123456789ABCDEF01"
      );
      expect(sanitizeGuidForId("")).toBe("");
    });

    it("drops everything but letters and digits so the id cannot carry markup", () => {
      expect(sanitizeGuidForId('{a" onclick="x}')).toBe("aonclickx");
      expect(sanitizeGuidForId("<b>1</b>")).toBe("b1b");
    });
  });

  describe("HTML Template Builders", () => {
    it("builds target card HTML with target metadata", () => {
      const html = buildTargetCardHtml({
        id: "temp_dir",
        name: "Windows Temp",
        path: "C:\\Windows\\Temp",
        description: "Temporary system files",
      });

      expect(html).toContain("Windows Temp");
      expect(html).toContain("C:\\Windows\\Temp");
      expect(html).toContain('id="opt-open-btn-temp_dir"');
      expect(html).toContain('id="opt-stats-temp_dir"');
    });

    it("builds AV product row HTML with status badge", () => {
      const html = buildAvProductRowHtml({
        name: "Windows Defender",
        guid: "{DEFENDER-GUID}",
        status: "Aktiv",
      });

      expect(html).toContain("Windows Defender");
      expect(html).toContain("status-badge success");
      expect(html).toContain("Aktiv");
      expect(html).toContain('id="av-cleaner-btn-remove-DEFENDERGUID"');
    });

    it("uses warning badge for non-active AV status", () => {
      const html = buildAvProductRowHtml({
        name: "Orphaned Antivirus",
        guid: "{ORPHAN-GUID}",
        status: "Inaktiv",
      });

      expect(html).toContain("status-badge warning");
      expect(html).toContain("Inaktiv");
    });

    it("renders a hostile WMI product as text and keeps the button id inert", () => {
      // Any program can register itself in SecurityCenter2, so every field is untrusted.
      const host = document.createElement("div");
      host.innerHTML = buildAvProductRowHtml({
        name: "<script>alert(1)</script>",
        guid: '{x" onmouseover="alert(2)}',
        status: "<img src=x onerror=alert(3)>",
      });

      expect(host.querySelector("script")).toBeNull();
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("strong")?.textContent).toBe("<script>alert(1)</script>");
      expect(host.querySelector(".status-badge")?.textContent).toBe("<img src=x onerror=alert(3)>");

      const button = host.querySelector("button")!;
      expect(button.id).toBe("av-cleaner-btn-remove-xonmouseoveralert2");
      expect(button.hasAttribute("onmouseover")).toBe(false);
    });
  });

  describe("Modal Open & Close Controls", () => {
    it("toggles hidden CSS class on AV cleaner modal element", () => {
      document.body.innerHTML = `
        <div id="av-cleaner-modal" class="hidden"></div>
        <div id="av-cleaner-list"></div>
      `;

      const modal = document.getElementById("av-cleaner-modal");

      openAvCleanerModal();
      expect(modal?.classList.contains("hidden")).toBe(false);

      closeAvCleanerModal();
      expect(modal?.classList.contains("hidden")).toBe(true);
    });
  });
});
