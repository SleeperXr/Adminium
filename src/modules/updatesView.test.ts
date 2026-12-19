import { describe, it, expect } from "vitest";
import { formatMissingUpdates, formatHistoryUpdates } from "./updatesView";

describe("updatesView module", () => {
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
