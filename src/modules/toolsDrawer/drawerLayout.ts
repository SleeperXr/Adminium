/**
 * @file drawerLayout.ts - Tools Drawer Slide-out & Resizer Layout Manager
 *
 * Manages the slide-out drawer DOM state, overlay toggling, and draggable width resizer.
 */

import { renderDrawerAdapters, loadWidgetFavorites } from "./adapterWidget";
import { renderDrawerShortcuts } from "./shortcuts";

export function clampDrawerWidth(
  width: number,
  minWidth = 450,
  maxWidth = window.innerWidth - 240
): number {
  if (width < minWidth) return minWidth;
  if (width > maxWidth) return maxWidth;
  return width;
}

export function restoreSavedDrawerWidth(drawer: HTMLElement): void {
  const savedWidth = localStorage.getItem("tools-drawer-width");
  if (savedWidth) {
    const widthVal = parseInt(savedWidth, 10);
    if (widthVal >= 450 && widthVal <= window.innerWidth - 230) {
      drawer.style.width = `${widthVal}px`;
    }
  }
}

export function bindDrawerDragEvents(drawer: HTMLElement, resizer: HTMLElement): void {
  let isDragging = false;
  let startX = 0;
  let startWidth = 0;

  resizer.addEventListener("mousedown", (e: MouseEvent) => {
    isDragging = true;
    startX = e.clientX;
    startWidth = drawer.getBoundingClientRect().width;
    resizer.classList.add("active");
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";
  });

  document.addEventListener("mousemove", (e: MouseEvent) => {
    if (!isDragging) return;
    const deltaX = startX - e.clientX;
    const newWidth = clampDrawerWidth(startWidth + deltaX);
    drawer.style.width = `${newWidth}px`;
  });

  document.addEventListener("mouseup", () => {
    if (isDragging) {
      isDragging = false;
      resizer.classList.remove("active");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      localStorage.setItem("tools-drawer-width", `${drawer.getBoundingClientRect().width}`);
    }
  });
}

/** Sets up the drag-to-resize functionality on `#tools-drawer-resizer` */
export function setupDrawerResizer(): void {
  const resizer = document.getElementById("tools-drawer-resizer");
  const drawer = document.getElementById("tools-drawer");
  if (!resizer || !drawer) return;

  restoreSavedDrawerWidth(drawer);
  bindDrawerDragEvents(drawer, resizer);
}

export function toggleToolsDrawer(): void {
  const drawer = document.getElementById("tools-drawer");
  const overlay = document.getElementById("tools-drawer-overlay");
  const arrow = document.querySelector(".handle-arrow");
  if (!drawer) return;

  const isOpen = drawer.classList.toggle("open");
  overlay?.classList.toggle("open", isOpen);
  if (arrow) {
    arrow.textContent = isOpen ? "›" : "‹";
  }

  if (isOpen) {
    renderDrawerAdapters();
    renderDrawerShortcuts();
    void loadWidgetFavorites();
  }
}

/** Shows or hides the Widget Hub, as chosen in the settings. */
export function applyWidgetHubEnabled(enabled: boolean): void {
  if (!enabled) closeToolsDrawer();
  document.getElementById("tools-drawer-handle")?.classList.toggle("hidden", !enabled);
}

export function closeToolsDrawer(): void {
  const drawer = document.getElementById("tools-drawer");
  const overlay = document.getElementById("tools-drawer-overlay");
  const arrow = document.querySelector(".handle-arrow");
  if (drawer) drawer.classList.remove("open");
  if (overlay) overlay.classList.remove("open");
  if (arrow) arrow.textContent = "‹";
}
