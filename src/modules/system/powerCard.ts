/**
 * @file powerCard.ts - Power Schemes and Power Settings Renderer
 */

import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../../utils/errors";
import { escapeHtml } from "../../utils/html";
import { showStatusMsg } from "../../utils/status";

/** Marks the button whose label the backend reports as the current action. */
export function setSegmentedControlActive(controlId: string, action: string): void {
  document.querySelectorAll<HTMLButtonElement>(`#${controlId} .segment-btn`).forEach((btn) => {
    btn.classList.toggle("active", btn.textContent?.trim() === action);
  });
}

export function renderPowerPlansList(plans: any[]): void {
  const list = document.getElementById("power-plans-list");
  if (!list) return;
  let html = "";
  plans.forEach((plan: any) => {
    const checked = plan.active ? "checked" : "";
    html += `
      <label class="power-radio-item">
        <input type="radio" name="power-plan" value="${escapeHtml(plan.guid)}" ${checked} />
        <span>${escapeHtml(plan.name)}</span>
      </label>
    `;
  });
  list.innerHTML = html;

  list.querySelectorAll('input[type="radio"]').forEach((el) => {
    el.addEventListener("change", async (e) => {
      const guid = (e.target as HTMLInputElement).value;
      try {
        await invoke("set_power_plan", { guid });
      } catch (err) {
        console.error("Failed to set power plan:", err);
        showStatusMsg(`Energiesparplan nicht geändert: ${errorMessage(err)}`);
      }
      await refreshPowerSettings(true);
    });
  });
}

/** `force` skips the backend's cache, needed right after a change. */
export async function refreshPowerSettings(force = false): Promise<void> {
  try {
    const power: any = await invoke("get_power_settings", { force });
    const valEl = document.getElementById("power-plan-val");
    if (valEl) {
      valEl.textContent = power.plans.find((p: any) => p.active)?.name || "Unbekannt";
    }
    renderPowerPlansList(power.plans);
    const fastStartTgl = document.getElementById("fast-start-toggle") as HTMLInputElement | null;
    if (fastStartTgl) fastStartTgl.checked = power.fastStart;
    setSegmentedControlActive("action-power-btn", power.button);
    setSegmentedControlActive("action-lid-close", power.lid);
  } catch (err) {
    console.error("Failed to refresh power settings:", err);
  }
}
