/**
 * @file powerCard.ts - Power Schemes and Power Settings Renderer
 */

import { invoke } from "@tauri-apps/api/core";

export function setSegmentedControlActive(controlId: string, val: string): void {
  const control = document.getElementById(controlId);
  if (!control) return;
  control.querySelectorAll<HTMLButtonElement>(".btn-segment").forEach((btn) => {
    const btnVal = btn.dataset.value;
    if (btnVal === val || String(btnVal) === String(val)) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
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
        <input type="radio" name="power-plan" value="${plan.guid}" ${checked} />
        <span>${plan.name}</span>
      </label>
    `;
  });
  list.innerHTML = html;

  list.querySelectorAll('input[type="radio"]').forEach((el) => {
    el.addEventListener("change", async (e) => {
      const guid = (e.target as HTMLInputElement).value;
      try {
        await invoke("set_power_plan", { guid });
        setTimeout(refreshPowerSettings, 500);
      } catch (err) {
        console.error("Failed to set power plan:", err);
      }
    });
  });
}

export async function refreshPowerSettings(): Promise<void> {
  try {
    const power: any = await invoke("get_power_settings");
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
