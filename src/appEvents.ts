/**
 * @file appEvents.ts - Application UI Event Bindings & Modal Handlers
 */

import { invoke } from "@tauri-apps/api/core";
import { switchTab, navigateToTab } from "./modules/navigation";
import { toggleToolsDrawer } from "./modules/toolsDrawer";
import { openIpProfileManager } from "./modules/networkView";
import { appSettings } from "./modules/settingsView";
import { showStatusMsg } from "./appStartup";

export function bindDashboardTiles(systemInfoGetter: () => any): void {
  document.getElementById("db-tile-terminal")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const isAdmin = await invoke<boolean>("is_admin");
    if (isAdmin) {
      invoke("open_terminal").catch((err) => console.error("Failed to open terminal:", err));
    } else {
      invoke("restart_as_admin").catch((err) => {
        console.error("Failed to restart as admin:", err);
        alert(`Fehler beim Admin-Neustart: ${err}`);
      });
    }
  });
  document.getElementById("db-tile-maintenance")?.addEventListener("click", (e) => {
    e.stopPropagation();
    switchTab("maintenance");
  });
  document.getElementById("db-tile-storage")?.addEventListener("click", (e) => {
    e.stopPropagation();
    switchTab("disk_analyzer");
  });
  document.getElementById("db-tile-secureboot")?.addEventListener("click", (e) => {
    e.stopPropagation();
    switchTab("secureboot");
  });
  document.getElementById("db-tile-speedtest")?.addEventListener("click", (e) => {
    e.stopPropagation();
    navigateToTab("speedtest", "speed-iperf");
  });

  document.getElementById("db-btn-copy-ip")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const val = document.getElementById("db-public-ip-val")?.textContent || "";
    if (val && val !== "LADE..." && val !== "N/A") {
      navigator.clipboard.writeText(val);
      showStatusMsg(`öffentliche IP kopiert: ${val}`);
    }
  });

  document.getElementById("db-btn-widget-hub")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleToolsDrawer();
  });

  document.getElementById("db-btn-profile-manager")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openIpProfileManager(systemInfoGetter);
  });
}

export function bindModalListeners(): void {
  const appLogo = document.getElementById("app-logo-container");
  const aboutModal = document.getElementById("about-modal");
  const aboutClose = document.getElementById("about-modal-close");
  const statusVersion = document.getElementById("status-version");
  const settingsChangelogBtn = document.getElementById("settings-btn-changelog");
  const aboutChangelogBtn = document.getElementById("about-btn-changelog");
  const changelogModal = document.getElementById("changelog-modal");
  const changelogClose = document.getElementById("changelog-modal-close");

  appLogo?.addEventListener("click", () => {
    const versionEl = document.getElementById("status-version");
    const aboutVersionEl = document.getElementById("about-version");
    if (versionEl && aboutVersionEl) {
      aboutVersionEl.textContent = versionEl.textContent?.replace("v", "") || "0.7.9";
    }
    aboutModal?.classList.remove("hidden");
  });

  aboutClose?.addEventListener("click", () => {
    aboutModal?.classList.add("hidden");
  });

  aboutModal?.addEventListener("click", (e) => {
    if (e.target === aboutModal) {
      aboutModal.classList.add("hidden");
    }
  });

  statusVersion?.addEventListener("click", openChangelogModal);
  settingsChangelogBtn?.addEventListener("click", openChangelogModal);
  aboutChangelogBtn?.addEventListener("click", () => {
    aboutModal?.classList.add("hidden");
    openChangelogModal();
  });

  changelogClose?.addEventListener("click", closeChangelogModal);
  changelogModal?.addEventListener("click", (e) => {
    if (e.target === changelogModal) {
      closeChangelogModal();
    }
  });
}

export function bindScrollWheelSpeedOverride(): void {
  window.addEventListener(
    "wheel",
    (e) => {
      let target = e.target as HTMLElement | null;
      while (target && target !== document.body) {
        const style = window.getComputedStyle(target);
        const overflowY = style.overflowY;
        const isScrollable =
          (overflowY === "auto" || overflowY === "scroll") &&
          target.scrollHeight > target.clientHeight;
        if (isScrollable) {
          const speedFactor = Number(appSettings.SCROLL_SPEED ?? 4) / 4;
          e.preventDefault();
          target.scrollTop += e.deltaY * speedFactor;
          break;
        }
        target = target.parentElement;
      }
    },
    { passive: false }
  );
}

export async function openChangelogModal(): Promise<void> {
  const modal = document.getElementById("changelog-modal");
  const content = document.getElementById("changelog-content") as HTMLTextAreaElement | null;
  if (!modal) return;

  modal.classList.remove("hidden");
  if (content) content.value = "Lade Changelog...";

  try {
    const changelog: string = await invoke("get_app_changelog");
    if (content) content.value = changelog || "Kein Changelog verfügbar.";
  } catch (err) {
    if (content) content.value = `Fehler beim Laden des Changelogs: ${err}`;
  }
}

export function closeChangelogModal(): void {
  const modal = document.getElementById("changelog-modal");
  if (modal) modal.classList.add("hidden");
}
