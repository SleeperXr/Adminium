/**
 * @file controls.ts - Software View Event Handlers & Lifecycle
 */

import { invoke } from "@tauri-apps/api/core";
import {
  getAllSoftware,
  setAllSoftware,
  getTbody,
  getCountBadge,
  fetchInstalledSoftware,
} from "./loader";
import { renderSoftwareList, getSelectedSoftware } from "./renderer";

let isSoftwareInitialized = false;
let softwareSortCol = "name";
let softwareSortAsc = true;

export function getSoftwareSortCol(): string {
  return softwareSortCol;
}

export function isSoftwareSortAsc(): boolean {
  return softwareSortAsc;
}

export function initializeSoftwareView(): void {
  if (isSoftwareInitialized) {
    return;
  }
  isSoftwareInitialized = true;

  const searchInput = document.getElementById("software-search") as HTMLInputElement;
  if (searchInput) {
    let searchTimeout: any = null;
    searchInput.addEventListener("input", () => {
      if (searchTimeout) clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        renderSoftwareList(softwareSortCol, softwareSortAsc);
      }, 200);
    });
  }

  const headers = document.querySelectorAll("#software-view th.sortable");
  headers.forEach((h) => {
    h.addEventListener("click", () => {
      const col = h.getAttribute("data-sort") || "name";
      if (softwareSortCol === col) {
        softwareSortAsc = !softwareSortAsc;
      } else {
        softwareSortCol = col;
        softwareSortAsc = true;
      }

      headers.forEach((header) => {
        header.classList.remove("asc", "desc");
      });
      h.classList.add(softwareSortAsc ? "asc" : "desc");

      renderSoftwareList(softwareSortCol, softwareSortAsc);
    });
  });

  const refreshBtn = document.getElementById("software-btn-refresh");
  refreshBtn?.addEventListener("click", () => {
    loadSoftwareList(true);
  });

  const copyBtn = document.getElementById("soft-ctx-copy-name");
  copyBtn?.addEventListener("click", () => {
    const selected = getSelectedSoftware();
    if (selected) {
      navigator.clipboard.writeText(selected.name);
    }
  });

  document.getElementById("soft-ctx-uninstall")?.addEventListener("click", () => {
    const selected = getSelectedSoftware();
    if (selected) uninstallSoftware(selected.name);
  });

  document.addEventListener("click", () => {
    const ctx = document.getElementById("software-context-menu");
    ctx?.classList.add("hidden");
  });

  loadSoftwareList();
}

export async function uninstallSoftware(name: string): Promise<void> {
  if (!confirm(`Deinstallation von "${name}" starten?`)) return;
  try {
    await invoke("uninstall_software", { name });
  } catch (e) {
    alert(String(e));
  }
}

export async function loadSoftwareList(force = false): Promise<void> {
  const tbody = getTbody();
  const countBadge = getCountBadge();
  const loadingCard = document.getElementById("software-loading-card");
  const tableContainer = document.getElementById("software-table-container");

  const currentList = getAllSoftware();
  if (force || currentList.length === 0) {
    if (loadingCard) loadingCard.classList.remove("hidden");
    if (tableContainer) tableContainer.classList.add("hidden");
    if (countBadge) countBadge.textContent = "Programme werden geladen...";

    try {
      const allSoftware = await fetchInstalledSoftware();
      setAllSoftware(allSoftware);
      if (countBadge) countBadge.textContent = `${allSoftware.length} Programme installiert`;
    } catch (e) {
      console.error("Fehler beim Laden der Softwareliste:", e);
      if (countBadge) countBadge.textContent = "Fehler beim Laden";
      if (loadingCard) loadingCard.classList.add("hidden");
      if (tableContainer) tableContainer.classList.remove("hidden");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--danger); padding:20px;">Fehler beim Laden der Softwareliste.</td></tr>`;
      }
      return;
    }
  }

  if (loadingCard) loadingCard.classList.add("hidden");
  if (tableContainer) tableContainer.classList.remove("hidden");

  renderSoftwareList(softwareSortCol, softwareSortAsc);
}
