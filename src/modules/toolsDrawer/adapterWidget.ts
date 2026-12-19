/**
 * @file adapterWidget.ts - Tools Drawer Network Adapter & IP Profile Widget (Facade)
 */

export * from "./adapterLiveStatus";
export * from "./adapterFavorites";
export * from "./adapterProfileActions";

import { invoke } from "@tauri-apps/api/core";
import type { AdapterSnapshot } from "../../bindings/AdapterSnapshot";
import { renderAdapterLiveProperties, bindAdapterCopyButton } from "./adapterLiveStatus";
import { handleWidgetApplyProfile, handleWidgetRestoreProfile } from "./adapterProfileActions";
import { withRefreshButton } from "../network/adapterLiveStatus";
import { bindProfileLogPanels } from "../network/profileLog";

function populateAdapterOptions(
  select: HTMLSelectElement,
  adapters: any[],
  currentVal: string
): void {
  adapters.forEach((ad: any) => {
    const name = ad.name || ad.Name || ad.interface_description || "";
    if (name) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      if (name === currentVal) {
        opt.selected = true;
      }
      select.appendChild(opt);
    }
  });
}

function autoSelectFirstActiveAdapter(select: HTMLSelectElement, adapters: any[]): void {
  if (select.value) return;
  const activeAd = adapters.find((a: any) => a.status === "Up" || a.status === "Aktiv");
  if (activeAd) {
    select.value = activeAd.name || activeAd.Name || "";
    select.dispatchEvent(new Event("change"));
  }
}

/** Populates the network adapter select dropdown in the Widget Hub */
export async function renderDrawerAdapters(forceRefresh = false): Promise<void> {
  const select = document.getElementById("widget-select-adapter") as HTMLSelectElement | null;
  if (!select) return;

  const currentVal = select.value;
  try {
    const adapters = await invoke<AdapterSnapshot[]>("get_network_snapshot", { forceRefresh });
    select.innerHTML = '<option value="">Wähle Schnittstelle...</option>';

    if (Array.isArray(adapters) && adapters.length > 0) {
      populateAdapterOptions(select, adapters, currentVal);
      autoSelectFirstActiveAdapter(select, adapters);
    }
  } catch (err) {
    console.error("Failed to load network adapters for widget hub:", err);
  }
}

/** Same guard as the manager view: a late answer for the previous adapter is dropped. */
let widgetStatusRequest = 0;

export async function updateWidgetStatusBox(
  adapterName: string,
  statusBox: HTMLElement
): Promise<void> {
  const request = ++widgetStatusRequest;

  if (!adapterName) {
    statusBox.textContent = "Wähle einen Adapter, um den Status anzuzeigen.";
    statusBox.className = "adapter-live-status-box";
    return;
  }

  statusBox.textContent = "Lade Status...";
  statusBox.className = "adapter-live-status-box";

  try {
    const status: any = await invoke("get_adapter_live_status", { interface: adapterName });
    if (request !== widgetStatusRequest) return;
    if (status) {
      statusBox.innerHTML = renderAdapterLiveProperties(status, adapterName);
      bindAdapterCopyButton(status, adapterName);
    }
  } catch (err) {
    if (request !== widgetStatusRequest) return;
    statusBox.textContent = `Fehler: ${err}`;
  }
}

/** Re-reads adapters and status without the backend cache, e.g. after plugging in a cable. */
export async function refreshWidgetAdapters(): Promise<void> {
  const button = document.getElementById("widget-refresh-btn") as HTMLButtonElement | null;
  await withRefreshButton(button, async () => {
    await renderDrawerAdapters(true);
    const select = document.getElementById("widget-select-adapter") as HTMLSelectElement | null;
    const statusBox = document.getElementById("widget-adapter-live-status");
    if (select && statusBox) await updateWidgetStatusBox(select.value, statusBox);
  });
}

/**
 * Locks only the actions behind admin rights.
 *
 * Reading the adapter list and its live status needs no elevation, so a
 * technician running unelevated still sees the full picture; only applying and
 * restoring are disabled. The lock banner exists in index.html but was never
 * driven by any code, so nothing indicated why a change would fail.
 */
export async function applyWidgetAdminState(): Promise<void> {
  const warning = document.getElementById("widget-admin-lock-warning");
  const applyBtn = document.getElementById("widget-profile-apply") as HTMLButtonElement | null;
  const restoreBtn = document.getElementById("widget-profile-restore") as HTMLButtonElement | null;

  const admin = await invoke<boolean>("is_admin").catch(() => false);

  warning?.classList.toggle("hidden", admin);
  for (const btn of [applyBtn, restoreBtn]) {
    if (!btn) continue;
    btn.disabled = !admin;
    btn.style.opacity = admin ? "1" : "0.5";
    btn.title = admin ? "" : "Administratorrechte erforderlich";
  }
}

/** Configures event listeners for the adapter widget controls */
export function setupAdapterWidgetListeners(): void {
  const dhcpToggle = document.getElementById("widget-dhcp-toggle") as HTMLInputElement | null;
  const staticFields = document.getElementById("widget-static-fields");
  if (dhcpToggle && staticFields) {
    dhcpToggle.addEventListener("change", () => {
      staticFields.classList.toggle("hidden", dhcpToggle.checked);
    });
  }

  const widgetSelect = document.getElementById("widget-select-adapter") as HTMLSelectElement | null;
  if (widgetSelect) {
    widgetSelect.addEventListener("change", () => {
      const statusBox = document.getElementById("widget-adapter-live-status");
      if (statusBox) {
        updateWidgetStatusBox(widgetSelect.value, statusBox);
      }
    });
  }

  void applyWidgetAdminState();
  bindProfileLogPanels();

  document.getElementById("widget-refresh-btn")?.addEventListener("click", () => {
    void refreshWidgetAdapters();
  });
  document
    .getElementById("widget-profile-apply")
    ?.addEventListener("click", handleWidgetApplyProfile);
  document
    .getElementById("widget-profile-restore")
    ?.addEventListener("click", handleWidgetRestoreProfile);
}
