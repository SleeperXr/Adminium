// @vitest-environment jsdom
/**
 * @file navigationTree.test.ts - Unit Tests for Disk Analyzer Navigation Tree
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  setRootNode,
  getCurrentNode,
  setCurrentNode,
  getHistoryStack,
  getRootNode,
  navigateInto,
  navigateUp,
  navigateToPath,
  updateBreadcrumbs,
  normalizeRootSegment,
  appendPathSegment,
  parsePathSegments,
} from "./navigationTree";
import type { ScanNode } from "../../types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd, args) => {
    if (cmd === "get_children") {
      return Promise.resolve([
        { name: "subfolder", path: `${args.path}\\subfolder`, is_dir: true, size: 500 },
      ]);
    }
    if (cmd === "get_node_by_path") {
      return Promise.resolve({
        name: "target",
        path: args.path,
        is_dir: true,
        size: 1000,
      });
    }
    return Promise.resolve(null);
  }),
}));

describe("navigationTree module", () => {
  const rootNode: ScanNode = {
    name: "C:",
    path: "C:\\",
    is_dir: true,
    size: 5000,
    item_count: 50,
    children: [],
  } as unknown as ScanNode;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="disk-path-card">
        <div id="disk-breadcrumbs"></div>
      </div>
    `;
    setRootNode(rootNode);
    vi.clearAllMocks();
  });

  describe("State Accessors", () => {
    it("sets and gets root node and resets history", () => {
      expect(getRootNode()).toEqual(rootNode);
      expect(getCurrentNode()).toEqual(rootNode);
      expect(getHistoryStack()).toEqual([]);
    });

    it("sets current node independently", () => {
      const child: ScanNode = {
        name: "Child",
        path: "C:\\Child",
        is_dir: true,
      } as unknown as ScanNode;
      setCurrentNode(child);
      expect(getCurrentNode()).toEqual(child);
    });
  });

  describe("Navigation Flow", () => {
    it("navigates into directory and invokes render callback", async () => {
      const childDir: ScanNode = {
        name: "Users",
        path: "C:\\Users",
        is_dir: true,
        size: 2000,
        item_count: 20,
      } as unknown as ScanNode;

      const renderSpy = vi.fn();
      await navigateInto(childDir, renderSpy);

      expect(getCurrentNode()).toEqual(childDir);
      expect(getHistoryStack().length).toBe(1);
      expect(renderSpy).toHaveBeenCalled();
    });

    it("navigates up the history stack", async () => {
      const childDir: ScanNode = {
        name: "Users",
        path: "C:\\Users",
        is_dir: true,
        size: 2000,
      } as unknown as ScanNode;

      const renderSpy = vi.fn();
      await navigateInto(childDir, renderSpy);
      expect(getCurrentNode()).toEqual(childDir);

      navigateUp(renderSpy);
      expect(getCurrentNode()).toEqual(rootNode);
      expect(getHistoryStack().length).toBe(0);
    });

    it("navigates to path dynamically resolving hierarchy", async () => {
      const renderSpy = vi.fn();
      await navigateToPath("C:\\Users\\Markus", renderSpy);

      expect(getCurrentNode()?.path).toBe("C:\\Users\\Markus");
      expect(renderSpy).toHaveBeenCalled();
    });
  });

  describe("updateBreadcrumbs", () => {
    it("renders clickable breadcrumbs for the current node path", () => {
      const childDir: ScanNode = {
        name: "Markus",
        path: "C:\\Users\\Markus",
        is_dir: true,
      } as unknown as ScanNode;
      setCurrentNode(childDir);

      const navSpy = vi.fn();
      updateBreadcrumbs(navSpy);

      const container = document.getElementById("disk-breadcrumbs");
      const buttons = container?.querySelectorAll("button");
      expect(buttons?.length).toBeGreaterThan(0);

      // Trigger click on first segment
      buttons?.[0].click();
      expect(navSpy).toHaveBeenCalled();
    });

    it("hides path card when currentNode is null", () => {
      setCurrentNode(null);
      updateBreadcrumbs(vi.fn());
      const pathCard = document.getElementById("disk-path-card");
      expect(pathCard?.classList.contains("hidden")).toBe(true);
    });
  });

  describe("Path Parsing Helpers", () => {
    it("normalizes root drive segment with trailing separator", () => {
      expect(normalizeRootSegment("C:", "\\")).toBe("C:\\");
      expect(normalizeRootSegment("", "/")).toBe("/");
      expect(normalizeRootSegment("usr", "/")).toBe("usr");
    });

    it("appends path segments accurately", () => {
      expect(appendPathSegment("C:\\", "Users", "\\")).toBe("C:\\Users");
      expect(appendPathSegment("C:\\Users", "Markus", "\\")).toBe("C:\\Users\\Markus");
      expect(appendPathSegment("/", "var", "/")).toBe("/var");
      expect(appendPathSegment("/var", "log", "/")).toBe("/var/log");
    });

    it("parses full Windows and Unix paths into segments", () => {
      const winResult = parsePathSegments("C:\\Users\\Markus\\Documents");
      expect(winResult.separator).toBe("\\");
      expect(winResult.segments).toHaveLength(4);
      expect(winResult.segments[0]).toEqual({ name: "C:\\", path: "C:\\" });
      expect(winResult.segments[1]).toEqual({ name: "Users", path: "C:\\Users" });
      expect(winResult.segments[2]).toEqual({ name: "Markus", path: "C:\\Users\\Markus" });
      expect(winResult.segments[3]).toEqual({
        name: "Documents",
        path: "C:\\Users\\Markus\\Documents",
      });

      const unixResult = parsePathSegments("/var/log/nginx");
      expect(unixResult.separator).toBe("/");
      expect(unixResult.segments[0]).toEqual({ name: "/", path: "/" });
      expect(unixResult.segments[1]).toEqual({ name: "var", path: "/var" });
    });
  });
});
