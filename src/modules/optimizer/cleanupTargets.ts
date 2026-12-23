/**
 * @file cleanupTargets.ts - Optimizer Cleanup Targets & Cache Flushing Engine
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";

export interface CleanupTarget {
  id: string;
  name: string;
  path: string;
  description: string;
}

export interface TargetStats {
  file_count: number;
  size_mb: number;
}

export function formatTargetStatsText(stats: TargetStats): string {
  if (!stats || typeof stats.file_count !== "number" || typeof stats.size_mb !== "number") {
    return "Fehler beim Laden";
  }
  return `${stats.file_count} Dateien (${stats.size_mb.toFixed(1)} MB)`;
}

export function buildTargetCardHtml(target: CleanupTarget): string {
  return `
    <div style="display: flex; justify-content: space-between; align-items: flex-start;">
      <div style="display: flex; flex-direction: column;">
        <strong style="font-size: 13px;">${escapeHtml(target.name)}</strong>
        <span style="font-size: 11px; color: var(--text-secondary); word-break: break-all;">${escapeHtml(target.path)}</span>
      </div>
      <button id="opt-open-btn-${escapeHtml(target.id)}" class="btn btn-secondary btn-small" style="white-space: nowrap;">Öffnen</button>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--text-muted); border-top: 1px solid rgba(255,255,255,0.05); padding-top: 6px;">
      <span>${escapeHtml(target.description)}</span>
      <span id="opt-stats-${escapeHtml(target.id)}">Lade...</span>
    </div>
  `;
}

export function appendLog(logOutput: HTMLTextAreaElement | null, msg: string): void {
  if (logOutput) {
    logOutput.value += `${msg}\n`;
    logOutput.scrollTop = logOutput.scrollHeight;
  }
}

export function createTargetCardElement(target: CleanupTarget): HTMLElement {
  const card = document.createElement("div");
  card.className = "card-row";
  card.style.display = "flex";
  card.style.flexDirection = "column";
  card.style.gap = "8px";
  card.style.padding = "12px 15px";
  card.style.background = "rgba(255, 255, 255, 0.02)";
  card.style.border = "1px solid var(--border)";
  card.style.borderRadius = "6px";
  card.id = `opt-target-card-${target.id}`;
  card.innerHTML = buildTargetCardHtml(target);
  return card;
}

export async function scanSingleTarget(
  target: CleanupTarget,
  logOutput: HTMLTextAreaElement | null
): Promise<void> {
  try {
    const stats = await invoke<TargetStats>("get_target_stats", { path: target.path });
    const statsSpan = document.getElementById(`opt-stats-${target.id}`);
    if (statsSpan) {
      statsSpan.textContent = formatTargetStatsText(stats);
    }
    appendLog(
      logOutput,
      `[+] Verzeichnis gescannt: ${target.name} -> ${formatTargetStatsText(stats)}`
    );
  } catch (err) {
    const statsSpan = document.getElementById(`opt-stats-${target.id}`);
    if (statsSpan) statsSpan.textContent = "Fehler beim Laden";
    appendLog(logOutput, `[-] Fehler beim Scannen von ${target.name}: ${err}`);
  }
}

export async function scanCleanupTargets(): Promise<void> {
  const scanBtn = document.getElementById("opt-btn-scan") as HTMLButtonElement | null;
  const listContainer = document.getElementById("optimizer-targets-list");
  const logOutput = document.getElementById("opt-log-output") as HTMLTextAreaElement | null;

  if (scanBtn) scanBtn.disabled = true;
  if (listContainer) {
    listContainer.innerHTML = `<div class="empty-state-small"><p>Analysiere Aufräumziele...</p></div>`;
  }
  if (logOutput) logOutput.value = "[*] Starte Scan der Bereinigungsverzeichnisse...\n";

  try {
    const cleanupTargets = await invoke<CleanupTarget[]>("get_cleanup_targets");
    if (listContainer) listContainer.innerHTML = "";

    if (cleanupTargets.length === 0) {
      if (listContainer) {
        listContainer.innerHTML = `<div class="empty-state-small"><p>Keine Aufräumziele gefunden.</p></div>`;
      }
      appendLog(logOutput, "[*] Keine Verzeichnisse gefunden.");
      return;
    }

    for (const target of cleanupTargets) {
      const card = createTargetCardElement(target);
      if (listContainer) listContainer.appendChild(card);

      const openBtn = document.getElementById(`opt-open-btn-${target.id}`);
      openBtn?.addEventListener("click", () => openTargetFolder(target));

      await scanSingleTarget(target, logOutput);
    }

    appendLog(logOutput, "[*] Scan abgeschlossen.");
  } catch (err) {
    if (listContainer) {
      listContainer.innerHTML = `<div class="empty-state-small"><p class="text-error">Fehler: ${escapeHtml(err)}</p></div>`;
    }
    appendLog(logOutput, `[-] Scan fehlgeschlagen: ${err}`);
  } finally {
    if (scanBtn) scanBtn.disabled = false;
    createIcons({ icons });
  }
}

export async function openTargetFolder(target: { name: string; path: string }): Promise<void> {
  const logOutput = document.getElementById("opt-log-output") as HTMLTextAreaElement | null;
  appendLog(logOutput, `[*] Öffne Verzeichnis: ${target.name} (${target.path})...`);

  try {
    await invoke("open_in_explorer", { path: target.path, isDir: true });
    appendLog(logOutput, `[+] Verzeichnis ${target.name} geöffnet.`);
  } catch (err) {
    appendLog(logOutput, `[-] Fehler beim Öffnen von ${target.name}: ${err}`);
    alert(`Fehler beim Öffnen: ${err}`);
  }
}

export async function clearIconCache(): Promise<void> {
  const logOutput = document.getElementById("opt-log-output") as HTMLTextAreaElement | null;
  const cacheBtn = document.getElementById("opt-btn-iconcache") as HTMLButtonElement | null;

  if (cacheBtn) cacheBtn.disabled = true;
  appendLog(logOutput, "[*] Starte Leeren des Icon Caches...");
  appendLog(
    logOutput,
    "[*] Der Windows Explorer wird beendet, Cache-Dateien werden gelöscht, und der Explorer wird neu gestartet."
  );

  try {
    const res = await invoke<string>("clear_icon_cache");
    appendLog(logOutput, `[+] ${res}`);
  } catch (err) {
    appendLog(logOutput, `[-] Fehler beim Leeren des Icon Caches: ${err}`);
  } finally {
    if (cacheBtn) cacheBtn.disabled = false;
  }
}
