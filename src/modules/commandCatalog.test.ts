import { describe, expect, it } from "vitest";
import { filterCatalogEntries } from "./commandCatalog/table";
import { CatalogEntry, categoryDisplayNames } from "./commandCatalog/types";
import { isMaintenanceLogFinished } from "./commandCatalog/logEvents";

const mockCatalog: CatalogEntry[] = [
  {
    id: "sfc_scannow",
    category: "Systemdateien",
    name: "System File Checker (SFC)",
    short_description: "Überprüft und repariert beschädigte Systemdateien.",
    risk: "Low",
    requires_admin: true,
    estimated_duration: "10-20 Min",
    command: "sfc /scannow",
    execution_mode: "AppOutput",
    expert_only: false,
    purpose: "Scannt Windows-Systemdateien",
    use_case: "Bluescreens",
    output_hint: "Keine Integritätsverletzungen",
    limitations: "Nur Windows-Dateien",
    next_step: "DISM falls SFC fehlschlägt",
  },
  {
    id: "dism_restorehealth",
    category: "Systemdateien",
    name: "DISM Image Reparatur",
    short_description: "Repariert das Windows Component Store Image.",
    risk: "Medium",
    requires_admin: true,
    estimated_duration: "15-30 Min",
    command: "DISM /Online /Cleanup-Image /RestoreHealth",
    execution_mode: "AppOutput",
    expert_only: false,
    purpose: "Repariert Component Store",
    use_case: "SFC meldet nicht reparierbare Fehler",
    output_hint: "Wiederherstellungsvorgang abgeschlossen",
    limitations: "Benötigt Internet oder Quelle",
    next_step: "SFC erneut ausführen",
  },
  {
    id: "expert_bcdedit",
    category: "ErweiterteWartung",
    name: "BCD Store Reset",
    short_description: "Setzt den Boot Configuration Data Store zurück.",
    risk: "High",
    requires_admin: true,
    estimated_duration: "1-2 Min",
    command: "bcdedit /import C:\\backup.bcd",
    execution_mode: "Terminal",
    expert_only: true,
    purpose: "Boot-Wiederherstellung",
    use_case: "Schwere Bootfehler",
    output_hint: "Vorgang erfolgreich",
    limitations: "Nur mit Backup",
    next_step: "Neustart",
  },
];

describe("commandCatalog table filter", () => {
  it("filters all non-expert commands when expertMode is false", () => {
    const filtered = filterCatalogEntries(mockCatalog, "All", "", false);
    expect(filtered.length).toBe(2);
    expect(filtered.map((e) => e.id)).toEqual(["sfc_scannow", "dism_restorehealth"]);
  });

  it("includes expert commands when expertMode is true", () => {
    const filtered = filterCatalogEntries(mockCatalog, "All", "", true);
    expect(filtered.length).toBe(3);
    expect(filtered.map((e) => e.id)).toContain("expert_bcdedit");
  });

  it("filters by category", () => {
    const filtered = filterCatalogEntries(mockCatalog, "Systemdateien", "", true);
    expect(filtered.length).toBe(2);
  });

  it("filters by search query matching command name", () => {
    const filtered = filterCatalogEntries(mockCatalog, "All", "dism", true);
    expect(filtered.length).toBe(1);
    expect(filtered[0].id).toBe("dism_restorehealth");
  });

  it("filters by search query matching raw command line", () => {
    const filtered = filterCatalogEntries(mockCatalog, "All", "sfc /scannow", true);
    expect(filtered.length).toBe(1);
    expect(filtered[0].id).toBe("sfc_scannow");
  });

  it("has valid category display names for all standard categories", () => {
    expect(categoryDisplayNames["Systemdateien"]).toBe("Systemdateien");
    expect(categoryDisplayNames["All"]).toBe("Alle Befehle");
    expect(categoryDisplayNames["ErweiterteWartung"]).toBe("Erweiterte Wartung");
  });
});

describe("isMaintenanceLogFinished", () => {
  it("trusts the explicit flag over any wording", () => {
    // dism/sfc report progress like this long before they exit.
    expect(
      isMaintenanceLogFinished({ task_id: "dism", line: "100 % abgeschlossen", finished: false })
    ).toBe(false);
    // A child process line that happens to start with "Fertig" is not the end either.
    expect(isMaintenanceLogFinished({ line: "Fertig mit Phase 1", finished: false })).toBe(false);
    expect(
      isMaintenanceLogFinished({ line: "=== Reparatursequenz abgeschlossen ===", finished: true })
    ).toBe(true);
  });

  it("falls back to the old end phrases only when the flag is missing", () => {
    expect(isMaintenanceLogFinished({ line: "Fertig. Befehl beendet mit Code: 0" })).toBe(true);
    expect(isMaintenanceLogFinished({ line: "Befehl abgeschlossen." })).toBe(true);
    expect(isMaintenanceLogFinished({ line: "Fehler beim Starten des Befehls: x" })).toBe(true);
    expect(isMaintenanceLogFinished({ line: "Überprüfung 100 % abgeschlossen." })).toBe(false);
    expect(isMaintenanceLogFinished({})).toBe(false);
    expect(isMaintenanceLogFinished(null)).toBe(false);
  });
});
