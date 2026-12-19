/**
 * @file viewLoader.ts - UEFI Secure Boot View Status Loader & Banner Renderer
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import {
  renderKekCard,
  renderDbCard,
  renderDbxCard,
  renderRegistryCard,
  SecureBootInfo,
} from "./renderers";

function refreshIcons(): void {
  createIcons({ icons });
}

export function resolveStatusDescription(info: SecureBootInfo): string {
  if (info.overall_status === "OK") {
    return "Alle UEFI 2023 Zertifikate (KEK/DB) sind installiert und auf dem neuesten Stand.";
  }
  if (!info.secure_boot_enabled) {
    return "Secure Boot ist im BIOS/UEFI deaktiviert.";
  }
  return "System verwendet noch ältere 2011 Zertifikate. Update auf 2023 empfohlen.";
}

export function resolveStatusIcon(info: SecureBootInfo): string {
  if (info.overall_status === "OK") return "✅";
  if (info.secure_boot_enabled) return "⚠️";
  return "❌";
}

function updateBadges(info: SecureBootInfo): void {
  const sbBadge = document.getElementById("secureboot-sb-badge");
  const updatesBadge = document.getElementById("secureboot-updates-badge");

  if (sbBadge) {
    sbBadge.textContent = info.secure_boot_enabled ? "Aktiviert" : "Deaktiviert";
    sbBadge.className = info.secure_boot_enabled ? "badge badge-success" : "badge badge-danger";
  }

  if (updatesBadge) {
    const au = info.available_updates || 0;
    updatesBadge.textContent = au > 0 ? `Ja (0x${au.toString(16).toUpperCase()})` : "Keine";
    updatesBadge.className = au > 0 ? "badge badge-warning" : "badge badge-success";
  }
}

export function updateStatusBanner(info: SecureBootInfo): void {
  updateBadges(info);

  const statusTitle = document.getElementById("secureboot-status-title");
  const statusIcon = document.getElementById("secureboot-status-icon");
  const statusDesc = document.getElementById("secureboot-status-desc");

  if (statusTitle) statusTitle.textContent = info.overall_status || "Standard";
  if (statusIcon) statusIcon.textContent = resolveStatusIcon(info);
  if (statusDesc) statusDesc.textContent = resolveStatusDescription(info);
}

export async function checkAdminPrivilege(): Promise<boolean> {
  try {
    return await invoke<boolean>("is_admin");
  } catch {
    return false;
  }
}

export function renderAllCertCards(info: SecureBootInfo): void {
  const kekBody = document.getElementById("sb-kek-body");
  const dbBody = document.getElementById("sb-db-body");
  const dbxBody = document.getElementById("sb-dbx-body");
  const regBody = document.getElementById("sb-registry-body");

  renderKekCard(kekBody, info.kek || []);
  renderDbCard(dbBody, info.db || []);
  renderDbxCard(dbxBody, info.dbx_entry_count || 0);
  renderRegistryCard(regBody, info);
}

async function fetchAndRenderSecureBoot(): Promise<void> {
  const statusTitle = document.getElementById("secureboot-status-title");
  const statusDesc = document.getElementById("secureboot-status-desc");

  if (statusTitle) statusTitle.textContent = "Wird geladen...";
  if (statusDesc) statusDesc.textContent = "UEFI-Zertifikats-Status wird abgerufen...";

  try {
    const info: SecureBootInfo = await invoke("get_secureboot_status");

    updateStatusBanner(info);
    renderAllCertCards(info);
    refreshIcons();
  } catch (err) {
    console.error("Failed to load SecureBoot status:", err);
    if (statusTitle) statusTitle.textContent = "Fehler";
    if (statusDesc) statusDesc.textContent = `Fehler beim Abrufen des Status: ${err}`;
  }
}

export async function loadSecureBootStatus(): Promise<void> {
  const guard = document.getElementById("secureboot-guard");
  const main = document.getElementById("secureboot-main");

  const isAdmin = await checkAdminPrivilege();
  if (!isAdmin) {
    if (guard) guard.style.display = "flex";
    if (main) main.style.display = "none";
    refreshIcons();
    return;
  }

  if (guard) guard.style.display = "none";
  if (main) main.style.display = "block";

  await fetchAndRenderSecureBoot();
}
