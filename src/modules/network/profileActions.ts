/**
 * @file profileActions.ts - Wiring for the IP Profile Manager apply/restore controls
 *
 * The manager's "Profil anwenden" and "Wiederherstellen" buttons existed in
 * index.html and were enabled/disabled by profileModal.ts, but no click
 * handler was ever attached after the main.ts modularisation, so pressing them
 * did nothing. The extra-IP controls were dead for the same reason.
 */

import { createIcons, icons } from "lucide";
import { showStatusMsg } from "../../utils/status";
import { updateAdapterLiveStatus } from "./adapterLiveStatus";
import {
  applyPreflightError,
  applyProfile,
  buildProfile,
  describeProfile,
  readExtraIpRows,
  restoreInterface,
  restorePreflightError,
  type ExtraIp,
} from "./ipProfileService";
import { adapterLabel, appendProfileLog, startProfileLogOperation } from "./profileLog";

const EXTRA_IP_LIST_ID = "profile-extra-ips-list";

let actionsBound = false;
let extraIpCount = 0;

function refreshIcons(): void {
  createIcons({ icons });
}

function inputValue(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | null)?.value.trim() || "";
}

function selectedAdapter(): string {
  return (
    (document.getElementById("profile-select-adapter") as HTMLSelectElement | null)?.value || ""
  );
}

function isDhcpSelected(): boolean {
  const checked = document.querySelector(
    'input[name="profile-mode"]:checked'
  ) as HTMLInputElement | null;
  return checked?.value === "dhcp";
}

/** Appends one alias-IP row to the manager's extra-IP list. */
export function addExtraIpRow(containerId: string = EXTRA_IP_LIST_ID): HTMLElement | null {
  const container = document.getElementById(containerId);
  if (!container) return null;

  const row = document.createElement("div");
  row.className = "extra-ip-form-row";
  row.id = `profile-extra-ip-row-${extraIpCount++}`;
  // data-role rather than positional lookup, so the reader does not break if
  // the markup gains another input later.
  row.innerHTML = `
    <input type="text" data-role="extra-ip" placeholder="Alias-IP (z.B. 10.0.0.6)" />
    <input type="text" data-role="extra-mask" placeholder="Maske oder Prefix" style="width:150px; flex-grow:0;" value="255.255.255.0" />
    <button type="button" class="btn-remove" data-role="extra-remove" title="Entfernen"><i data-lucide="trash-2" style="width:12px; height:12px;"></i></button>
  `;
  container.appendChild(row);
  refreshIcons();
  return row;
}

/** Replaces the manager's alias-IP rows with the given ones. */
export function setExtraIpRows(extraIps: ExtraIp[], containerId: string = EXTRA_IP_LIST_ID): void {
  document.getElementById(containerId)?.replaceChildren();
  for (const extra of extraIps) {
    const row = addExtraIpRow(containerId);
    const ip = row?.querySelector<HTMLInputElement>('input[data-role="extra-ip"]');
    const mask = row?.querySelector<HTMLInputElement>('input[data-role="extra-mask"]');
    if (ip) ip.value = extra.ip;
    if (mask) mask.value = extra.mask ?? "";
  }
}

/** Removal runs through one delegated listener; rows come and go freely. */
function bindExtraIpList(containerId: string = EXTRA_IP_LIST_ID): void {
  const container = document.getElementById(containerId);
  if (!container) return;

  container.addEventListener("click", (event) => {
    const trigger = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-role="extra-remove"]'
    );
    if (!trigger) return;
    trigger.closest(".extra-ip-form-row")?.remove();
  });
}

function setBusy(button: HTMLButtonElement | null, busy: boolean, busyText: string, idle: string) {
  if (!button) return;
  button.disabled = busy;
  button.textContent = busy ? busyText : idle;
}

export async function handleApplyProfile(): Promise<void> {
  const adapter = selectedAdapter();
  const button = document.getElementById("profile-apply-btn") as HTMLButtonElement | null;

  const profile = buildProfile({
    dhcp: isDhcpSelected(),
    ip: inputValue("profile-ip"),
    mask: inputValue("profile-mask"),
    gateway: inputValue("profile-gateway"),
    dns1: inputValue("profile-dns1"),
    dns2: inputValue("profile-dns2"),
    extraIps: readExtraIpRows(EXTRA_IP_LIST_ID),
  });

  await startProfileLogOperation(
    `Profil anwenden auf ${adapterLabel(adapter)}: ${describeProfile(profile)}`
  );
  const preflightError = applyPreflightError(adapter, profile);
  if (preflightError) {
    appendProfileLog("error", preflightError);
    alert(`Fehler beim Anwenden des Profils: ${preflightError}`);
    return;
  }

  setBusy(button, true, "Wird angewandt...", "Profil anwenden");
  try {
    const message = await applyProfile(adapter, profile);
    showStatusMsg(message);
    await updateAdapterLiveStatus(adapter);
    appendProfileLog("info", "Live-Status neu eingelesen.");
  } catch (err) {
    alert(`Fehler beim Anwenden des Profils: ${err}`);
  } finally {
    setBusy(button, false, "Wird angewandt...", "Profil anwenden");
  }
}

export async function handleRestoreProfile(): Promise<void> {
  const adapter = selectedAdapter();
  const button = document.getElementById("profile-restore-btn") as HTMLButtonElement | null;
  const idleLabel = button?.textContent?.trim() || "Wiederherstellen";

  await startProfileLogOperation(`Ursprungszustand wiederherstellen: ${adapterLabel(adapter)}`);
  const preflightError = restorePreflightError(adapter);
  if (preflightError) {
    appendProfileLog("error", preflightError);
    alert(`Fehler beim Wiederherstellen: ${preflightError}`);
    return;
  }

  setBusy(button, true, "Wird wiederhergestellt...", idleLabel);
  try {
    const message = await restoreInterface(adapter);
    showStatusMsg(message);
    await updateAdapterLiveStatus(adapter);
    appendProfileLog("info", "Live-Status neu eingelesen.");
  } catch (err) {
    alert(`Fehler beim Wiederherstellen: ${err}`);
  } finally {
    setBusy(button, false, "Wird wiederhergestellt...", idleLabel);
  }
}

export function bindProfileManagerActions(): void {
  if (actionsBound) return;
  actionsBound = true;

  document.getElementById("profile-apply-btn")?.addEventListener("click", () => {
    void handleApplyProfile();
  });
  document.getElementById("profile-restore-btn")?.addEventListener("click", () => {
    void handleRestoreProfile();
  });
  document.getElementById("profile-btn-add-extra-ip")?.addEventListener("click", () => {
    addExtraIpRow();
  });

  bindExtraIpList();
}

/** Test seam. */
export function resetProfileManagerActionsBinding(): void {
  actionsBound = false;
  extraIpCount = 0;
}
