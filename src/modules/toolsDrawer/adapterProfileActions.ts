/**
 * @file adapterProfileActions.ts - Tools Drawer Adapter Apply & Restore Logic
 *
 * The compact drawer widget is a second view onto the same operations as the
 * full IP Profile Manager, so it goes through ipProfileService rather than
 * carrying its own backend calls. It used to invoke set_adapter_dhcp,
 * set_adapter_static_ip and restore_adapter_original_state - three commands
 * that exist nowhere in the backend, so every apply and restore failed.
 */

import {
  applyPreflightError,
  applyProfile,
  buildProfile,
  describeProfile,
  readExtraIpRows,
  restoreInterface,
  restorePreflightError,
} from "../network/ipProfileService";
import { adapterLabel, appendProfileLog, startProfileLogOperation } from "../network/profileLog";
import { showStatusMsg } from "../../utils/status";

const WIDGET_EXTRA_IP_LIST_ID = "widget-extra-ips-list";

function inputValue(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | null)?.value.trim() || "";
}

function selectedWidgetAdapter(): string {
  return (
    (document.getElementById("widget-select-adapter") as HTMLSelectElement | null)?.value || ""
  );
}

/** Re-reads the live status panel after a change, as the manager view does. */
function refreshWidgetStatus(): void {
  document.getElementById("widget-select-adapter")?.dispatchEvent(new Event("change"));
}

export async function handleWidgetApplyProfile(): Promise<void> {
  const adapterName = selectedWidgetAdapter();
  const isDhcp =
    (document.getElementById("widget-dhcp-toggle") as HTMLInputElement | null)?.checked ?? true;

  const profile = buildProfile({
    dhcp: isDhcp,
    ip: inputValue("widget-ip"),
    mask: inputValue("widget-mask") || "255.255.255.0",
    gateway: inputValue("widget-gateway"),
    dns1: inputValue("widget-dns1"),
    dns2: inputValue("widget-dns2"),
    // The drawer has no alias rows of its own; reading the list keeps the two
    // views consistent should one be added there later.
    extraIps: readExtraIpRows(WIDGET_EXTRA_IP_LIST_ID),
  });

  await startProfileLogOperation(
    `Profil anwenden auf ${adapterLabel(adapterName)}: ${describeProfile(profile)}`
  );
  const preflightError = applyPreflightError(adapterName, profile);
  if (preflightError) {
    appendProfileLog("error", preflightError);
    alert(`Fehler beim Anwenden des Netzwerkprofils: ${preflightError}`);
    return;
  }

  try {
    const message = await applyProfile(adapterName, profile);
    showStatusMsg(message);
    refreshWidgetStatus();
  } catch (err) {
    alert(`Fehler beim Anwenden des Netzwerkprofils: ${err}`);
  }
}

export async function handleWidgetRestoreProfile(): Promise<void> {
  const adapterName = selectedWidgetAdapter();

  await startProfileLogOperation(`Ursprungszustand wiederherstellen: ${adapterLabel(adapterName)}`);
  const preflightError = restorePreflightError(adapterName);
  if (preflightError) {
    appendProfileLog("error", preflightError);
    alert(`Fehler beim Wiederherstellen: ${preflightError}`);
    return;
  }

  try {
    const message = await restoreInterface(adapterName);
    showStatusMsg(message);
    refreshWidgetStatus();
  } catch (err) {
    alert(`Fehler beim Wiederherstellen: ${err}`);
  }
}
