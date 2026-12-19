/**
 * @file tabNavigation.ts - System View Sub-Tabs Navigation (Overview vs Live Monitor)
 */

import { ensureMonitorGraphs, stopStressTest } from "../liveMonitor";

export function setupSubTabSwitching(): void {
  const tabButtons = document.querySelectorAll("#system-view .sub-tab-btn");
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetPane =
        (btn as HTMLElement).dataset.systemsubtab || (btn as HTMLElement).dataset.subtab;
      if (!targetPane) return;

      const panes = document.querySelectorAll("#system-view .sub-pane");
      panes.forEach((pane) => pane.classList.add("hidden"));

      const activePane =
        document.getElementById(`system-pane-${targetPane}`) ||
        document.getElementById(`sys-pane-${targetPane}`);
      if (activePane) {
        activePane.classList.remove("hidden");
        if (targetPane === "monitor") {
          ensureMonitorGraphs();
        } else {
          stopStressTest("Ansicht gewechselt");
        }
      }
    });
  });
}
