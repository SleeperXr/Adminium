// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  formatMissingUpdates,
  formatHistoryUpdates,
  formatSearchAge,
  startUpdatesScan,
} from "./updatesView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("updatesView module", () => {
  describe("formatSearchAge", () => {
    const now = new Date("2026-12-20T12:00:00Z");

    it("names the date of the last online search", () => {
      const text = formatSearchAge("2026-12-19T10:00:00Z", now);
      expect(text).toContain("19.12.2026");
      expect(text).not.toContain("⚠️");
    });

    it("warns about an old or missing online search", () => {
      expect(formatSearchAge("2026-12-01T10:00:00Z", now)).toContain("19 Tage");
      expect(formatSearchAge(null, now)).toContain("⚠️");
    });
  });

  it("does not call the system up to date when the search failed", async () => {
    document.body.innerHTML = `
      <button id="updates-btn-report"></button>
      <div id="updates-missing-list"></div>
      <div id="updates-card-missing"></div>`;
    vi.mocked(invoke).mockResolvedValueOnce({
      searchFailed: true,
      errors: ["WUA Search failed: 0x8024"],
      summary: { missingUpdates: 0 },
      missingUpdates: [],
      installedUpdates: [],
    });
    await startUpdatesScan();
    const text = document.getElementById("updates-missing-list")?.textContent;
    expect(text).toContain("0x8024");
    expect(text).not.toContain("Das System ist aktuell");
    expect(document.getElementById("updates-card-missing")?.textContent).toBe("?");
    expect(document.querySelector<HTMLButtonElement>("#updates-btn-report")?.disabled).toBe(true);
  });

  describe("formatMissingUpdates", () => {
    it("returns up-to-date message when array is empty", () => {
      expect(formatMissingUpdates([])).toContain("Das System ist aktuell");
    });

    it("formats critical and important updates with severity icons", () => {
      const missing = [
        {
          kbNumbers: ["5001234"],
          title: "Cumulative Security Update",
          severity: "Critical",
        },
        {
          kbNumbers: ["5005678"],
          title: "Feature Update",
          severity: "Important",
        },
        {
          kbNumbers: [],
          title: "Other Patch",
          severity: "Low",
        },
      ];

      const formatted = formatMissingUpdates(missing);
      expect(formatted).toContain("🔴  [CRITICAL] KB5001234");
      expect(formatted).toContain("🟠  [IMPORTANT] KB5005678");
      expect(formatted).toContain("⚪  [LOW] KBNo-KB");
    });
  });

  describe("formatHistoryUpdates", () => {
    it("returns empty placeholder when no updates installed", () => {
      expect(formatHistoryUpdates([])).toBe("Keine Einträge vorhanden.");
    });

    it("formats installed update entries with date and checkmark", () => {
      const history = [
        {
          kbNumbers: ["5009999"],
          title: "Security Update",
          date: "2026-08-20T10:00:00Z",
        },
      ];

      const formatted = formatHistoryUpdates(history);
      expect(formatted).toContain("✅  KB5009999 (2026-08-20)");
      expect(formatted).toContain("Security Update");
    });
  });
});
