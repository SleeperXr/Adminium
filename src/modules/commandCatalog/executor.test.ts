// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  showStatusMsg,
  checkAdminPrerequisites,
  confirmRiskPrerequisites,
  executeCommand,
} from "./executor";
import { CatalogEntry } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

describe("commandCatalog executor", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <span id="status-text">System bereit</span>
      <textarea id="maint-log-output"></textarea>
    `;
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  const baseEntry: CatalogEntry = {
    id: "test_cmd",
    category: "Systemdateien",
    name: "Test Command",
    short_description: "A test command",
    risk: "Low",
    requires_admin: false,
    estimated_duration: "1 Min",
    command: "echo test",
    execution_mode: "AppOutput",
    expert_only: false,
    purpose: "Testing",
    use_case: "Test",
    output_hint: "Success",
    limitations: "None",
    next_step: "None",
  };

  it("updates status text temporarily via showStatusMsg", () => {
    vi.useFakeTimers();
    showStatusMsg("Befehl gestartet");
    const el = document.getElementById("status-text");
    expect(el?.textContent).toBe("Befehl gestartet");

    vi.advanceTimersByTime(2100);
    expect(el?.textContent).toBe("System bereit");
    vi.useRealTimers();
  });

  describe("checkAdminPrerequisites", () => {
    it("returns true immediately if admin is not required", async () => {
      const ok = await checkAdminPrerequisites(baseEntry);
      expect(ok).toBe(true);
      expect(invoke).not.toHaveBeenCalled();
    });

    it("returns true when is_admin succeeds and returns true", async () => {
      vi.mocked(invoke).mockResolvedValueOnce(true);
      const ok = await checkAdminPrerequisites({ ...baseEntry, requires_admin: true });
      expect(ok).toBe(true);
      expect(invoke).toHaveBeenCalledWith("is_admin");
    });

    it("returns false and confirms restart when user is not admin", async () => {
      vi.mocked(invoke).mockResolvedValueOnce(false);
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);

      const ok = await checkAdminPrerequisites({ ...baseEntry, requires_admin: true });
      expect(ok).toBe(false);
      expect(confirmSpy).toHaveBeenCalled();
    });
  });

  describe("confirmRiskPrerequisites", () => {
    it("auto-allows Low risk commands without prompt", () => {
      const confirmSpy = vi.spyOn(window, "confirm");
      expect(confirmRiskPrerequisites({ ...baseEntry, risk: "Low" })).toBe(true);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("prompts for Medium risk commands", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
      expect(confirmRiskPrerequisites({ ...baseEntry, risk: "Medium" })).toBe(true);
      expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("Befehl ausführen:"));
    });

    it("prompts with warning for High risk commands", () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      expect(confirmRiskPrerequisites({ ...baseEntry, risk: "High" })).toBe(false);
      expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("WARNUNG"));
    });
  });

  describe("executeCommand", () => {
    it("executes copy-only command and writes to clipboard and log", async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, {
        clipboard: {
          writeText: writeTextMock,
        },
      });

      const stateChangeMock = vi.fn();
      const copyEntry: CatalogEntry = {
        ...baseEntry,
        execution_mode: "CopyOnly",
        command: "bcdedit /enum",
      };

      await executeCommand(copyEntry, stateChangeMock);

      expect(writeTextMock).toHaveBeenCalledWith("bcdedit /enum");
      const log = (document.getElementById("maint-log-output") as HTMLTextAreaElement).value;
      expect(log).toContain("[+] Der Befehl wurde erfolgreich in die Zwischenablage kopiert");
      expect(stateChangeMock).toHaveBeenCalledWith(true);
      expect(stateChangeMock).toHaveBeenCalledWith(false);
    });

    it("invokes execute_catalog_entry for DirectLaunch command", async () => {
      vi.mocked(invoke).mockResolvedValueOnce(undefined);
      const stateChangeMock = vi.fn();
      const directEntry: CatalogEntry = {
        ...baseEntry,
        execution_mode: "DirectLaunch",
      };

      await executeCommand(directEntry, stateChangeMock);

      expect(invoke).toHaveBeenCalledWith("execute_catalog_entry", { id: directEntry.id });
      const log = (document.getElementById("maint-log-output") as HTMLTextAreaElement).value;
      expect(log).toContain("[+] Werkzeug erfolgreich gestartet");
      expect(stateChangeMock).toHaveBeenCalledWith(true);
      expect(stateChangeMock).toHaveBeenCalledWith(false);
    });
  });
});
