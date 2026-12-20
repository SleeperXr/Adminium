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
  renderFindings,
  SecureBootInfo,
} from "./renderers";

function refreshIcons(): void {
  createIcons({ icons });
}

export function resolveStatusDescription(info: SecureBootInfo): string {
  switch (info.overall_status) {
    case "OK":
      return "KEK und db haben die 2023-Zertifikate, Windows startet mit dem 2023-signierten Boot Manager.";
    case "Keine Adminrechte":
      return "Die UEFI-Variablen lassen sich nur mit Administratorrechten lesen.";
    case "Unsicherer Platform Key":
      return "Der Platform Key ist ein bekannter Test-Key. Secure Boot schützt so nicht, UEFI-Update des Herstellers nötig.";
    case "Update-Fehler":
      return "Windows konnte die 2023-Zertifikate nicht anwenden. Details unten im Registry-Status.";
    case "Update läuft":
      return "Windows wendet die 2023-Zertifikate gerade schrittweise an. Ggf. neu starten und später erneut prüfen.";
  }
  if (!info.secure_boot_enabled) {
    return "Secure Boot ist im BIOS/UEFI deaktiviert.";
  }
  return "System verwendet noch die 2011 Zertifikate, die seit 2026 ablaufen. Update auf 2023 erforderlich.";
}

export function resolveStatusIcon(info: SecureBootInfo): string {
  if (info.overall_status === "OK") return "✅";
  if (info.overall_status === "Unsicherer Platform Key" || info.overall_status === "Update-Fehler")
    return "❌";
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
  renderDbxCard(dbxBody, info.dbx_entry_count || 0, info.pca2011_revoked);
  renderRegistryCard(regBody, info);
  renderFindings(document.getElementById("secureboot-findings"), info.findings);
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
