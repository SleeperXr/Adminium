// @vitest-environment jsdom
/**
 * @file scannerControls.test.ts - Unit Tests for Disk Scanner Controls & Capacity Bar
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  getAllDrives,
  setAllDrives,
  getIsScanning,
  setIsScanning,
  getSelectedDriveInfo,
  resolveDriveFreeColor,
  updateCapacityBar,
  resetScanState,
  loadDrives,
  startScan,
  abortScan,
  setScanningUiState,
} from "./scannerControls";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("./navigationTree", () => ({
  getRootNode: vi.fn().mockReturnValue({ size: 100 * 1024 ** 3 }), // 100 GB
}));

describe("scannerControls Module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `
      <select id="drive-select">
        <option value="C:\\">C:\\</option>
      </select>
      <select id="scan-method-select">
        <option value="auto">Auto</option>
      </select>
      <button id="start-scan-btn"></button>
      <button id="abort-scan-btn" disabled></button>
      <div id="progress-card" class="hidden"></div>
      <span id="progress-status"></span>
      <span id="status-indicator" class="status-indicator ready"></span>
      <span id="status-text">Bereit</span>
      <div id="disk-path-card"></div>
      <table><tbody id="table-body"></tbody></table>
      <div id="top-files-list"></div>
      <span id="capacity-text"></span>
      <div id="capacity-bar-scanned" style="width: 0%;"></div>
      <div id="capacity-bar-other" style="width: 0%;"></div>
    `;

    setAllDrives([
      {
        path: "C:\\",
        total: 500 * 1024 ** 3,
        used: 450 * 1024 ** 3,
        free: 50 * 1024 ** 3,
      },
    ]);
    setIsScanning(false);
  });

  describe("Drive and Scan State Accessors", () => {
    it("manages drives array correctly", () => {
      const drives = [{ path: "D:\\", total: 1000, used: 500, free: 500 }];
      setAllDrives(drives);
      expect(getAllDrives()).toEqual(drives);
    });

    it("gets selected drive info matching dropdown value", () => {
      const drive = getSelectedDriveInfo();
      expect(drive?.path).toBe("C:\\");
    });
  });

  describe("resolveDriveFreeColor", () => {
    it("returns red for less than 5 GB", () => {
      expect(resolveDriveFreeColor(3)).toBe("#c0392b");
    });

    it("returns yellow for 5-20 GB", () => {
      expect(resolveDriveFreeColor(15)).toBe("#d68910");
    });

    it("returns green for over 20 GB", () => {
      expect(resolveDriveFreeColor(50)).toBe("#27ae60");
    });
  });

  describe("updateCapacityBar", () => {
    it("updates width styles and capacity text", () => {
      updateCapacityBar();

      const text = document.getElementById("capacity-text");
      expect(text?.textContent).toContain("Belegt:");
      expect(text?.textContent).toContain("Frei:");

      const scannedBar = document.getElementById("capacity-bar-scanned");
      expect(scannedBar?.style.width).not.toBe("0%");
    });

    it("handles missing or empty drive info gracefully", () => {
      setAllDrives([]);
      updateCapacityBar();

      const text = document.getElementById("capacity-text");
      expect(text?.textContent).toBe("Laufwerks-Info nicht verfügbar");
    });
  });

  describe("resetScanState", () => {
    it("resets scan state and buttons", () => {
      setIsScanning(true);
      resetScanState();
      expect(getIsScanning()).toBe(false);

      const startBtn = document.getElementById("start-scan-btn") as HTMLButtonElement;
      const abortBtn = document.getElementById("abort-scan-btn") as HTMLButtonElement;
      expect(startBtn.hasAttribute("disabled")).toBe(false);
      expect(abortBtn.hasAttribute("disabled")).toBe(true);
    });
  });

  describe("loadDrives", () => {
    it("invokes get_drives and populates select dropdown", async () => {
      vi.mocked(invoke).mockResolvedValueOnce([
        { path: "C:\\", total: 500_000_000, used: 300_000_000, free: 200_000_000 },
        { path: "D:\\", total: 1000_000_000, used: 600_000_000, free: 400_000_000 },
      ]);

      await loadDrives();

      expect(invoke).toHaveBeenCalledWith("get_drives");
      const driveSelect = document.getElementById("drive-select") as HTMLSelectElement;
      expect(driveSelect.children.length).toBe(2);
    });

    it("re-reads the free space and keeps the selected drive", async () => {
      // Regression: the drives were read once, so after deleting files and
      // rescanning, E: still showed the free space from the app start.
      const GB = 1024 ** 3;
      const drives = (freeE: number) => [
        { path: "C:\\", total: 500 * GB, used: 400 * GB, free: 100 * GB },
        { path: "E:\\", total: 3800 * GB, used: 3800 * GB - freeE, free: freeE },
      ];
      vi.mocked(invoke).mockResolvedValueOnce(drives(275 * GB));
      await loadDrives();
      const driveSelect = document.getElementById("drive-select") as HTMLSelectElement;
      driveSelect.value = "E:\\";

      vi.mocked(invoke).mockResolvedValueOnce(drives(450 * GB));
      await loadDrives();

      expect(driveSelect.value).toBe("E:\\");
      expect(getSelectedDriveInfo()?.free).toBe(450 * GB);
      expect(document.getElementById("capacity-text")?.textContent).toContain("Frei: 450");
    });
  });

  describe("startScan & abortScan", () => {
    it("initiates scan and updates UI indicators", async () => {
      vi.mocked(invoke).mockResolvedValueOnce(undefined);

      await startScan();

      expect(getIsScanning()).toBe(true);
      expect(invoke).toHaveBeenCalledWith("start_scan", { path: "C:\\", method: "auto" });

      const statusIndicator = document.getElementById("status-indicator");
      expect(statusIndicator?.className).toContain("scanning");
    });

    it("handles scan failure cleanly", async () => {
      vi.mocked(invoke).mockRejectedValueOnce(new Error("Access denied"));

      await startScan();

      expect(getIsScanning()).toBe(false);
      const statusText = document.getElementById("status-text");
      expect(statusText?.textContent).toBe("Scan-Start fehlgeschlagen");
    });

    it("invokes abort_scan on abortScan()", async () => {
      vi.mocked(invoke).mockResolvedValueOnce(undefined);

      await abortScan();

      expect(invoke).toHaveBeenCalledWith("abort_scan");
    });
  });

  describe("setScanningUiState", () => {
    it("configures DOM elements properly when scanning starts", () => {
      setScanningUiState(true, "D:\\");

      const startBtn = document.getElementById("start-scan-btn") as HTMLButtonElement;
      const abortBtn = document.getElementById("abort-scan-btn") as HTMLButtonElement;
      const progressCard = document.getElementById("progress-card");
      const statusIndicator = document.getElementById("status-indicator");
      const statusText = document.getElementById("status-text");
      const tableBody = document.getElementById("table-body");

      expect(startBtn.hasAttribute("disabled")).toBe(true);
      expect(abortBtn.hasAttribute("disabled")).toBe(false);
      expect(progressCard?.classList.contains("hidden")).toBe(false);
      expect(statusIndicator?.className).toBe("status-indicator scanning");
      expect(statusText?.textContent).toBe("Analysiere Dateisystem...");
      expect(tableBody?.innerHTML).toContain("Analysiere D:\\...");
    });

    it("restores DOM elements when scanning stops", () => {
      setScanningUiState(true, "D:\\");
      setScanningUiState(false);

      const progressCard = document.getElementById("progress-card");
      const statusIndicator = document.getElementById("status-indicator");

      expect(progressCard?.classList.contains("hidden")).toBe(true);
      expect(statusIndicator?.className).toBe("status-indicator ready");
    });
  });
});
