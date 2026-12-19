/**
 * @file eventListeners.ts - Settings View Event Listeners Initialization
 */

import { invoke } from "@tauri-apps/api/core";
import { startVitalStatsPolling } from "../liveMonitor";
import { setupShortcutsModalHandlers } from "./shortcutsModal";
import { loadAppSettings, saveAppSettings } from "./storage";
import { applyZoomScale } from "./zoomScale";

let isSettingsInitialized = false;
let zoomDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export function setupSettingsEventListeners(): void {
  if (isSettingsInitialized) return;
  isSettingsInitialized = true;

  loadAppSettings();

  // 1. Scroll Speed
  const scrollInput = document.getElementById("settings-scroll-speed") as HTMLInputElement | null;
  const scrollVal = document.getElementById("settings-scroll-speed-val");
  scrollInput?.addEventListener("input", (e) => {
    const val = (e.target as HTMLInputElement).value;
    if (scrollVal) scrollVal.textContent = val;
  });
  scrollInput?.addEventListener("change", () => {
    saveAppSettings();
  });

  // 2. UI Scale (Zoom)
  const scaleInput = document.getElementById("settings-ui-scale") as HTMLInputElement | null;
  const scaleVal = document.getElementById("settings-ui-scale-val");

  scaleInput?.addEventListener("input", (e) => {
    const val = (e.target as HTMLInputElement).value;
    if (scaleVal) scaleVal.textContent = `${val}%`;

    if (zoomDebounceTimer) clearTimeout(zoomDebounceTimer);
    zoomDebounceTimer = setTimeout(() => {
      applyZoomScale(parseInt(val, 10));
      saveAppSettings();
    }, 150);
  });

  scaleInput?.addEventListener("change", (e) => {
    if (zoomDebounceTimer) clearTimeout(zoomDebounceTimer);
    const val = (e.target as HTMLInputElement).value;
    applyZoomScale(parseInt(val, 10));
    saveAppSettings();
  });

  document.querySelectorAll(".preset-zoom-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const scaleStr = (btn as HTMLElement).dataset.scale || "100";
      const scaleNum = parseInt(scaleStr, 10);
      if (scaleInput) scaleInput.value = scaleStr;
      if (scaleVal) scaleVal.textContent = `${scaleStr}%`;
      applyZoomScale(scaleNum);
      saveAppSettings();
    });
  });

  // 3. Live-Aktualisierung (Refresh Rate)
  const refreshInput = document.getElementById("settings-refresh-rate") as HTMLInputElement | null;
  const refreshVal = document.getElementById("settings-refresh-rate-val");
  refreshInput?.addEventListener("input", (e) => {
    const val = (e.target as HTMLInputElement).value;
    if (refreshVal) refreshVal.textContent = val;
  });
  refreshInput?.addEventListener("change", (e) => {
    const val = (e.target as HTMLInputElement).value;
    const rate = parseInt(val, 10);
    startVitalStatsPolling(rate);
    saveAppSettings();
  });

  // 4. Netzwerk-Diagnose Intervall
  const heavyInput = document.getElementById("settings-heavy-refresh") as HTMLInputElement | null;
  const heavyVal = document.getElementById("settings-heavy-refresh-val");
  heavyInput?.addEventListener("input", (e) => {
    const val = (e.target as HTMLInputElement).value;
    if (heavyVal) heavyVal.textContent = val;
  });
  heavyInput?.addEventListener("change", () => {
    saveAppSettings();
  });

  // 5. Widget Hub Toggle & Shortcuts Modal
  const hubToggle = document.getElementById("settings-hub-toggle") as HTMLInputElement | null;
  hubToggle?.addEventListener("change", () => {
    saveAppSettings();
  });

  setupShortcutsModalHandlers();

  // 6. Autostart Toggle
  const autostartToggle = document.getElementById(
    "settings-autostart-toggle"
  ) as HTMLInputElement | null;
  autostartToggle?.addEventListener("change", async (e) => {
    const enabled = (e.target as HTMLInputElement).checked;
    try {
      await invoke("set_autostart_status", { enabled });
      saveAppSettings();
    } catch (err) {
      alert(`Fehler beim Ändern des Autostarts: ${err}`);
    }
  });
}
