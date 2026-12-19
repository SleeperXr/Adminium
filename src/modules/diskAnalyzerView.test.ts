// @vitest-environment jsdom
/**
 * @file diskAnalyzerView.test.ts - Unit Tests for Disk Storage Analyzer Submodules
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  navState,
  setRootNode,
  getCurrentNode,
  getHistoryStack,
  navigateUp,
} from "./diskAnalyzer/navigationTree";
import { renderTopFiles } from "./diskAnalyzer/tableRenderer";
import type { ScanNode } from "../types";

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

function createMockNode(partial: Partial<ScanNode> = {}): ScanNode {
  return {
    name: "test",
    path: "C:\\test",
    is_dir: true,
    size: 1000,
    children: [],
    extension: "",
    item_count: 0,
    dir_count: 0,
    files_count: 0,
    folders_count: 0,
    mtime: 1700000000,
    ...partial,
  };
}

describe("DiskAnalyzer NavigationTree Submodule", () => {
  beforeEach(() => {
    setRootNode(null);
  });

  it("initializes with null root and empty history stack", () => {
    expect(getCurrentNode()).toBeNull();
    expect(getHistoryStack()).toEqual([]);
  });

  it("sets root node and updates current node", () => {
    const mockRoot = createMockNode({
      name: "C:",
      path: "C:\\",
      size: 107374182400,
      item_count: 500,
      dir_count: 50,
    });

    setRootNode(mockRoot);
    expect(getCurrentNode()).toBe(mockRoot);
    expect(getHistoryStack()).toHaveLength(0);
  });

  it("navigates up correctly using history stack", () => {
    const mockRoot = createMockNode({
      name: "C:",
      path: "C:\\",
      size: 1000000,
    });
    const mockChild = createMockNode({
      name: "Windows",
      path: "C:\\Windows",
      size: 500000,
    });

    setRootNode(mockRoot);
    navState.historyStack.push(mockRoot);
    navState.currentNode = mockChild;

    let rendered = false;
    navigateUp(() => {
      rendered = true;
    });

    expect(getCurrentNode()).toBe(mockRoot);
    expect(getHistoryStack()).toHaveLength(0);
    expect(rendered).toBe(true);
  });
});

describe("DiskAnalyzer TableRenderer Submodule", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="top-files-list"></div>
      <div id="top-files-toggle-btn" class="active"></div>
      <div id="top-files-chevron"></div>
    `;
  });

  it("renders empty state when top files is empty", () => {
    renderTopFiles([], () => {});
    const list = document.getElementById("top-files-list");
    expect(list?.innerHTML).toContain("Keine großen Dateien gefunden");
  });

  it("renders top file item rows with correct formatting", () => {
    const mockFiles: { name: string; path: string; size: number }[] = [
      {
        name: "virtual_disk.vhdx",
        path: "C:\\VMs\\virtual_disk.vhdx",
        size: 53687091200,
      },
      {
        name: "installer.iso",
        path: "C:\\Downloads\\installer.iso",
        size: 4294967296,
      },
    ];

    let openedPath = "";
    renderTopFiles(mockFiles, (p) => {
      openedPath = p;
    });

    const list = document.getElementById("top-files-list");
    expect(list?.querySelectorAll(".top-file-item")).toHaveLength(2);
    expect(list?.innerHTML).toContain("virtual_disk.vhdx");
    expect(list?.innerHTML).toContain("50.0 GB");

    const firstBtn = list?.querySelector(".open-top-file-btn") as HTMLButtonElement | null;
    firstBtn?.click();
    expect(openedPath).toBe("C:\\VMs\\virtual_disk.vhdx");
  });
});
