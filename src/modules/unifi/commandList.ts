/**
 * @file commandList.ts - Markup for the UniFi command list
 *
 * The catalog is static text from this app, but it still goes through
 * `escapeHtml`: commands contain `<port>` placeholders and `|` pipes.
 */

import { escapeHtml } from "../../utils/html";
import { CATEGORY_ORDER, FAMILIES, type UnifiCommand, type UnifiFamily } from "./commandCatalog";

export function renderFamilyOptions(selected: UnifiFamily): string {
  return FAMILIES.map(
    (family) =>
      `<option value="${family.id}"${family.id === selected ? " selected" : ""}>${escapeHtml(family.label)}</option>`
  ).join("");
}

function renderCommand(command: UnifiCommand, canRun: boolean): string {
  const id = escapeHtml(command.id);
  const danger = command.danger
    ? `<span class="status-badge warning unifi-cmd-danger" title="${escapeHtml(command.danger)}">Vorsicht</span>`
    : "";
  const runDisabled = canRun ? "" : " disabled";
  const runTitle = canRun ? "Auf dem gewählten Gerät ausführen" : "Erst ein Gerät mit „SSH“ wählen";
  return `
    <li class="unifi-cmd${command.danger ? " is-danger" : ""}">
      <div class="unifi-cmd-text">
        <div class="unifi-cmd-head">
          <span class="unifi-cmd-title">${escapeHtml(command.title)}</span>${danger}
        </div>
        <code class="unifi-cmd-code">${escapeHtml(command.command)}</code>
        <p class="unifi-cmd-explanation">${escapeHtml(command.explanation)}</p>
      </div>
      <div class="unifi-cmd-actions">
        <button class="btn btn-secondary unifi-row-btn" data-unifi-cmd="insert" data-unifi-cmd-id="${id}" title="In die Befehlszeile übernehmen" aria-label="${escapeHtml(command.title)} in die Befehlszeile übernehmen">Übernehmen</button>
        <button class="btn btn-accent unifi-row-btn" data-unifi-cmd="run" data-unifi-cmd-id="${id}" title="${runTitle}" aria-label="${escapeHtml(command.title)} ausführen"${runDisabled}>Ausführen</button>
      </div>
    </li>`;
}

/** Commands grouped by category, in the catalog's category order. */
export function renderCommandGroups(commands: UnifiCommand[], canRun: boolean): string {
  if (commands.length === 0) {
    return `<p class="unifi-cmd-empty">Kein Befehl passt zur Suche.</p>`;
  }
  return CATEGORY_ORDER.map((category) => {
    const inCategory = commands.filter((command) => command.category === category);
    if (inCategory.length === 0) return "";
    return `
      <section class="unifi-cmd-group">
        <h4 class="unifi-cmd-category">${escapeHtml(category)}</h4>
        <ul class="unifi-cmd-items">${inCategory.map((command) => renderCommand(command, canRun)).join("")}</ul>
      </section>`;
  }).join("");
}
