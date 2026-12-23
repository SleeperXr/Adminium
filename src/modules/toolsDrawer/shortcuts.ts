/**
 * @file shortcuts.ts - Slide-out Tools Drawer Shortcuts & Adapter Formatter
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";

export interface ShortcutDef {
  id: string;
  name: string;
  cmd: string;
  icon: string;
}

export const AVAILABLE_SHORTCUTS: ShortcutDef[] = [
  { id: "taskmgr", name: "Task-Manager", cmd: "taskmgr", icon: "activity" },
  { id: "services", name: "Dienste", cmd: "services.msc", icon: "cpu" },
  { id: "devmgmt", name: "Geräte-Manager", cmd: "devmgmt.msc", icon: "hard-drive" },
  { id: "eventvwr", name: "Ereignisanzeige", cmd: "eventvwr.msc", icon: "file-text" },
  { id: "ncpa", name: "Netzwerkverbindungen", cmd: "ncpa.cpl", icon: "wifi" },
  { id: "powershell", name: "PowerShell (Admin)", cmd: "powershell", icon: "terminal" },
  { id: "regedit", name: "Registrierungs-Editor", cmd: "regedit", icon: "shield" },
  { id: "cleanmgr", name: "Datenträgerbereinigung", cmd: "cleanmgr.exe", icon: "trash-2" },
];

export function getShortcutIconName(sc: { name?: string; cmd?: string }): string {
  const cmdLower = (sc.cmd || "").toLowerCase();
  const nameLower = (sc.name || "").toLowerCase();

  if (nameLower.includes("task") || cmdLower.includes("taskmgr")) return "activity";
  if (nameLower.includes("dienst") || cmdLower.includes("services")) return "cpu";
  if (nameLower.includes("computer") || cmdLower.includes("compmgmt")) return "hard-drive";
  if (nameLower.includes("ereignis") || cmdLower.includes("eventvwr")) return "file-text";
  if (nameLower.includes("drucker") || cmdLower.includes("printer")) return "printer";
  if (nameLower.includes("netzwerk") || cmdLower.includes("ncpa")) return "wifi";
  if (nameLower.includes("bereinigung") || cmdLower.includes("cleanmgr")) return "trash-2";
  if (nameLower.includes("link")) return "external-link";
  if (nameLower.includes("terminal") || cmdLower.includes("powershell") || cmdLower.includes("wt"))
    return "terminal";

  return "terminal";
}

export function formatAdapterCopyText(status: any, adapterName: string): string {
  const isUp = status.status === "Up" || status.status === "Aktiv";
  const modeText = status.dhcp_enabled ? "DHCP" : "Statisch";
  const maskVal = status.netmask || status.mask || "—";
  const dnsVal = Array.isArray(status.dns_servers)
    ? status.dns_servers.join(", ")
    : status.dns_servers || status.dns || "—";
  const speedVal = status.speed || "Unbekannt";

  return [
    `Adapter: ${status.name || adapterName}`,
    `Status: ${isUp ? "Aktiv" : "Inaktiv"}`,
    `Modus: ${modeText}`,
    `IPv4: ${status.ip || "—"}`,
    `Subnetz: ${maskVal}`,
    `Gateway: ${status.gateway || "—"}`,
    `DNS: ${dnsVal}`,
    `Geschwindigkeit: ${speedVal}`,
    `MAC-Adresse: ${status.mac || "—"}`,
  ].join("\n");
}

function refreshIcons() {
  createIcons({ icons });
}

let configuredIds = ["taskmgr", "services", "devmgmt", "eventvwr", "ncpa", "powershell"];

/**
 * Renders the quick shortcuts grid in the Widget Hub using .shortcut-tile.
 * Without `selectedIds` the last selection stays, e.g. when the drawer opens.
 */
export function renderDrawerShortcuts(selectedIds?: string[]): void {
  if (selectedIds) configuredIds = selectedIds;
  const container = document.getElementById("widget-shortcuts-grid");
  if (!container) return;

  const activeShortcuts = AVAILABLE_SHORTCUTS.filter((sc) => configuredIds.includes(sc.id));

  container.innerHTML = activeShortcuts
    .map(
      (sc) => `
    <div class="shortcut-tile quick-launch-btn" data-cmd="${escapeHtml(sc.cmd)}">
      <i data-lucide="${escapeHtml(sc.icon || getShortcutIconName(sc))}"></i>
      <span>${escapeHtml(sc.name)}</span>
    </div>
  `
    )
    .join("");

  refreshIcons();

  container.querySelectorAll(".quick-launch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cmd = btn.getAttribute("data-cmd");
      if (cmd) {
        // launch_admin_tool only starts allow-listed tools. The former first
        // attempt, run_tool, was never a backend command and always failed.
        invoke("launch_admin_tool", { toolId: cmd }).catch((err) =>
          alert(`Fehler beim Starten von ${cmd}: ${err}`)
        );
      }
    });
  });
}
