/**
 * @file adapterAdminTable.ts - Network adapter management: list, selection and actions
 */

import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../../utils/errors";
import { escapeHtml, formatAdapterRowHtml, ManagedNetworkAdapter } from "./adapterAdmin";

let currentAdapters: ManagedNetworkAdapter[] = [];
let selectedAdapter: ManagedNetworkAdapter | null = null;
let boundEnableBtn: HTMLElement | null = null;

export function resetAdapterAdminState(): void {
  boundEnableBtn = null;
  selectedAdapter = null;
  currentAdapters = [];
}

export function getSelectedAdapter(): ManagedNetworkAdapter | null {
  return selectedAdapter;
}

export function setSelectedAdapter(adapter: ManagedNetworkAdapter | null): void {
  selectedAdapter = adapter;
  updateAdapterActionButtons(adapter);
}

function setActionButtonsDisabled(disabled: boolean): void {
  const buttonIds = [
    "net-adapters-enable",
    "net-adapters-disable",
    "net-adapters-rename",
    "net-adapters-copymac",
  ];
  for (const id of buttonIds) {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    if (btn) btn.disabled = disabled;
  }
}

async function syncPowerManagementState(
  adapterName: string,
  powerCheck: HTMLInputElement
): Promise<void> {
  powerCheck.disabled = true;
  powerCheck.checked = false;
  try {
    const enabled = await invoke<boolean>("get_adapter_power_management", { name: adapterName });
    if (selectedAdapter?.name === adapterName) {
      powerCheck.disabled = false;
      powerCheck.checked = Boolean(enabled);
    }
  } catch {
    if (selectedAdapter?.name === adapterName) {
      powerCheck.disabled = true;
      powerCheck.checked = false;
    }
  }
}

export function updateAdapterActionButtons(adapter: ManagedNetworkAdapter | null): void {
  setActionButtonsDisabled(!adapter);

  const powerCheck = document.getElementById("net-adapters-power-check") as HTMLInputElement | null;
  if (!powerCheck) return;

  if (!adapter) {
    powerCheck.disabled = true;
    powerCheck.checked = false;
    return;
  }

  syncPowerManagementState(adapter.name, powerCheck);
}

export async function executeToggleAdapter(
  name: string,
  enable: boolean,
  statusText: HTMLElement | null
): Promise<void> {
  const actionText = enable ? "Aktivieren" : "Deaktivieren";
  const actionVerb = enable ? "Aktiviere" : "Deaktiviere";
  const doneText = enable ? "aktiviert" : "deaktiviert";
  if (statusText) statusText.textContent = `${actionVerb} Adapter "${name}"...`;
  try {
    await invoke("toggle_network_adapter", { name, enable });
    if (statusText) statusText.textContent = `Adapter "${name}" erfolgreich ${doneText}.`;
    await loadManagedAdapters();
  } catch (err) {
    const msg = errorMessage(err);
    if (statusText) statusText.textContent = `Fehler beim ${actionText}: ${msg}`;
    alert(`Fehler beim ${actionText} von "${name}": ${msg}`);
  }
}

export async function executeRenameAdapter(
  oldName: string,
  newName: string,
  statusText: HTMLElement | null
): Promise<void> {
  if (statusText) statusText.textContent = `Benenne Adapter "${oldName}" in "${newName}" um...`;
  try {
    await invoke("rename_network_adapter", { oldName, newName });
    if (statusText) statusText.textContent = `Adapter erfolgreich in "${newName}" umbenannt.`;
    await loadManagedAdapters();
  } catch (err) {
    const msg = errorMessage(err);
    if (statusText) statusText.textContent = `Fehler beim Umbenennen: ${msg}`;
    alert(`Fehler beim Umbenennen von "${oldName}": ${msg}`);
  }
}

export async function executeCopyMac(mac: string, statusText: HTMLElement | null): Promise<void> {
  const cleanMac = mac?.trim() || "";
  if (!cleanMac || cleanMac === "---") {
    if (statusText) statusText.textContent = "Keine MAC-Adresse vorhanden.";
    return;
  }
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(cleanMac);
    }
    if (statusText) {
      statusText.textContent = `MAC-Adresse (${cleanMac}) in Zwischenablage kopiert.`;
    }
  } catch (err) {
    if (statusText) statusText.textContent = `Fehler beim Kopieren: ${errorMessage(err)}`;
  }
}

export async function executeSetPowerManagement(
  name: string,
  allow: boolean,
  powerCheck: HTMLInputElement,
  statusText: HTMLElement | null
): Promise<void> {
  if (statusText) statusText.textContent = `Energieverwaltung für "${name}" wird angepasst...`;
  try {
    await invoke("set_adapter_power_management", { name, allow });
    if (statusText) {
      statusText.textContent = allow
        ? `Energie sparen für "${name}" aktiviert.`
        : `Energie sparen für "${name}" deaktiviert.`;
    }
  } catch (err) {
    powerCheck.checked = !allow;
    const msg = errorMessage(err);
    if (statusText) statusText.textContent = `Fehler bei Energieverwaltung: ${msg}`;
    alert(`Fehler beim Ändern der Energieverwaltung für "${name}": ${msg}`);
  }
}

function handleDisableClick(statusText: HTMLElement | null): void {
  if (!selectedAdapter) return;
  const name = selectedAdapter.name;
  if (confirm(`Möchtest du den Netzwerkadapter "${name}" wirklich deaktivieren?`)) {
    executeToggleAdapter(name, false, statusText);
  }
}

function handleRenameClick(statusText: HTMLElement | null): void {
  if (!selectedAdapter) return;
  const oldName = selectedAdapter.name;
  const newName = prompt(`Neuen Namen für den Netzwerkadapter "${oldName}" eingeben:`, oldName);
  if (newName && newName.trim() && newName.trim() !== oldName) {
    executeRenameAdapter(oldName, newName.trim(), statusText);
  }
}

function handleCopyMacClick(statusText: HTMLElement | null): void {
  if (!selectedAdapter) return;
  const mac = selectedAdapter.mac || selectedAdapter.mac_address || "";
  executeCopyMac(mac, statusText);
}

function handlePowerChange(powerCheck: HTMLInputElement, statusText: HTMLElement | null): void {
  if (!selectedAdapter) return;
  executeSetPowerManagement(selectedAdapter.name, powerCheck.checked, powerCheck, statusText);
}

export function bindAdapterAdminActions(): void {
  const enableBtn = document.getElementById("net-adapters-enable");
  if (!enableBtn || boundEnableBtn === enableBtn) return;
  boundEnableBtn = enableBtn;
  const disableBtn = document.getElementById("net-adapters-disable");
  const renameBtn = document.getElementById("net-adapters-rename");
  const copyMacBtn = document.getElementById("net-adapters-copymac");
  const powerCheck = document.getElementById("net-adapters-power-check") as HTMLInputElement | null;
  const statusText = document.getElementById("net-adapters-status-text");

  document.getElementById("net-adapters-refresh")?.addEventListener("click", () => {
    loadManagedAdapters();
  });
  enableBtn.addEventListener("click", () => {
    if (selectedAdapter) executeToggleAdapter(selectedAdapter.name, true, statusText);
  });
  disableBtn?.addEventListener("click", () => handleDisableClick(statusText));
  renameBtn?.addEventListener("click", () => handleRenameClick(statusText));
  copyMacBtn?.addEventListener("click", () => handleCopyMacClick(statusText));
  powerCheck?.addEventListener("change", () => {
    if (powerCheck) handlePowerChange(powerCheck, statusText);
  });
}

export function renderAdapterTableRows(
  tbody: HTMLElement,
  adapters: ManagedNetworkAdapter[]
): void {
  tbody.innerHTML = adapters
    .map(
      (ad) => `
    <tr class="adapter-row" data-name="${escapeHtml(ad.name)}" style="cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.05);">
      ${formatAdapterRowHtml(ad)}
    </tr>
  `
    )
    .join("");

  const rows = tbody.querySelectorAll<HTMLTableRowElement>(".adapter-row");
  rows.forEach((row) => {
    row.addEventListener("click", () => {
      const name = row.getAttribute("data-name");
      const adapter = currentAdapters.find((a) => a.name === name) || null;

      rows.forEach((r) => r.classList.remove("selected"));
      row.classList.add("selected");

      setSelectedAdapter(adapter);
    });
  });
}

function renderTableStatus(
  tbody: HTMLElement,
  statusText: HTMLElement | null,
  html: string,
  status?: string
): void {
  tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px;">${html}</td></tr>`;
  if (statusText && status) statusText.textContent = status;
}

export async function loadManagedAdapters(): Promise<void> {
  bindAdapterAdminActions();
  setSelectedAdapter(null);

  const tbody = document.getElementById("net-adapters-tbody");
  const statusText = document.getElementById("net-adapters-status-text");
  if (!tbody) return;

  renderTableStatus(
    tbody,
    statusText,
    "Netzwerkadapter werden geladen...",
    "Lade Netzwerkadapter..."
  );

  try {
    const adapters = (await invoke<ManagedNetworkAdapter[]>("get_network_adapters")) || [];
    currentAdapters = adapters;

    if (adapters.length === 0) {
      renderTableStatus(
        tbody,
        statusText,
        "Keine Netzwerkadapter gefunden.",
        "Keine Adapter gefunden"
      );
      return;
    }

    if (statusText) statusText.textContent = `${adapters.length} Adapter geladen`;
    renderAdapterTableRows(tbody, adapters);
  } catch (err) {
    currentAdapters = [];
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--danger);">Fehler beim Laden: ${escapeHtml(errorMessage(err))}</td></tr>`;
    if (statusText) statusText.textContent = "Fehler beim Laden";
  }
}
