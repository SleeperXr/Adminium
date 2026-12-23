/**
 * @file powerControls.ts - Power Settings Buttons & Fast Startup Handlers
 */

import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../../utils/errors";
import { showStatusMsg } from "../../utils/status";
import { refreshPowerSettings } from "./powerCard";

function reportFailure(err: unknown): void {
  console.error("Failed to change power settings:", err);
  showStatusMsg(`Energie-Einstellung nicht geändert: ${errorMessage(err)}`);
}

function setupDrawerToggle(): void {
  const button = document.getElementById("power-expand-btn");
  const drawer = document.getElementById("power-details-drawer");
  if (!button || !drawer) return;

  const setOpen = (open: boolean) => {
    drawer.classList.toggle("collapsed", !open);
    // Collapsed content is only invisible; inert keeps it out of the tab order.
    drawer.toggleAttribute("inert", !open);
    button.setAttribute("aria-expanded", `${open}`);
  };
  setOpen(false);
  button.addEventListener("click", () => setOpen(drawer.classList.contains("collapsed")));
}

export function setupPowerControlHandlers(): void {
  setupDrawerToggle();

  document.querySelectorAll<HTMLElement>(".segmented-control[data-setting]").forEach((control) => {
    const typeKey = control.dataset.setting;
    control.querySelectorAll<HTMLButtonElement>(".segment-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await invoke("set_button_action", { typeKey, valueIndex: Number(btn.dataset.value) });
        } catch (err) {
          reportFailure(err);
        }
        await refreshPowerSettings(true);
      });
    });
  });

  const fastStartTgl = document.getElementById("fast-start-toggle") as HTMLInputElement | null;
  fastStartTgl?.addEventListener("change", async () => {
    try {
      await invoke("set_fast_start", { enabled: fastStartTgl.checked });
    } catch (err) {
      reportFailure(err);
    }
    await refreshPowerSettings(true);
  });

  document.getElementById("win-power-settings-btn")?.addEventListener("click", () => {
    invoke("open_power_control_panel").catch(reportFailure);
  });
}
