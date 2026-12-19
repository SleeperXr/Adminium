/**
 * @file powerControls.ts - Power Settings Buttons & Fast Startup Handlers
 */

import { invoke } from "@tauri-apps/api/core";

export function setupPowerControlHandlers(): void {
  document.querySelectorAll<HTMLElement>(".segmented-control").forEach((control) => {
    const settingKey = control.dataset.setting;
    control.querySelectorAll<HTMLButtonElement>(".btn-segment").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const val = parseInt(btn.dataset.value || "0", 10);
        try {
          if (settingKey) {
            await invoke("set_button_action", { typeKey: settingKey, valueIndex: val });
          }
        } catch (err) {
          console.error(`Failed to set power setting ${settingKey}:`, err);
        }
      });
    });
  });

  const fastStartTgl = document.getElementById("fast-start-toggle") as HTMLInputElement | null;
  if (fastStartTgl) {
    fastStartTgl.addEventListener("change", async () => {
      try {
        await invoke("set_fast_start", { enabled: fastStartTgl.checked });
      } catch (err) {
        console.error("Failed to set fast start:", err);
        fastStartTgl.checked = !fastStartTgl.checked;
      }
    });
  }

  document.getElementById("btn-open-power-cpl")?.addEventListener("click", () => {
    invoke("open_power_control_panel").catch((err) => console.error(err));
  });
}
