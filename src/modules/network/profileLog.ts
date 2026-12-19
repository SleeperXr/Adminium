/**
 * @file profileLog.ts - Live log of IP profile changes
 *
 * Applying a profile showed nothing but a disabled button for up to 15 s, so
 * a slow module import, a DHCP server that does not answer and a hung call all
 * looked the same. The backend now streams every PowerShell step as an
 * `ip-profile-log` event (src-tauri/src/network/profile_log.rs); the frontend
 * adds its own lines around it (validation, status refresh).
 *
 * The manager view and the drawer widget share one log: every element marked
 * `data-profile-log` renders the same entries, so a change started in one view
 * is visible in the other.
 */

import { listen } from "@tauri-apps/api/event";
import { escapeHtml } from "../../utils/html";

export type ProfileLogLevel = "info" | "ok" | "warn" | "error";

interface ProfileLogEvent {
  interface: string;
  level: ProfileLogLevel;
  message: string;
}

interface ProfileLogEntry {
  level: ProfileLogLevel;
  message: string;
  /** Milliseconds since the operation started; null for a section header. */
  offsetMs: number | null;
}

export const PROFILE_LOG_EVENT = "ip-profile-log";
const MAX_ENTRIES = 300;
const EMPTY_TEXT = "Noch keine Aktion. Hier erscheint jeder Schritt beim Anwenden.";

let entries: ProfileLogEntry[] = [];
let operationStart = Date.now();
let listenerReady: Promise<void> | null = null;

function knownLevel(level: string): ProfileLogLevel {
  return level === "ok" || level === "warn" || level === "error" ? level : "info";
}

function formatOffset(offsetMs: number): string {
  return `+${(offsetMs / 1000).toFixed(1)} s`;
}

function entryText(entry: ProfileLogEntry): string {
  return entry.offsetMs === null
    ? `── ${entry.message}`
    : `${formatOffset(entry.offsetMs)}  ${entry.message}`;
}

function renderEntry(entry: ProfileLogEntry): HTMLElement {
  const line = document.createElement("div");
  if (entry.offsetMs === null) {
    line.className = "profile-log-line profile-log-header";
    line.textContent = `── ${entry.message}`;
    return line;
  }
  line.className = `profile-log-line log-${entry.level}`;
  line.innerHTML = `<span class="profile-log-time">${formatOffset(entry.offsetMs)}</span><span class="profile-log-msg">${escapeHtml(entry.message)}</span>`;
  return line;
}

function logBodies(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-profile-log-lines]"));
}

function renderAll(): void {
  for (const body of logBodies()) {
    body.innerHTML = "";
    if (entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "profile-log-empty";
      empty.textContent = EMPTY_TEXT;
      body.appendChild(empty);
      continue;
    }
    for (const entry of entries) body.appendChild(renderEntry(entry));
    body.scrollTop = body.scrollHeight;
  }
}

function push(entry: ProfileLogEntry): void {
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) {
    entries = entries.slice(-MAX_ENTRIES);
    renderAll();
    return;
  }
  for (const body of logBodies()) {
    body.querySelector(".profile-log-empty")?.remove();
    body.appendChild(renderEntry(entry));
    body.scrollTop = body.scrollHeight;
  }
}

export function appendProfileLog(level: ProfileLogLevel, message: string): void {
  push({ level: knownLevel(level), message, offsetMs: Date.now() - operationStart });
}

/** Subscribes to the backend stream once; later calls share the subscription. */
export function ensureProfileLogListener(): Promise<void> {
  if (!listenerReady) {
    listenerReady = listen<ProfileLogEvent>(PROFILE_LOG_EVENT, (event) => {
      appendProfileLog(knownLevel(event.payload.level), event.payload.message);
    })
      .then(() => undefined)
      .catch((err) => {
        console.error("Live-Log konnte nicht abonniert werden:", err);
      });
  }
  return listenerReady;
}

/**
 * Opens a new section and restarts the clock.
 *
 * Awaits the subscription so the first backend lines are not emitted before
 * anyone listens.
 */
export async function startProfileLogOperation(title: string): Promise<void> {
  await ensureProfileLogListener();
  operationStart = Date.now();
  const time = new Date().toLocaleTimeString("de-DE");
  push({ level: "info", message: `${time} ${title}`, offsetMs: null });
}

/** Adapter name for a section title; both views log before checking the selection. */
export function adapterLabel(adapter: string): string {
  return adapter ? `'${adapter}'` : "(kein Adapter gewählt)";
}

export function clearProfileLog(): void {
  entries = [];
  renderAll();
}

export function profileLogText(): string {
  return entries.map(entryText).join("\n");
}

/** Wires the copy/clear buttons of every log panel and renders what is there. */
export function bindProfileLogPanels(): void {
  void ensureProfileLogListener();
  document.querySelectorAll<HTMLElement>("[data-profile-log]").forEach((panel) => {
    if (panel.dataset.bound === "true") return;
    panel.dataset.bound = "true";
    panel.querySelector("[data-profile-log-clear]")?.addEventListener("click", clearProfileLog);
    panel.querySelector("[data-profile-log-copy]")?.addEventListener("click", () => {
      void navigator.clipboard?.writeText(profileLogText());
    });
  });
  renderAll();
}

/** Test seam. */
export function resetProfileLog(): void {
  entries = [];
  operationStart = Date.now();
  listenerReady = null;
}
