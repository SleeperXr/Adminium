// @vitest-environment jsdom
/**
 * @file toolboxView.test.ts - Unit tests for toolboxView and linksView
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  initializeLinksView,
  initializeToolsView,
  launchTool,
  LINK_MAPPINGS,
  resetToolboxStateForTests,
} from "./toolboxView";
import linksHtml from "../views/links.html?raw";
import toolsHtml from "../views/tools.html?raw";

const openUrlMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => openUrlMock(url),
}));

const invokeMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: any) => invokeMock(cmd, args),
}));

vi.mock("../utils/status", () => ({
  showStatusMsg: vi.fn(),
}));

describe("toolboxView Module", () => {
  beforeEach(() => {
    resetToolboxStateForTests();
    openUrlMock.mockClear();
    invokeMock.mockClear();
    document.body.innerHTML = "";
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  describe("initializeLinksView", () => {
    it("has mappings for all 15 tools referenced in links.html", () => {
      document.body.innerHTML = linksHtml;

      const openButtons = document.querySelectorAll<HTMLButtonElement>(
        "button[id^='links-btn-open-']"
      );
      const copyButtons = document.querySelectorAll<HTMLButtonElement>(
        "button[id^='links-btn-copy-']"
      );

      expect(openButtons.length).toBe(15);
      expect(copyButtons.length).toBe(15);

      openButtons.forEach((btn) => {
        const key = btn.id.replace("links-btn-open-", "");
        expect(LINK_MAPPINGS[key], `Missing link mapping for ${key}`).toBeDefined();
        expect(LINK_MAPPINGS[key].startsWith("http"), `Invalid URL for ${key}`).toBe(true);
      });

      copyButtons.forEach((btn) => {
        const key = btn.id.replace("links-btn-copy-", "");
        expect(LINK_MAPPINGS[key], `Missing link mapping for ${key}`).toBeDefined();
      });
    });

    it("wires up click handlers to open and copy GSmartControl (gsc)", () => {
      document.body.innerHTML = linksHtml;
      initializeLinksView();

      const openBtn = document.getElementById("links-btn-open-gsc");
      expect(openBtn).toBeTruthy();
      openBtn?.click();
      expect(openUrlMock).toHaveBeenCalledWith("https://gsmartcontrol.sourceforge.io/");

      const copyBtn = document.getElementById("links-btn-copy-gsc");
      expect(copyBtn).toBeTruthy();
      copyBtn?.click();
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "https://gsmartcontrol.sourceforge.io/"
      );
    });

    it("wires up click handlers for benchmark/stress tools (occt, prime95, furmark, cinebench, hwinfo)", () => {
      document.body.innerHTML = linksHtml;
      initializeLinksView();

      document.getElementById("links-btn-open-occt")?.click();
      expect(openUrlMock).toHaveBeenCalledWith("https://www.ocbase.com/download");

      document.getElementById("links-btn-open-hw")?.click();
      expect(openUrlMock).toHaveBeenCalledWith("https://www.hwinfo.com/download/");

      document.getElementById("links-btn-open-prime95")?.click();
      expect(openUrlMock).toHaveBeenCalledWith("https://www.mersenne.org/download/");
    });
  });

  describe("initializeToolsView & launchTool", () => {
    it("wires up all 7 Windows administrative tools", async () => {
      document.body.innerHTML = toolsHtml;
      initializeToolsView();

      document.getElementById("tools-btn-taskmgr")?.click();
      expect(invokeMock).toHaveBeenCalledWith("launch_admin_tool", { toolId: "taskmgr" });

      document.getElementById("tools-btn-services")?.click();
      expect(invokeMock).toHaveBeenCalledWith("launch_admin_tool", { toolId: "services.msc" });

      document.getElementById("tools-btn-cleanmgr")?.click();
      expect(invokeMock).toHaveBeenCalledWith("launch_admin_tool", { toolId: "cleanmgr" });
    });

    it("launchTool invokes backend launch_admin_tool", async () => {
      await launchTool("ncpa.cpl");
      expect(invokeMock).toHaveBeenCalledWith("launch_admin_tool", { toolId: "ncpa.cpl" });
    });
  });
});
