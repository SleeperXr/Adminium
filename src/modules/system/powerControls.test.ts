// @vitest-environment jsdom
/**
 * @file powerControls.test.ts - Power controls against the real view markup
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import systemHtml from "../../views/system.html?raw";
import { refreshPowerSettings } from "./powerCard";
import { setupPowerControlHandlers } from "./powerControls";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const settings = {
  button: "Herunterfahren",
  lid: "Nichts tun",
  fastStart: true,
  plans: [{ guid: "381b4222-f694-41f0-9685-ff5bb260df2e", name: "Ausbalanciert", active: true }],
};

describe("power controls", () => {
  beforeEach(() => {
    document.body.innerHTML = systemHtml;
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd) =>
      cmd === "get_power_settings" ? settings : undefined
    );
    setupPowerControlHandlers();
  });

  it("opens and closes the drawer", () => {
    const drawer = document.getElementById("power-details-drawer")!;
    const button = document.getElementById("power-expand-btn")!;
    button.click();
    expect(drawer.classList.contains("collapsed")).toBe(false);
    button.click();
    expect(drawer.classList.contains("collapsed")).toBe(true);
  });

  it("marks the current actions", async () => {
    await refreshPowerSettings();
    const active = (id: string) => document.querySelector(`#${id} .active`)?.textContent;
    expect(active("action-power-btn")).toBe("Herunterfahren");
    expect(active("action-lid-close")).toBe("Nichts tun");
  });

  it("sends the chosen action and reads the result past the cache", async () => {
    document.querySelector<HTMLElement>('#action-lid-close [data-value="2"]')!.click();
    await vi.waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("get_power_settings", { force: true })
    );
    expect(invokeMock).toHaveBeenCalledWith("set_button_action", { typeKey: "lid", valueIndex: 2 });
  });

  it("opens the Windows power options", () => {
    document.getElementById("win-power-settings-btn")!.click();
    expect(invokeMock).toHaveBeenCalledWith("open_power_control_panel");
  });
});
