/**
 * @file actions.ts - Secure Boot Command Invocations & Action Handlers
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { BitLockerKey, renderBitLockerKeys } from "./renderers";

export async function restartAsAdmin(): Promise<void> {
  try {
    await invoke("restart_as_admin");
  } catch (err) {
    alert(`Neustart als Admin fehlgeschlagen: ${err}`);
  }
}

export async function runTriggerUpdate(): Promise<void> {
  const resultCard = document.getElementById("secureboot-action-result");
  const logPre = document.getElementById("secureboot-action-log");
  if (resultCard && logPre) {
    resultCard.classList.remove("hidden");
    logPre.textContent = "⏳ Starte Scheduled Task für Secure Boot Update...";
    try {
      const res: string = await invoke("trigger_secureboot_update");
      logPre.textContent = res;
    } catch (err) {
      logPre.textContent = `Fehler: ${err}`;
    }
  }
}

export async function runApply2023(): Promise<void> {
  const resultCard = document.getElementById("secureboot-action-result");
  const logPre = document.getElementById("secureboot-action-log");
  if (resultCard && logPre) {
    resultCard.classList.remove("hidden");
    logPre.textContent = "⏳ Setze 2023 Zertifikats-Bits...";
    try {
      const res: string = await invoke("apply_2023_certificates");
      logPre.textContent = res;
    } catch (err) {
      logPre.textContent = `Fehler: ${err}`;
    }
  }
}

export async function runApplyDbx(): Promise<void> {
  const resultCard = document.getElementById("secureboot-action-result");
  const logPre = document.getElementById("secureboot-action-log");
  if (resultCard && logPre) {
    resultCard.classList.remove("hidden");
    logPre.textContent = "⏳ Wende DBX Updates erneut an...";
    try {
      const res: string = await invoke("apply_dbx_updates");
      logPre.textContent = res;
    } catch (err) {
      logPre.textContent = `Fehler: ${err}`;
    }
  }
}

export async function runEspScan(): Promise<void> {
  const resultCard = document.getElementById("secureboot-esp-result");
  const logPre = document.getElementById("secureboot-esp-log");
  const btn = document.getElementById("secureboot-btn-esp-scan") as HTMLButtonElement | null;

  if (btn) btn.disabled = true;
  if (resultCard && logPre) {
    resultCard.classList.remove("hidden");
    logPre.textContent = "⏳ Lade DBX JSON und scanne EFI System Partition...";
    try {
      const res: string = await invoke("scan_esp_revoked");
      logPre.textContent = res;
    } catch (err) {
      logPre.textContent = `Fehler: ${err}`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }
}

export async function runApplyRevocations(): Promise<void> {
  const confirmed = confirm(
    "WARNUNG: Möchtest du wirklich DBX Revocations (Sperrlisten) anwenden?\nAlte Boot Manager starten danach nicht mehr."
  );
  if (!confirmed) return;

  const resultCard = document.getElementById("secureboot-action-result");
  const logPre = document.getElementById("secureboot-action-log");
  if (resultCard && logPre) {
    resultCard.classList.remove("hidden");
    logPre.textContent = "⏳ Wende DBX Revocations an...";
    try {
      const res: string = await invoke("apply_expert_revocations");
      logPre.textContent = res;
    } catch (err) {
      logPre.textContent = `Fehler: ${err}`;
    }
  }
}

export async function showBitLockerModal(): Promise<void> {
  const modal = document.getElementById("secureboot-bitlocker-modal");
  const list = document.getElementById("secureboot-bitlocker-keys-list");
  if (!modal || !list) return;

  modal.classList.remove("hidden");
  list.innerHTML = "Lade BitLocker Wiederherstellungsschlüssel...";

  try {
    const keys: BitLockerKey[] = await invoke("get_bitlocker_keys");
    renderBitLockerKeys(list, keys);
  } catch (err) {
    list.innerHTML = `<div class="empty-state" style="color:var(--error)">Fehler: ${escapeHtml(err)}</div>`;
  }
}

export function hideBitLockerModal(): void {
  const modal = document.getElementById("secureboot-bitlocker-modal");
  if (modal) modal.classList.add("hidden");
}
