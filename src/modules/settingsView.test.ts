// @vitest-environment jsdom
/**
 * @file settingsView.test.ts - Unit Tests for Settings Submodules
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { calculateClampedZoom, applyZoomScale } from "./settings/zoomScale";
import { DEFAULT_APP_SETTINGS, getAppSettings, setAppSettings } from "./settings/storage";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue({}),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

describe("Settings ZoomScale Submodule", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div class="app-layout"></div>`;
  });

  it("clamps zoom scale between 80% and 200%", () => {
    expect(calculateClampedZoom(50)).toBe(80);
    expect(calculateClampedZoom(100)).toBe(100);
    expect(calculateClampedZoom(150)).toBe(150);
    expect(calculateClampedZoom(300)).toBe(200);
  });

  it("applies zoom style to .app-layout element", () => {
    applyZoomScale(125);
    const layout = document.querySelector(".app-layout") as HTMLElement | null;
    expect(layout?.style.zoom).toBe("1.25");
  });

  it("falls back to body zoom when .app-layout is missing", () => {
    document.body.innerHTML = `<div></div>`;
    applyZoomScale(90);
    expect(document.body.style.zoom).toBe("0.9");
  });
});

describe("Settings Storage Submodule", () => {
  it("initializes with default app settings", () => {
    const settings = getAppSettings();
    expect(settings.SCROLL_SPEED).toBe(DEFAULT_APP_SETTINGS.SCROLL_SPEED);
    expect(settings.UI_SCALE).toBe(100);
    expect(settings.HUB_ENABLED).toBe(true);
    expect(settings.CUSTOM_SHORTCUTS).toContain("taskmgr");
  });

  it("updates and retrieves modified settings", () => {
    setAppSettings({ UI_SCALE: 120, HUB_ENABLED: false });
    const updated = getAppSettings();
    expect(updated.UI_SCALE).toBe(120);
    expect(updated.HUB_ENABLED).toBe(false);
  });
});
