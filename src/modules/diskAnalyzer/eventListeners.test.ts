// @vitest-environment jsdom
/**
 * @file eventListeners.test.ts - Scan method info popover against the real view markup
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import diskView from "../../views/disk.html?raw";
import type { ScanNode } from "../../types";
import { setupPathBarButtons, setupScanMethodInfoPopover } from "./eventListeners";
import { setCurrentNode, setRootNode } from "./navigationTree";

describe("setupScanMethodInfoPopover", () => {
  beforeEach(() => {
    document.body.innerHTML = diskView;
    setupScanMethodInfoPopover();
  });

  const popover = () => document.getElementById("scan-method-popover")!;
  const icon = () => document.getElementById("scan-method-info-icon")!;

  it("opens the popover on a click on the info icon and closes it on a second click", () => {
    expect(popover().classList.contains("hidden")).toBe(true);
    icon().click();
    expect(popover().classList.contains("hidden")).toBe(false);
    expect(popover().textContent).toContain("MFT Scan");
    icon().click();
    expect(popover().classList.contains("hidden")).toBe(true);
  });

  it("closes on a click outside but stays open on a click inside", () => {
    icon().click();
    popover()
      .querySelector("li")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(popover().classList.contains("hidden")).toBe(false);
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(popover().classList.contains("hidden")).toBe(true);
  });

  it("binds only once when the view is set up again", () => {
    setupScanMethodInfoPopover();
    icon().click();
    expect(popover().classList.contains("hidden")).toBe(false);
  });
});

describe("setupPathBarButtons", () => {
  const writeText = vi.fn((_text: string) => Promise.resolve());
  const folder = (path: string) =>
    ({ name: path, path, is_dir: true, children: [] }) as unknown as ScanNode;

  beforeEach(() => {
    vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
    writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    document.body.innerHTML = diskView;
    setRootNode(folder("E:\\"));
    setupPathBarButtons();
  });

  it("opens the folder shown in the table in Explorer", () => {
    setCurrentNode(folder("E:\\freigabe"));
    document.getElementById("btn-path-explorer")!.click();

    expect(invoke).toHaveBeenCalledWith("open_in_explorer", { path: "E:\\freigabe", isDir: true });
  });

  it("copies the path of the folder shown in the table", () => {
    setCurrentNode(folder("E:\\freigabe"));
    document.getElementById("btn-path-copy")!.click();

    expect(writeText).toHaveBeenCalledWith("E:\\freigabe");
  });

  it("does nothing before a scan", () => {
    setRootNode(null);
    document.getElementById("btn-path-explorer")!.click();
    document.getElementById("btn-path-copy")!.click();

    expect(invoke).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
});
