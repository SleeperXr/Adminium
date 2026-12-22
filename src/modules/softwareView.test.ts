// @vitest-environment jsdom
/**
 * @file softwareView.test.ts - Unit Tests for Software & Program Inventory View Module
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  filterSoftwareList,
  sortSoftwareList,
  calculateContextMenuPosition,
  renderSoftwareList,
  setAllSoftware,
  initializeSoftwareView,
} from "./softwareView";
import { invoke } from "@tauri-apps/api/core";
import type { SoftwareInfo } from "../types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue([]),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

const mockSoftware: SoftwareInfo[] = [
  {
    name: "Mozilla Firefox",
    publisher: "Mozilla",
    version: "120.0",
    size: "150 MB",
    size_raw: 157286400,
    uninstall_string: "MsiExec.exe /X{FIREFOX-GUID}",
  },
  {
    name: "7-Zip 23.01",
    publisher: "Igor Pavlov",
    version: "23.01",
    size: "5 MB",
    size_raw: 5242880,
    uninstall_string: '"C:\\Program Files\\7-Zip\\Uninstall.exe"',
  },
  {
    name: "Google Chrome",
    publisher: "Google LLC",
    version: "119.0",
    size: "300 MB",
    size_raw: 314572800,
    uninstall_string: "MsiExec.exe /X{CHROME-GUID}",
  },
];

describe("softwareView Module", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("filterSoftwareList Helper", () => {
    it("returns full list when query is empty", () => {
      expect(filterSoftwareList(mockSoftware, "")).toHaveLength(3);
      expect(filterSoftwareList(mockSoftware, "   ")).toHaveLength(3);
    });

    it("filters software by program name", () => {
      const result = filterSoftwareList(mockSoftware, "Firefox");
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("Mozilla Firefox");
    });

    it("filters software by publisher", () => {
      const result = filterSoftwareList(mockSoftware, "Google");
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("Google Chrome");
    });

    it("performs case-insensitive matching", () => {
      const result = filterSoftwareList(mockSoftware, "7-ZIP");
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("7-Zip 23.01");
    });
  });

  describe("sortSoftwareList Helper", () => {
    it("sorts by name ascending", () => {
      const sorted = sortSoftwareList(mockSoftware, "name", true);
      expect(sorted[0].name).toBe("7-Zip 23.01");
      expect(sorted[1].name).toBe("Google Chrome");
      expect(sorted[2].name).toBe("Mozilla Firefox");
    });

    it("sorts by name descending", () => {
      const sorted = sortSoftwareList(mockSoftware, "name", false);
      expect(sorted[0].name).toBe("Mozilla Firefox");
      expect(sorted[1].name).toBe("Google Chrome");
      expect(sorted[2].name).toBe("7-Zip 23.01");
    });

    it("sorts by numerical raw size ascending", () => {
      const sorted = sortSoftwareList(mockSoftware, "size", true);
      expect(sorted[0].name).toBe("7-Zip 23.01"); // 5MB
      expect(sorted[1].name).toBe("Mozilla Firefox"); // 150MB
      expect(sorted[2].name).toBe("Google Chrome"); // 300MB
    });

    it("sorts by numerical raw size descending", () => {
      const sorted = sortSoftwareList(mockSoftware, "size", false);
      expect(sorted[0].name).toBe("Google Chrome");
      expect(sorted[1].name).toBe("Mozilla Firefox");
      expect(sorted[2].name).toBe("7-Zip 23.01");
    });
  });

  describe("calculateContextMenuPosition Helper", () => {
    it("returns cursor coordinates when within viewport bounds", () => {
      const pos = calculateContextMenuPosition(100, 200, 1920, 1080);
      expect(pos).toEqual({ x: 100, y: 200 });
    });

    it("clamps position to stay inside right viewport boundary", () => {
      const pos = calculateContextMenuPosition(1900, 200, 1920, 1080, 180, 100);
      expect(pos.x).toBe(1730); // 1920 - 180 - 10
      expect(pos.y).toBe(200);
    });

    it("clamps position to stay inside bottom viewport boundary", () => {
      const pos = calculateContextMenuPosition(100, 1050, 1920, 1080, 180, 100);
      expect(pos.x).toBe(100);
      expect(pos.y).toBe(970); // 1080 - 100 - 10
    });
  });

  describe("renderSoftwareList escaping", () => {
    it("renders hostile registry values as text, not markup", () => {
      // DisplayName/Publisher/DisplayVersion are written by whatever installed the program.
      document.body.innerHTML = `
        <input id="software-search" value="" />
        <table><tbody id="software-list-body"></tbody></table>
      `;
      setAllSoftware([
        {
          name: "<script>alert(1)</script>",
          publisher: "<img src=x onerror=alert(2)>",
          version: '1.0"><b>x</b>',
          size: "1 MB",
          size_raw: 1048576,
          uninstall_string: "",
        },
      ]);

      renderSoftwareList();

      const tbody = document.getElementById("software-list-body")!;
      const row = tbody.querySelector("tr")!;
      const cells = row.querySelectorAll("td");
      expect(tbody.querySelector("script, img, b")).toBeNull();
      expect(cells[0].textContent).toBe("<script>alert(1)</script>");
      expect(cells[1].textContent).toBe("<img src=x onerror=alert(2)>");
      expect(cells[2].textContent).toBe('1.0"><b>x</b>');
      expect(row.getAttribute("data-name")).toBe("<script>alert(1)</script>");
      expect(row.getAttribute("data-publisher")).toBe("<img src=x onerror=alert(2)>");
    });
  });

  describe("context menu", () => {
    it("opens on right click and uninstalls the chosen program after confirmation", async () => {
      document.body.innerHTML = `
        <table><tbody id="software-list-body"></tbody></table>
        <div id="software-context-menu" class="context-menu hidden">
          <button id="soft-ctx-uninstall"></button>
        </div>`;
      initializeSoftwareView();
      await Promise.resolve();
      setAllSoftware(mockSoftware);
      renderSoftwareList("name", true);
      const menu = document.getElementById("software-context-menu")!;
      const row = document.querySelector<HTMLElement>(".software-row")!;
      const button = document.getElementById("soft-ctx-uninstall")!;

      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      expect(menu.classList.contains("hidden")).toBe(false);

      const confirmMock = vi.fn().mockReturnValue(false);
      vi.stubGlobal("confirm", confirmMock);
      button.click();
      expect(menu.classList.contains("hidden")).toBe(true);
      expect(invoke).not.toHaveBeenCalledWith("uninstall_software", expect.anything());

      confirmMock.mockReturnValue(true);
      button.click();
      expect(invoke).toHaveBeenCalledWith("uninstall_software", { name: row.dataset.name });
      vi.unstubAllGlobals();
    });
  });
});
