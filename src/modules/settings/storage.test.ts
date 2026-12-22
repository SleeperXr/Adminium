// @vitest-environment jsdom
/**
 * @file storage.test.ts - Settings survive a restart
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import settingsHtml from "../../views/settings.html?raw";
import { getAppSettings, loadAppSettings, saveAppSettings } from "./storage";
import { setupSettingsEventListeners } from "./eventListeners";
import { setupShortcutsModalHandlers } from "./shortcutsModal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../liveMonitor", () => ({ startVitalStatsPolling: vi.fn() }));
vi.mock("./updateServer", () => ({ setupUpdateServerHandlers: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const input = (id: string) => document.getElementById(id) as HTMLInputElement;

describe("app settings", () => {
  let stored: unknown;
  let autostart: boolean;

  beforeEach(() => {
    stored = {};
    autostart = true;
    document.body.innerHTML = `${settingsHtml}<div id="tools-drawer-handle"></div>`;
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd, args: any) => {
      if (cmd === "load_app_settings") return stored;
      if (cmd === "save_app_settings") stored = args.settings;
      if (cmd === "get_autostart_status") return autostart;
      if (cmd === "set_autostart_status") autostart = args.enabled;
      return undefined;
    });
  });

  it("applies saved values and saves them unchanged", async () => {
    stored = {
      SCROLL_SPEED: "7",
      UI_SCALE: "120",
      REFRESH_RATE: "5000",
      HUB_ENABLED: false,
      CUSTOM_SHORTCUTS: ["regedit"],
    };
    const before = structuredClone(stored);
    await loadAppSettings();

    expect(getAppSettings().SCROLL_SPEED).toBe("7");
    expect(input("settings-ui-scale").value).toBe("120");
    expect(document.getElementById("tools-drawer-handle")?.classList).toContain("hidden");

    await saveAppSettings();
    expect(stored).toMatchObject(before as object);
  });

  it("shows and switches the real autostart entry", async () => {
    setupSettingsEventListeners();
    setupShortcutsModalHandlers();
    const toggle = input("settings-autostart-toggle");
    await vi.waitFor(() => expect(toggle.checked).toBe(true));

    toggle.click();
    await vi.waitFor(() => expect(autostart).toBe(false));
  });
});
