/**
 * @file shortcutsModal.ts - Settings Shortcuts Configuration Modal Handler
 */

import { escapeHtml } from "../../utils/html";
import { AVAILABLE_SHORTCUTS } from "../toolsDrawer/shortcuts";
import { renderDrawerShortcuts } from "../toolsDrawer";
import { getAppSettings, saveAppSettings } from "./storage";

export function setupShortcutsModalHandlers(): void {
  const modal = document.getElementById("shortcuts-config-modal");
  const openBtn = document.getElementById("settings-btn-shortcuts");
  const closeBtn = document.getElementById("shortcuts-modal-close");
  const cancelBtn = document.getElementById("shortcuts-btn-cancel");
  const saveBtn = document.getElementById("shortcuts-btn-save");
  const listContainer = document.getElementById("shortcuts-config-list");

  openBtn?.addEventListener("click", () => {
    if (!listContainer || !modal) return;
    const settings = getAppSettings();
    const activeIds: string[] = settings.CUSTOM_SHORTCUTS || [
      "taskmgr",
      "services",
      "devmgmt",
      "eventvwr",
      "ncpa",
      "powershell",
    ];

    listContainer.innerHTML = AVAILABLE_SHORTCUTS.map(
      (sc) => `
      <label class="card-row" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; cursor: pointer;">
        <div style="display: flex; align-items: center; gap: 10px;">
          <i data-lucide="${escapeHtml(sc.icon)}" style="width: 16px; height: 16px; color: var(--accent);"></i>
          <span style="font-size: 13px; font-weight: 600;">${escapeHtml(sc.name)}</span>
        </div>
        <input type="checkbox" class="shortcut-config-checkbox" value="${escapeHtml(sc.id)}" ${
          activeIds.includes(sc.id) ? "checked" : ""
        } />
      </label>
    `
    ).join("");

    modal.classList.remove("hidden");
  });

  const closeModal = () => modal?.classList.add("hidden");

  closeBtn?.addEventListener("click", closeModal);
  cancelBtn?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  saveBtn?.addEventListener("click", () => {
    const checkedBoxes = document.querySelectorAll<HTMLInputElement>(
      ".shortcut-config-checkbox:checked"
    );
    const selectedIds = Array.from(checkedBoxes).map((cb) => cb.value);
    const settings = getAppSettings();
    settings.CUSTOM_SHORTCUTS = selectedIds;
    renderDrawerShortcuts(selectedIds);
    saveAppSettings();
    closeModal();
  });
}
