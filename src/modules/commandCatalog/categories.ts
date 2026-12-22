/**
 * @file categories.ts - Category List Rendering and Expert Mode Controls
 */

import { escapeHtml } from "../../utils/html";
import { CatalogEntry, categoryDisplayNames } from "./types";

export function renderCategoriesList(
  container: HTMLElement,
  catalog: CatalogEntry[],
  activeCategory: string,
  onCategorySelect: (cat: string) => void
): void {
  const expertMode = localStorage.getItem("maint_expert_mode") === "true";

  const visibleEntries = catalog.filter((e) => {
    if (e.expert_only && !expertMode) return false;
    return true;
  });

  const categories = [
    "All",
    "Systemdateien",
    "Datentraeger",
    "WindowsUpdate",
    "Netzwerk",
    "EnergieAkku",
    "StoreApps",
    "BootWiederherstellung",
    "Diagnose",
    "StabilitaetHardware",
    "SchnellzugriffWartung",
    "Systemwerkzeuge",
    "ErweiterteWartung",
  ];

  let html = "";
  categories.forEach((cat) => {
    const displayName = categoryDisplayNames[cat] || cat;
    const isLocked = cat === "ErweiterteWartung" && !expertMode;

    const count =
      cat === "All"
        ? visibleEntries.length
        : visibleEntries.filter((e) => e.category === cat).length;

    const activeClass = activeCategory === cat ? "active" : "";
    const lockedClass = isLocked ? "locked" : "";

    html += `
      <div class="cat-item ${activeClass} ${lockedClass}" data-cat="${escapeHtml(cat)}">
        <span>${isLocked ? "🔒 " : ""}${escapeHtml(displayName)}</span>
        <span class="count">${count}</span>
      </div>
    `;
  });

  container.innerHTML = html;

  const items = container.querySelectorAll(".cat-item");
  items.forEach((item) => {
    item.addEventListener("click", () => {
      const cat = item.getAttribute("data-cat") || "All";
      const isLocked = cat === "ErweiterteWartung" && !expertMode;

      if (isLocked) {
        alert(
          "Kategorie gesperrt. Bitte aktiviere den Expertenmodus oben rechts, um diese Kategorie freizuschalten."
        );
        return;
      }

      onCategorySelect(cat);
    });
  });
}
