/**
 * @file executor.ts - Command Catalog Execution and Admin Confirmation Engine
 */

import { invoke } from "@tauri-apps/api/core";
import { CatalogEntry } from "./types";

import { showStatusMsg } from "../../utils/status";
export { showStatusMsg };

/**
 * Validates admin rights if the catalog entry requires elevated permissions.
 * Returns true if execution can proceed, false otherwise.
 */
export async function checkAdminPrerequisites(entry: CatalogEntry): Promise<boolean> {
  if (!entry.requires_admin) {
    return true;
  }

  try {
    const isAdmin = await invoke<boolean>("is_admin");
    if (!isAdmin) {
      const confirmRestart = confirm(
        "Für diesen Befehl sind Administratorrechte erforderlich.\n\nMöchtest du das Adminium jetzt als Administrator neu starten?"
      );
      if (confirmRestart) {
        invoke("restart_as_admin").catch((err) => {
          console.error("Failed to restart as admin:", err);
          alert(`Fehler beim Neustart als Administrator: ${err}`);
        });
      }
      return false;
    }
  } catch (err) {
    console.error("Failed to check admin status:", err);
  }

  return true;
}

/**
 * Prompts the user to confirm execution for Medium and High risk commands.
 */
export function confirmRiskPrerequisites(entry: CatalogEntry): boolean {
  if (entry.risk === "Medium") {
    return confirm(
      `Befehl ausführen: "${entry.name}"\n\nMöchtest du diesen Befehl wirklich starten?`
    );
  }
  if (entry.risk === "High") {
    return confirm(
      `WARNUNG: Der Befehl "${entry.name}" hat ein hohes Risiko und kann tiefgreifende Änderungen am Betriebssystem vornehmen.\n\nMöchtest du wirklich fortfahren?`
    );
  }
  return true;
}

/**
 * Handles copy-only execution mode (e.g. commands intended strictly for WinRE).
 */
async function executeCopyOnly(
  entry: CatalogEntry,
  logOutput: HTMLTextAreaElement | null
): Promise<void> {
  try {
    await navigator.clipboard.writeText(entry.command);
    if (logOutput) {
      logOutput.value += `\n[+] Der Befehl wurde erfolgreich in die Zwischenablage kopiert.`;
      logOutput.value += `\n[+] Da dieser Befehl nur in der Windows-Wiederherstellungsumgebung (WinRE) oder offline ausgeführt werden sollte, läuft er nicht im laufenden System.`;
      logOutput.value += `\n[+] Fertig.`;
    }
    showStatusMsg("Befehl in Zwischenablage kopiert.");
  } catch (err) {
    if (logOutput) {
      logOutput.value += `\n[-] Fehler beim Kopieren in die Zwischenablage: ${err}`;
    }
  }
}

/**
 * Invokes direct or background catalog entry execution.
 */
async function executeDirectOrBackground(
  entry: CatalogEntry,
  logOutput: HTMLTextAreaElement | null,
  onStateChange: (running: boolean) => void
): Promise<void> {
  try {
    await invoke("execute_catalog_entry", { id: entry.id });
    if (entry.execution_mode === "DirectLaunch") {
      if (logOutput) {
        logOutput.value += `\n[+] Werkzeug erfolgreich gestartet.`;
        logOutput.value += `\n[+] Fertig.`;
      }
      onStateChange(false);
    }
  } catch (err) {
    if (logOutput) {
      logOutput.value += `\n[-] Fehler beim Starten des Befehls: ${err}`;
    }
    onStateChange(false);
  }
}

export async function executeCommand(
  entry: CatalogEntry,
  onStateChange: (running: boolean) => void
): Promise<void> {
  const adminOk = await checkAdminPrerequisites(entry);
  if (!adminOk) return;

  const riskOk = confirmRiskPrerequisites(entry);
  if (!riskOk) return;

  onStateChange(true);

  const logOutput = document.getElementById("maint-log-output") as HTMLTextAreaElement | null;
  if (logOutput) {
    logOutput.value = `[*] Befehl gestartet: ${entry.name}\n[*] Pfad/Befehlszeile: ${entry.command}\n--------------------------------------------------`;
  }

  if (entry.execution_mode === "CopyOnly") {
    await executeCopyOnly(entry, logOutput);
    onStateChange(false);
  } else {
    await executeDirectOrBackground(entry, logOutput, onStateChange);
  }
}
