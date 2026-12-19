/**
 * @file profileModal.ts - IP Profile Manager View Initialization
 *
 * The manager used to live in an overlay that was opened from two places while
 * a second, partly overlapping copy sat in the tools drawer. It is now a
 * first-class view (#ipprofile-view) reachable from the sidebar, and the
 * drawer widget is a compact second view onto the same logic. Opening it is
 * therefore a tab switch, not a modal toggle.
 */

import { invoke } from "@tauri-apps/api/core";
import type { AdapterSnapshot } from "../../bindings/AdapterSnapshot";
import { loadFavoritesAndHistory } from "./profileCards";
import { ensureIpProfileListenersInitialized } from "./profileForm";
import { bindProfileManagerActions } from "./profileActions";
import { updateAdapterLiveStatus, withRefreshButton } from "./adapterLiveStatus";
import { bindProfileLogPanels } from "./profileLog";
import { switchTab } from "../navigation";

function setupRestartAdminButton(): void {
  const restartAdminBtn = document.getElementById("profile-btn-restart-admin");
  if (restartAdminBtn && !restartAdminBtn.getAttribute("data-bound")) {
    restartAdminBtn.setAttribute("data-bound", "true");
    restartAdminBtn.addEventListener("click", () => {
      invoke("restart_as_admin").catch((err) => {
        alert(`Admin-Neustart fehlgeschlagen: ${err}`);
      });
    });
  }
}

export function updateAdminUiState(isAdmin: boolean): void {
  const warningBanner = document.getElementById("profile-admin-warning");
  const applyBtn = document.getElementById("profile-apply-btn") as HTMLButtonElement | null;
  const restoreBtn = document.getElementById("profile-restore-btn") as HTMLButtonElement | null;

  if (!isAdmin) {
    if (warningBanner) warningBanner.classList.remove("hidden");
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.style.opacity = "0.5";
      applyBtn.title = "Admin-Rechte erforderlich zum Ändern der Netzwerkeinstellungen";
    }
    if (restoreBtn) {
      restoreBtn.disabled = true;
      restoreBtn.style.opacity = "0.5";
      restoreBtn.title = "Admin-Rechte erforderlich zum Wiederherstellen";
    }
  } else {
    if (warningBanner) warningBanner.classList.add("hidden");
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.style.opacity = "1";
      applyBtn.title = "";
    }
    if (restoreBtn) {
      restoreBtn.disabled = false;
      restoreBtn.style.opacity = "1";
      restoreBtn.title = "";
    }
  }
}

export function fillAdapterSelectOptions(select: HTMLSelectElement, adapters: any[]): void {
  adapters.forEach((adapter: any) => {
    const name = adapter.name || adapter.Name || adapter.interface_description || "";
    if (name) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    }
  });
}

function populateFallbackAdapters(select: HTMLSelectElement, systemInfoGetter?: () => any): void {
  const systemInfo = systemInfoGetter ? systemInfoGetter() : null;
  if (systemInfo && Array.isArray(systemInfo.adapters)) {
    systemInfo.adapters.forEach((adapter: any) => {
      const name = adapter.name || adapter.Name || adapter.interface || "";
      if (name) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        select.appendChild(opt);
      }
    });
  }
}

/** Only the newest list request may rebuild the dropdown. */
let adapterListRequest = 0;

/**
 * Rebuilds the adapter dropdown and keeps the current choice.
 *
 * The list used to be cleared on every tab switch, so returning to the view
 * dropped the adapter the technician had picked. It is now cleared only once
 * the new list has arrived, which also stops two overlapping calls (the drawer
 * opens the view through switchTab and initializes it again) from appending
 * every adapter twice.
 */
export async function populateAdapterSelect(
  systemInfoGetter?: () => any,
  forceRefresh = false
): Promise<void> {
  const select = document.getElementById("profile-select-adapter") as HTMLSelectElement | null;
  if (!select) return;

  const previous = select.value;
  const request = ++adapterListRequest;

  // One cached snapshot serves the dropdown and the live status panel; see
  // src-tauri/src/network/snapshot.rs for the measurements behind that.
  const adapters = await invoke<AdapterSnapshot[]>("get_network_snapshot", {
    forceRefresh,
  }).catch((): AdapterSnapshot[] => []);
  if (request !== adapterListRequest) return;

  // Read again: the technician may have picked another adapter meanwhile.
  const wanted = select.value || previous;
  select.innerHTML = '<option value="">Schnittstelle wählen...</option>';
  if (Array.isArray(adapters) && adapters.length > 0) {
    fillAdapterSelectOptions(select, adapters);
  } else {
    populateFallbackAdapters(select, systemInfoGetter);
  }
  if (wanted && Array.from(select.options).some((opt) => opt.value === wanted)) {
    select.value = wanted;
  }
}

/** Re-reads the adapter list, bypassing the backend cache, e.g. after plugging in a cable. */
export async function refreshProfileAdapters(systemInfoGetter?: () => any): Promise<void> {
  const button = document.getElementById("profile-refresh-btn") as HTMLButtonElement | null;
  await withRefreshButton(button, async () => {
    await populateAdapterSelect(systemInfoGetter, true);
    // The forced snapshot refilled the cache, so the status needs no second read.
    await updateAdapterLiveStatus(selectedProfileAdapter(), { autofill: false });
  });
}

function selectedProfileAdapter(): string {
  return (
    (document.getElementById("profile-select-adapter") as HTMLSelectElement | null)?.value || ""
  );
}

function setupRefreshButton(systemInfoGetter?: () => any): void {
  const button = document.getElementById("profile-refresh-btn");
  if (!button || button.getAttribute("data-bound")) return;
  button.setAttribute("data-bound", "true");
  button.addEventListener("click", () => {
    void refreshProfileAdapters(systemInfoGetter);
  });
}

/** Prepares the manager view; safe to call on every tab switch. */
export function initializeIpProfileView(systemInfoGetter?: () => any): void {
  ensureIpProfileListenersInitialized();
  bindProfileManagerActions();
  bindProfileLogPanels();
  void loadFavoritesAndHistory();

  setupRestartAdminButton();
  setupRefreshButton(systemInfoGetter);

  invoke<boolean>("is_admin")
    .then((isAdmin) => updateAdminUiState(isAdmin))
    .catch(() => {});

  // Hides the status box when nothing is selected, refreshes it otherwise.
  void populateAdapterSelect(systemInfoGetter).then(() =>
    updateAdapterLiveStatus(selectedProfileAdapter(), { autofill: false })
  );
}

/** Navigates to the manager view. Kept under its original name so the drawer
 * and the network view's entry points continue to work. */
export function openIpProfileManager(systemInfoGetter?: () => any): void {
  switchTab("ipprofile");
  initializeIpProfileView(systemInfoGetter);
}
