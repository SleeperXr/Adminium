/**
 * @file commandCatalogUI.ts - Maintenance Command Catalog UI Facade
 *
 * Facade coordinating category selection, table filtering, detail inspection,
 * and command execution.
 */

import { escapeHtml } from "../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { renderCategoriesList } from "./commandCatalog/categories";
import { renderDetailPanel } from "./commandCatalog/detail";
import { executeCommand, showStatusMsg } from "./commandCatalog/executor";
import { filterCatalogEntries, renderCommandsTable } from "./commandCatalog/table";
import { isMaintenanceLogFinished } from "./commandCatalog/logEvents";
import { CatalogEntry } from "./commandCatalog/types";

export type { CatalogEntry };

let maintCatalog: CatalogEntry[] = [];
let maintSelectedEntry: CatalogEntry | null = null;
let maintActiveCategory = "All";
let maintSearchQuery = "";
let isMaintRunning = false;
let isMaintenanceInitialized = false;

export async function initializeMaintenanceView(): Promise<void> {
  if (isMaintenanceInitialized) return;
  isMaintenanceInitialized = true;

  try {
    maintCatalog = await invoke<CatalogEntry[]>("get_catalog");
  } catch (err) {
    console.error("Fehler beim Laden des Befehlskatalogs:", err);
    const tableBody = document.getElementById("maint-commands-tbody");
    if (tableBody) {
      tableBody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: var(--error); padding: 20px;">Fehler beim Laden des Katalogs: ${escapeHtml(err)}</td></tr>`;
    }
    return;
  }

  // Setup Expert Mode toggle
  const expertToggle = document.getElementById("maint-expert-toggle") as HTMLInputElement | null;
  if (expertToggle) {
    const expertSaved = localStorage.getItem("maint_expert_mode") === "true";
    expertToggle.checked = expertSaved;
    expertToggle.addEventListener("change", () => {
      if (expertToggle.checked) {
        const confirmResult = confirm(
          "WARNUNG: Der Expertenmodus schaltet erweiterte Wartungsbefehle frei, die bei unsachgemäßer Anwendung Datenverlust oder Systemstörungen verursachen können.\n\nMöchtest du den Expertenmodus wirklich aktivieren?"
        );
        if (confirmResult) {
          localStorage.setItem("maint_expert_mode", "true");
          renderMaintCategories();
          renderMaintCommandsTable();
          if (maintSelectedEntry) renderMaintDetail(maintSelectedEntry);
        } else {
          expertToggle.checked = false;
        }
      } else {
        localStorage.setItem("maint_expert_mode", "false");
        if (maintActiveCategory === "ErweiterteWartung") {
          maintActiveCategory = "All";
        }
        renderMaintCategories();
        renderMaintCommandsTable();
        if (maintSelectedEntry && maintSelectedEntry.expert_only) {
          maintSelectedEntry = null;
          renderMaintDetail(null);
        } else if (maintSelectedEntry) {
          renderMaintDetail(maintSelectedEntry);
        }
      }
    });
  }

  // Setup search input
  const searchInput = document.getElementById("maint-search-input") as HTMLInputElement | null;
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      maintSearchQuery = searchInput.value.toLowerCase().trim();
      renderMaintCommandsTable();
    });
  }

  // Listen for logs streamed from backend
  listen("maintenance-log", (event: any) => {
    const payload = event.payload;
    const logOutput = document.getElementById("maint-log-output") as HTMLTextAreaElement | null;
    if (logOutput) {
      logOutput.value += `\n[${new Date().toLocaleTimeString()}] ${payload.line}`;
      logOutput.scrollTop = logOutput.scrollHeight;
    }
    if (isMaintenanceLogFinished(payload)) {
      isMaintRunning = false;
      if (maintSelectedEntry) {
        renderMaintDetail(maintSelectedEntry);
      }
    }
  });

  // Setup log control buttons
  document.getElementById("maint-btn-copy-log")?.addEventListener("click", () => {
    const logOutput = document.getElementById("maint-log-output") as HTMLTextAreaElement | null;
    if (logOutput && logOutput.value) {
      navigator.clipboard.writeText(logOutput.value);
      showStatusMsg("Protokoll in Zwischenablage kopiert.");
    }
  });

  document.getElementById("maint-btn-clear-log")?.addEventListener("click", () => {
    const logOutput = document.getElementById("maint-log-output") as HTMLTextAreaElement | null;
    if (logOutput) {
      logOutput.value =
        "Wähle einen Befehl aus und klicke auf 'Ausführen', um das Protokoll zu starten...";
    }
  });

  document.getElementById("maint-btn-save-log")?.addEventListener("click", async () => {
    const logOutput = document.getElementById("maint-log-output") as HTMLTextAreaElement | null;
    if (!logOutput || !logOutput.value) return;
    try {
      const defaultFilename = `Wartungsprotokoll_${new Date().toISOString().slice(0, 10)}.txt`;
      const filepath = await invoke<string>("save_file_dialog", { defaultName: defaultFilename });
      if (!filepath) return;
      await invoke("save_text_file", { filepath, content: logOutput.value });
      showStatusMsg(`Protokoll erfolgreich gespeichert unter: ${filepath}`);
    } catch (err) {
      console.error("Fehler beim Speichern des Protokolls:", err);
      alert(`Fehler beim Speichern des Protokolls: ${err}`);
    }
  });

  renderMaintCategories();
  renderMaintCommandsTable();
  renderMaintDetail(null);
}

export function renderMaintCategories(): void {
  const listContainer = document.getElementById("maint-categories-list");
  if (!listContainer) return;
  renderCategoriesList(listContainer, maintCatalog, maintActiveCategory, (cat) => {
    maintActiveCategory = cat;
    renderMaintCategories();
    renderMaintCommandsTable();
  });
}

export function renderMaintCommandsTable(): void {
  const tableBody = document.getElementById("maint-commands-tbody");
  if (!tableBody) return;
  const expertMode = localStorage.getItem("maint_expert_mode") === "true";
  const filtered = filterCatalogEntries(
    maintCatalog,
    maintActiveCategory,
    maintSearchQuery,
    expertMode
  );
  renderCommandsTable(
    tableBody,
    filtered,
    maintSelectedEntry ? maintSelectedEntry.id : null,
    (entry) => {
      maintSelectedEntry = entry;
      renderMaintCommandsTable();
      renderMaintDetail(entry);
    }
  );
}

export function renderMaintDetail(entry: CatalogEntry | null): void {
  const detailPanel = document.getElementById("maint-detail-panel");
  if (!detailPanel) return;
  renderDetailPanel(detailPanel, entry, isMaintRunning, (e) => runCatalogCommand(e));
}

export async function runCatalogCommand(entry: CatalogEntry): Promise<void> {
  await executeCommand(entry, (running) => {
    isMaintRunning = running;
    renderMaintDetail(entry);
  });
}
