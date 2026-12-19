// @vitest-environment jsdom
/**
 * @file tableGrid.test.ts - Disk table context menu and column sorting against the real markup
 *
 * The context menu lives in index.html and the table in views/disk.html. Both
 * are loaded as shipped, so a renamed id on either side fails here instead of
 * silently leaving the right-click or the column headers without a handler.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.fn((..._args: unknown[]) => Promise.resolve(undefined));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import indexHtml from "../../../index.html?raw";
import diskView from "../../views/disk.html?raw";
import type { ScanNode } from "../../types";
import { setRootNode } from "./navigationTree";
import { renderTable, setupContextMenu, setupSorting } from "./tableGrid";

function node(name: string, path: string, isDir: boolean, size: number): ScanNode {
  return {
    name,
    path,
    is_dir: isDir,
    size,
    children: [],
    extension: "",
    item_count: 0,
    dir_count: 0,
    files_count: 0,
    folders_count: 0,
    mtime: 0,
  };
}

/** Mounts the disk view plus the shared context menu from index.html. */
function mountDiskView(): void {
  const page = new DOMParser().parseFromString(indexHtml, "text/html");
  document.body.innerHTML = diskView;
  document.body.appendChild(page.getElementById("context-menu")!);
}

function rowNames(): string[] {
  return Array.from(
    document.querySelectorAll("#table-body tr .node-name-wrapper span:last-child")
  ).map((el) => el.textContent ?? "");
}

function rowFor(name: string): HTMLTableRowElement {
  const row = Array.from(document.querySelectorAll<HTMLTableRowElement>("#table-body tr")).find(
    (tr) => tr.querySelector(".node-name-wrapper span:last-child")?.textContent === name
  );
  if (!row) throw new Error(`row ${name} not rendered`);
  return row;
}

const menu = () => document.getElementById("context-menu")!;

describe("disk table", () => {
  const writeText = vi.fn((_text: string) => Promise.resolve());

  beforeEach(() => {
    invokeMock.mockClear();
    writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    mountDiskView();
    const root = node("freigabe", "E:\\freigabe", true, 300);
    root.children = [
      node("Bravo", "E:\\freigabe\\Bravo", true, 200),
      node("Alpha", "E:\\freigabe\\Alpha", true, 100),
      node("movie.cpk", "E:\\freigabe\\movie.cpk", false, 50),
    ];
    setRootNode(root);
    setupContextMenu();
    setupSorting();
    renderTable();
  });

  describe("context menu", () => {
    it("opens on a right-click on a row", () => {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 60,
      });
      rowFor("Alpha").dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(menu().classList.contains("hidden")).toBe(false);
      expect(menu().style.left).toBe("40px");
      expect(menu().style.top).toBe("60px");
    });

    it("opens a folder in Explorer", () => {
      rowFor("Alpha").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      document.getElementById("ctx-open-explorer")!.click();

      expect(invokeMock).toHaveBeenCalledWith("open_in_explorer", {
        path: "E:\\freigabe\\Alpha",
        isDir: true,
      });
      expect(menu().classList.contains("hidden")).toBe(true);
    });

    it("selects a file in Explorer instead of opening it", () => {
      rowFor("movie.cpk").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      document.getElementById("ctx-open-explorer")!.click();

      expect(invokeMock).toHaveBeenCalledWith("open_in_explorer", {
        path: "E:\\freigabe\\movie.cpk",
        isDir: false,
      });
    });

    it("copies the path of the clicked row", () => {
      rowFor("Bravo").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      document.getElementById("ctx-copy-path")!.click();

      expect(writeText).toHaveBeenCalledWith("E:\\freigabe\\Bravo");
      expect(menu().classList.contains("hidden")).toBe(true);
    });

    it("closes on a click elsewhere", () => {
      rowFor("Alpha").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));

      expect(menu().classList.contains("hidden")).toBe(true);
    });
  });

  describe("column sorting", () => {
    const header = (col: string) =>
      document.querySelector<HTMLElement>(`#scan-table th[data-sort="${col}"]`)!;

    it("sorts by name when the name header is clicked and marks the direction", () => {
      expect(rowNames()).toEqual(["Bravo", "Alpha", "movie.cpk"]);

      header("name").click();

      expect(rowNames()).toEqual(["Alpha", "Bravo", "movie.cpk"]);
      expect(header("name").classList.contains("asc")).toBe(true);
      expect(header("size").classList.contains("desc")).toBe(false);

      header("name").click();

      expect(rowNames()).toEqual(["Bravo", "Alpha", "movie.cpk"]);
      expect(header("name").classList.contains("desc")).toBe(true);
    });
  });
});
