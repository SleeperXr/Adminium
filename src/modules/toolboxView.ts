/**
 * @file toolboxView.ts - Admin Tools & Useful Links View Controllers
 */

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { showStatusMsg } from "../utils/status";

let isToolsInitialized = false;
let isLinksInitialized = false;

export function initializeToolsView(): void {
  if (isToolsInitialized) return;
  isToolsInitialized = true;

  document
    .getElementById("tools-btn-taskmgr")
    ?.addEventListener("click", () => launchTool("taskmgr"));
  document
    .getElementById("tools-btn-services")
    ?.addEventListener("click", () => launchTool("services.msc"));
  document
    .getElementById("tools-btn-compmgmt")
    ?.addEventListener("click", () => launchTool("compmgmt.msc"));
  document
    .getElementById("tools-btn-eventvwr")
    ?.addEventListener("click", () => launchTool("eventvwr"));
  document
    .getElementById("tools-btn-devices")
    ?.addEventListener("click", () => launchTool("devices"));
  document
    .getElementById("tools-btn-ncpa")
    ?.addEventListener("click", () => launchTool("ncpa.cpl"));
  document
    .getElementById("tools-btn-cleanmgr")
    ?.addEventListener("click", () => launchTool("cleanmgr"));
}

export async function launchTool(toolId: string): Promise<void> {
  try {
    await invoke("launch_admin_tool", { toolId });
  } catch (err) {
    alert(`Fehler beim Starten des Tools: ${err}`);
  }
}

export const LINK_MAPPINGS: Record<string, string> = {
  // Remote-Support Tools
  rustdesk: "https://rustdesk.com/",
  tv: "https://download.teamviewer.com/download/TeamViewerQS.exe",

  // System-Tool Downloads
  gsc: "https://gsmartcontrol.sourceforge.io/",
  hw: "https://www.hwinfo.com/download/",
  cpuz: "https://www.cpuid.com/softwares/cpu-z.html",
  gpuz: "https://www.techpowerup.com/gpuz/",
  wt: "https://diskanalyzer.com/",
  bcu: "https://www.bcuninstaller.com/",

  // Netzwerk-Tool Downloads
  aip: "https://www.advanced-ip-scanner.com/",
  ws: "https://www.wireshark.org/download.html",

  // Stress- & Benchmark-Tools
  memtest: "https://www.memtest86.com/",
  occt: "https://www.ocbase.com/download",
  furmark: "https://geeks3d.com/furmark/",
  prime95: "https://www.mersenne.org/download/",
  cinebench: "https://www.maxon.net/cinebench",
};

export function resetToolboxStateForTests(): void {
  isToolsInitialized = false;
  isLinksInitialized = false;
}

export function initializeLinksView(): void {
  if (isLinksInitialized) return;
  isLinksInitialized = true;

  Object.entries(LINK_MAPPINGS).forEach(([key, url]) => {
    document.getElementById(`links-btn-open-${key}`)?.addEventListener("click", () => {
      openUrl(url).catch(() => window.open(url, "_blank"));
    });
    document.getElementById(`links-btn-copy-${key}`)?.addEventListener("click", () => {
      navigator.clipboard.writeText(url);
      showStatusMsg(`Link kopiert: ${url}`);
    });
  });
}
