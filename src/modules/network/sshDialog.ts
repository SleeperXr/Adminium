/**
 * @file sshDialog.ts - Login prompt in front of every SSH session
 *
 * `ssh <ip>` without a user logs in with the name of the Windows account the
 * tool runs under ("Admin" on most technician machines), which no switch,
 * access point or Linux box knows. The dialog asks for host, user, port and
 * password first and connects in the built-in console; the Windows terminal
 * (`ssh.exe`) stays available as a fallback and asks for the password itself.
 *
 * It opens from the network scan (host filled in), from the Widget Hub and
 * from the console's "+" tab (host empty or taken from a recent connection).
 *
 * The last user per host, the last one overall as the suggestion for a new
 * host, and the recent connections (host, port, user) stay in localStorage.
 * Never the password: it is handed on once and the field is cleared.
 */

import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../../utils/errors";
import { showStatusMsg } from "../../utils/status";

export const SSH_USERS_KEY = "admintool.sshUsers";
export const SSH_RECENT_KEY = "admintool.sshRecent";
/** Fired on `window` whenever the recent connections change. */
export const SSH_RECENT_EVENT = "admintool:ssh-recent";
const LAST_USER = "_last";
const DEFAULT_PORT = 22;
const MAX_RECENT = 8;

export interface SshConnection {
  host: string;
  port: number;
  username: string;
}

type RememberedUsers = Record<string, string>;

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function readUsers(): RememberedUsers {
  const parsed = readJson(SSH_USERS_KEY);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as RememberedUsers)
    : {};
}

/** The user last used for `host`, else the last one used anywhere, else "". */
export function rememberedUser(host: string): string {
  const users = readUsers();
  const user = users[host] ?? users[LAST_USER];
  return typeof user === "string" ? user : "";
}

function isConnection(value: unknown): value is SshConnection {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.host === "string" &&
    c.host !== "" &&
    typeof c.username === "string" &&
    typeof c.port === "number" &&
    Number.isInteger(c.port) &&
    c.port >= 1 &&
    c.port <= 65535
  );
}

/** Recent connections, newest first. Broken entries are skipped. */
export function recentSshConnections(): SshConnection[] {
  const parsed = readJson(SSH_RECENT_KEY);
  return Array.isArray(parsed) ? parsed.filter(isConnection).slice(0, MAX_RECENT) : [];
}

const sameConnection = (a: SshConnection, b: SshConnection) =>
  a.host.toLowerCase() === b.host.toLowerCase() && a.port === b.port && a.username === b.username;

function remember(connection: SshConnection): void {
  try {
    const users = readUsers();
    users[connection.host] = connection.username;
    users[LAST_USER] = connection.username;
    localStorage.setItem(SSH_USERS_KEY, JSON.stringify(users));

    const recent = [
      connection,
      ...recentSshConnections().filter((c) => !sameConnection(c, connection)),
    ].slice(0, MAX_RECENT);
    localStorage.setItem(SSH_RECENT_KEY, JSON.stringify(recent));
  } catch {
    // Storage blocked: the dialog just starts empty next time.
  }
  window.dispatchEvent(new Event(SSH_RECENT_EVENT));
}

/** Removes one entry from the recent connections. */
export function forgetSshConnection(connection: SshConnection): void {
  try {
    const recent = recentSshConnections().filter((c) => !sameConnection(c, connection));
    localStorage.setItem(SSH_RECENT_KEY, JSON.stringify(recent));
  } catch {
    // Nothing stored, nothing to forget.
  }
  window.dispatchEvent(new Event(SSH_RECENT_EVENT));
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

function showError(message: string, field?: HTMLInputElement | null): void {
  const line = byId("ssh-connect-error");
  if (line) {
    line.textContent = message;
    line.hidden = false;
  }
  if (field) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
  }
}

function clearError(): void {
  const line = byId("ssh-connect-error");
  if (line) {
    line.textContent = "";
    line.hidden = true;
  }
  for (const id of ["ssh-connect-host", "ssh-connect-user", "ssh-connect-port"]) {
    byId(id)?.removeAttribute("aria-invalid");
  }
}

function clearPassword(): void {
  const field = byId<HTMLInputElement>("ssh-connect-password");
  if (field) field.value = "";
}

function closeSshDialog(): void {
  clearPassword();
  byId("ssh-connect-modal")?.classList.add("hidden");
}

/** A whole number from 1 to 65535, or null. */
function parsePort(raw: string): number | null {
  if (!/^\d{1,5}$/.test(raw.trim())) return null;
  const port = Number(raw);
  return port >= 1 && port <= 65535 ? port : null;
}

/**
 * An IP address or DNS name, by the same rules as the backend's
 * `validate_host`, so a typo is caught here and never lands in the recent
 * connections: names are dot-separated labels of letters, digits, `-` and
 * `_`, none empty or starting or ending with `-`; a trailing dot is fine.
 */
function isPlausibleHost(host: string): boolean {
  if (host.includes(":")) return /^[0-9A-Fa-f:.]{2,45}$/.test(host);
  if (host.length > 253) return false;
  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  return name
    .split(".")
    .every((label) => /^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$/.test(label));
}

/** Same rules as the backend's `validate_ssh_user`. */
function isValidSshUser(username: string): boolean {
  return /^[A-Za-z0-9._][A-Za-z0-9._-]{0,31}$/.test(username);
}

/**
 * Opens the dialog. `host` comes filled in from the network scan; from the
 * Widget Hub and the console's "+" it is empty or a recent connection.
 */
export function openSshDialog(host = "", preset: Partial<Omit<SshConnection, "host">> = {}): void {
  setupSshDialog();
  const modal = byId("ssh-connect-modal");
  const hostField = byId<HTMLInputElement>("ssh-connect-host");
  const user = byId<HTMLInputElement>("ssh-connect-user");
  const port = byId<HTMLInputElement>("ssh-connect-port");
  const password = byId<HTMLInputElement>("ssh-connect-password");
  if (!modal || !hostField || !user || !port) return;

  hostField.value = host.trim();
  user.value = preset.username ?? rememberedUser(host.trim());
  port.value = String(preset.port ?? DEFAULT_PORT);
  clearPassword();
  clearError();

  modal.classList.remove("hidden");
  // Focus what is still missing: the host, the user, else the password.
  const next = !hostField.value ? hostField : !user.value ? user : (password ?? user);
  next.focus();
}

/** Host, user and port from the form, or null after marking what is wrong. */
function readLogin(): SshConnection | null {
  const hostField = byId<HTMLInputElement>("ssh-connect-host");
  const userField = byId<HTMLInputElement>("ssh-connect-user");
  const portField = byId<HTMLInputElement>("ssh-connect-port");
  clearError();

  const host = hostField?.value.trim() ?? "";
  if (!host) {
    showError("Bitte einen Host angeben (IP-Adresse oder Name).", hostField);
    return null;
  }
  if (!isPlausibleHost(host)) {
    showError("Host ungültig. Erlaubt sind eine IP-Adresse oder ein Name.", hostField);
    return null;
  }
  const username = userField?.value.trim() ?? "";
  if (!username) {
    showError("Bitte einen Benutzer angeben.", userField);
    return null;
  }
  if (!isValidSshUser(username)) {
    showError(
      "SSH-Benutzer ungültig. Erlaubt sind Buchstaben, Ziffern, Punkt, Unterstrich und " +
        "Bindestrich (höchstens 32 Zeichen).",
      userField
    );
    return null;
  }
  const port = parsePort(portField?.value ?? "");
  if (port === null) {
    showError("Port muss eine Zahl von 1 bis 65535 sein.", portField);
    return null;
  }
  return { host, username, port };
}

/**
 * Built-in console: the backend checks host and user again before connecting.
 * xterm.js is loaded on first use, so it stays out of the start-up bundle.
 */
async function connectInConsole(): Promise<void> {
  const login = readLogin();
  if (!login) return;
  const password = byId<HTMLInputElement>("ssh-connect-password")?.value ?? "";
  remember(login);
  closeSshDialog();
  try {
    const { openSshConsole } = await import("../sshConsole/panel");
    openSshConsole({ ...login, password });
  } catch (err) {
    showStatusMsg(`SSH-Konsole konnte nicht geladen werden: ${errorMessage(err)}`);
  }
}

/** Windows terminal with ssh.exe, which asks for the password itself. */
async function connectExternally(): Promise<void> {
  const login = readLogin();
  if (!login) return;
  clearPassword();

  const button = byId<HTMLButtonElement>("ssh-connect-external");
  if (button) button.disabled = true;
  try {
    await invoke("open_ssh_terminal", { ...login });
    remember(login);
    closeSshDialog();
    showStatusMsg(
      `SSH-Terminal für ${login.username}@${login.host} geöffnet. Passwort dort eingeben.`
    );
  } catch (err) {
    showError(errorMessage(err));
  } finally {
    if (button) button.disabled = false;
  }
}

let escapeWired = false;

/**
 * Wires the dialog's buttons once per form element. Safe to call again: the
 * network view, the Widget Hub and the console all reach the dialog.
 */
export function setupSshDialog(): void {
  const form = byId("ssh-connect-form");
  if (form && !form.dataset.wired) {
    form.dataset.wired = "true";
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void connectInConsole();
    });
    byId("ssh-connect-external")?.addEventListener("click", () => void connectExternally());
    byId("ssh-connect-cancel")?.addEventListener("click", closeSshDialog);
    byId("ssh-connect-close")?.addEventListener("click", closeSshDialog);
    byId("ssh-connect-modal")?.addEventListener("click", (e) => {
      // A click on the dimmed backdrop, not inside the card.
      if (e.target === e.currentTarget) closeSshDialog();
    });
  }
  if (!escapeWired) {
    escapeWired = true;
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !byId("ssh-connect-modal")?.classList.contains("hidden")) {
        closeSshDialog();
      }
    });
  }
}
