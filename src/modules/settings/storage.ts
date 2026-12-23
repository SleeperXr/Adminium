/**
 * @file storage.ts - Settings Persistence & Tauri IPC Synchronization
 */

import { invoke } from "@tauri-apps/api/core";
import { startVitalStatsPolling } from "../liveMonitor";
import { applyWidgetHubEnabled, renderDrawerShortcuts } from "../toolsDrawer";
import { applyZoomScale } from "./zoomScale";
import { DEFAULT_APP_SETTINGS, type AppSettings } from "./types";

export { DEFAULT_APP_SETTINGS };
export let appSettings: AppSettings = { ...DEFAULT_APP_SETTINGS };

export function getAppSettings(): AppSettings {
  return appSettings;
}

export function setAppSettings(newSettings: Partial<AppSettings>): void {
  appSettings = { ...appSettings, ...newSettings };
}

function setInputValueAndText(inputId: string, valId: string, val: string, suffix = ""): void {
  const input = document.getElementById(inputId) as HTMLInputElement | null;
  const label = document.getElementById(valId);
  if (input) input.value = val;
  if (label) label.textContent = `${val}${suffix}`;
}

function getInputValue(id: string, defaultVal: string): string {
  const input = document.getElementById(id) as HTMLInputElement | null;
  return input ? input.value : defaultVal;
}

function getCheckboxChecked(id: string, defaultVal: boolean): boolean {
  const toggle = document.getElementById(id) as HTMLInputElement | null;
  return toggle ? toggle.checked : defaultVal;
}

/** Shows the autostart entry Windows really has, not a remembered value. */
async function showAutostartStatus(): Promise<void> {
  const toggle = document.getElementById("settings-autostart-toggle") as HTMLInputElement | null;
  if (!toggle) return;
  try {
    toggle.checked = await invoke<boolean>("get_autostart_status");
  } catch (err) {
    console.error("Failed to read autostart status:", err);
  }
}

export async function loadAppSettings(): Promise<void> {
  void showAutostartStatus();
  try {
    const settings = await invoke<Partial<Record<keyof AppSettings, any>>>("load_app_settings");

    const scrollSpeed = `${settings.SCROLL_SPEED ?? "4"}`;
    setInputValueAndText("settings-scroll-speed", "settings-scroll-speed-val", scrollSpeed);

    const scaleNum = parseInt(settings.UI_SCALE ?? "100", 10) || 100;
    setInputValueAndText("settings-ui-scale", "settings-ui-scale-val", `${scaleNum}`, "%");
    applyZoomScale(scaleNum);

    const rate = settings.REFRESH_RATE ?? "3000";
    setInputValueAndText("settings-refresh-rate", "settings-refresh-rate-val", `${rate}`);
    startVitalStatsPolling(parseInt(`${rate}`, 10) || 3000);

    const hubToggle = document.getElementById("settings-hub-toggle") as HTMLInputElement | null;
    const hubEnabled = settings.HUB_ENABLED !== false;
    if (hubToggle) hubToggle.checked = hubEnabled;
    applyWidgetHubEnabled(hubEnabled);

    const shortcuts = Array.isArray(settings.CUSTOM_SHORTCUTS)
      ? settings.CUSTOM_SHORTCUTS
      : appSettings.CUSTOM_SHORTCUTS;
    renderDrawerShortcuts(shortcuts);

    // Other modules read these values, e.g. the scroll speed on every wheel event.
    appSettings = {
      SCROLL_SPEED: scrollSpeed,
      UI_SCALE: scaleNum,
      REFRESH_RATE: rate,
      HUB_ENABLED: hubEnabled,
      CUSTOM_SHORTCUTS: shortcuts,
    };
  } catch (err) {
    console.error("Failed to load app settings:", err);
  }
}

export async function saveAppSettings(): Promise<void> {
  appSettings = {
    SCROLL_SPEED: getInputValue("settings-scroll-speed", "4"),
    UI_SCALE: getInputValue("settings-ui-scale", "100"),
    REFRESH_RATE: getInputValue("settings-refresh-rate", "3000"),
    HUB_ENABLED: getCheckboxChecked("settings-hub-toggle", true),
    CUSTOM_SHORTCUTS: appSettings.CUSTOM_SHORTCUTS || [
      "taskmgr",
      "services",
      "devmgmt",
      "eventvwr",
      "ncpa",
      "powershell",
    ],
  };

  try {
    await invoke("save_app_settings", { settings: appSettings });
  } catch (err) {
    console.error("Failed to save app settings:", err);
  }
}
