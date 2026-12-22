/**
 * @file updatesView.ts - Windows Updates Scanner & Report View Module
 *
 * Manages WUA COM engine update scanning, missing security update lists,
 * update history log parsing, and HTML risk report generation.
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { showStatusMsg } from "../utils/status";

let isUpdatesInitialized = false;
let latestUpdatesData: any = null;

function refreshIcons() {
  createIcons({ icons });
}

export function formatMissingUpdates(missingArr: any[]): string {
  if (!missingArr || missingArr.length === 0) {
    return "✔ Das System ist aktuell. Es wurden keine fehlenden Updates gefunden.";
  }

  let missingText = "";
  missingArr.forEach((u: any) => {
    const kb = (u.kbNumbers || []).join(", ") || "No-KB";
    const title = u.title || "Unbekannt";
    const sev = (u.severity || "Unspecified").toUpperCase();

    let icon = "⚪";
    if (sev === "CRITICAL") icon = "🔴";
    else if (sev === "IMPORTANT") icon = "🟠";

    missingText += `${icon}  [${sev}] KB${kb}\n    ${title}\n\n`;
  });
  return missingText;
}

/** Says how current the offline result is; the search only reads the local cache. */
export function formatSearchAge(lastOnlineSearch: string | null | undefined, now = new Date()) {
  const date = lastOnlineSearch ? new Date(lastOnlineSearch) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return "⚠️ Windows hat noch nicht erfolgreich online nach Updates gesucht. Das Ergebnis kann unvollständig sein.";
  }
  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  const stand = `Stand der letzten Online-Suche von Windows: ${date.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" })}`;
  return days >= 7
    ? `⚠️ ${stand}. Das ist ${days} Tage her, bitte zuerst in den Windows-Einstellungen nach Updates suchen.`
    : `${stand}.`;
}

export function formatHistoryUpdates(historyArr: any[]): string {
  if (!historyArr || historyArr.length === 0) {
    return "Keine Einträge vorhanden.";
  }

  let historyText = "";
  historyArr.slice(0, 50).forEach((u: any) => {
    const kb = (u.kbNumbers || []).join(", ") || "No-KB";
    const title = u.title || "Unbekannt";
    let date = u.date || "---";
    if (date.includes("T")) date = date.split("T")[0];

    historyText += `✅  KB${kb} (${date})\n    ${title}\n\n`;
  });
  return historyText;
}

function updateSummaryCards(summary: any) {
  const cardCritical = document.getElementById("updates-card-critical");
  const cardMissing = document.getElementById("updates-card-missing");
  const cardEngine = document.getElementById("updates-card-engine");

  const crit = summary?.criticalMissing || 0;
  if (cardCritical) {
    cardCritical.textContent = crit.toString();
    cardCritical.style.color = crit > 0 ? "var(--danger)" : "var(--success)";
  }

  const missing = summary?.missingUpdates || 0;
  if (cardMissing) {
    cardMissing.textContent = missing.toString();
    cardMissing.style.color = missing > 0 ? "var(--warning)" : "var(--success)";
  }

  if (cardEngine) {
    cardEngine.textContent = "Abgeschlossen";
    cardEngine.style.color = "var(--success)";
  }
}

function showSearchFailed(errors: string[]) {
  const setText = (id: string, text: string, color?: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    if (color) el.style.color = color;
  };
  setText("updates-card-critical", "?", "var(--warning)");
  setText("updates-card-missing", "?", "var(--warning)");
  setText("updates-card-engine", "Fehlgeschlagen", "var(--danger)");
  setText("updates-status-label", "Update-Suche fehlgeschlagen.");
  setText(
    "updates-missing-list",
    `[FEHLER] Die Suche nach fehlenden Updates ist fehlgeschlagen. Ob das System aktuell ist, ist nicht bekannt.\n\n${errors.join("\n")}`
  );
}

function resetScanUI() {
  const scanBtn = document.getElementById("updates-btn-scan") as HTMLButtonElement | null;
  const reportBtn = document.getElementById("updates-btn-report") as HTMLButtonElement | null;
  const progressContainer = document.getElementById(
    "updates-progress-container"
  ) as HTMLElement | null;
  const spinner = document.getElementById("updates-spinner") as HTMLElement | null;
  const statusLabel = document.getElementById("updates-status-label");
  const cardCritical = document.getElementById("updates-card-critical");
  const cardMissing = document.getElementById("updates-card-missing");
  const cardEngine = document.getElementById("updates-card-engine");
  const missingList = document.getElementById("updates-missing-list");
  const historyList = document.getElementById("updates-history-list");

  if (scanBtn) scanBtn.disabled = true;
  if (reportBtn) reportBtn.disabled = true;
  if (progressContainer) progressContainer.style.display = "block";
  if (spinner) spinner.style.display = "inline-block";

  if (statusLabel) statusLabel.textContent = "Scanne System...";
  if (cardEngine) {
    cardEngine.textContent = "Scannen...";
    cardEngine.style.color = "var(--text-primary)";
  }
  if (cardCritical) {
    cardCritical.textContent = "...";
    cardCritical.style.color = "var(--text-primary)";
  }
  if (cardMissing) {
    cardMissing.textContent = "...";
    cardMissing.style.color = "var(--text-primary)";
  }

  if (missingList) {
    missingList.textContent =
      "Abfrage der WUA COM Engine läuft...\nBitte warten, dies kann bis zu 60 Sekunden dauern.";
  }
  if (historyList) historyList.textContent = "Lade Historie...";
}

export function initializeUpdatesView(): void {
  if (isUpdatesInitialized) return;
  isUpdatesInitialized = true;

  document.getElementById("updates-btn-scan")?.addEventListener("click", startUpdatesScan);
  document.getElementById("updates-btn-report")?.addEventListener("click", generateUpdatesReport);
}

export async function startUpdatesScan(): Promise<void> {
  const scanBtn = document.getElementById("updates-btn-scan") as HTMLButtonElement | null;
  const reportBtn = document.getElementById("updates-btn-report") as HTMLButtonElement | null;
  const progressContainer = document.getElementById(
    "updates-progress-container"
  ) as HTMLElement | null;
  const spinner = document.getElementById("updates-spinner") as HTMLElement | null;
  const statusLabel = document.getElementById("updates-status-label");
  const cardEngine = document.getElementById("updates-card-engine");
  const missingList = document.getElementById("updates-missing-list");
  const historyList = document.getElementById("updates-history-list");

  resetScanUI();

  try {
    const result = await invoke<any>("scan_windows_updates");
    if (!result) {
      throw new Error("Keine Rückmeldung vom Windows Update Dienst.");
    }

    if (result.searchFailed) {
      // Without a search result neither "aktuell" nor a report would be true.
      latestUpdatesData = null;
      showSearchFailed(result.errors || []);
    } else {
      latestUpdatesData = result;
      updateSummaryCards(result.summary || {});
      if (statusLabel) statusLabel.textContent = "Scan abgeschlossen.";
      if (reportBtn) reportBtn.disabled = false;
      if (missingList) {
        missingList.textContent = `${formatSearchAge(result.lastOnlineSearch)}\n\n${formatMissingUpdates(result.missingUpdates || [])}`;
      }
    }
    if (historyList) {
      historyList.textContent = formatHistoryUpdates(result.installedUpdates || []);
    }
  } catch (err) {
    console.error("Updates scan failed:", err);
    if (cardEngine) {
      cardEngine.textContent = "Fehlgeschlagen";
      cardEngine.style.color = "var(--danger)";
    }
    if (statusLabel) statusLabel.textContent = "Scan fehlgeschlagen.";

    if (missingList) {
      missingList.textContent = `[FEHLER] Keine Rückmeldung vom Windows Update Dienst.\nPrüfen Sie, ob der Dienst 'wuauserv' gestartet ist.\n\nDetails: ${err}`;
    }
    if (historyList) historyList.textContent = "";
    alert(`Fehler beim Scannen der Windows Updates: ${err}`);
  } finally {
    if (scanBtn) scanBtn.disabled = false;
    if (progressContainer) progressContainer.style.display = "none";
    if (spinner) spinner.style.display = "none";
    refreshIcons();
  }
}

export async function generateUpdatesReport(): Promise<void> {
  if (!latestUpdatesData) return;

  const reportBtn = document.getElementById("updates-btn-report") as HTMLButtonElement | null;
  const statusLabel = document.getElementById("updates-status-label");

  if (reportBtn) {
    reportBtn.disabled = true;
    const span = reportBtn.querySelector("span");
    if (span) span.textContent = "Erstelle Bericht...";
  }

  try {
    const reportPath = await invoke<string>("generate_update_report", { data: latestUpdatesData });
    if (statusLabel) statusLabel.textContent = "Bericht auf Desktop gespeichert.";
    showStatusMsg(`Bericht erfolgreich erstellt: ${reportPath}`);
  } catch (err) {
    console.error("Report generation failed:", err);
    alert(`HTML Risikobericht konnte nicht erstellt werden: ${err}`);
  } finally {
    if (reportBtn) {
      reportBtn.disabled = false;
      const span = reportBtn.querySelector("span");
      if (span) span.textContent = "HTML Risikobericht";
    }
  }
}
