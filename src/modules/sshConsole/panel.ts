/**
 * @file panel.ts - The window that holds the built-in SSH sessions
 *
 * One floating panel with a tab per session, so a technician can keep the
 * switch, the access point and the NAS open side by side. Minimising hides
 * the panel behind a small pill in the corner; the sessions keep running.
 * The panel builds its own DOM on first use, nothing lives in index.html.
 */

import "@xterm/xterm/css/xterm.css";
import { openSshDialog } from "../network/sshDialog";
import { ConsoleSession, type ConsoleTarget, type SessionState } from "./session";

interface Tab {
  session: ConsoleSession;
  button: HTMLButtonElement;
}

const tabs: Tab[] = [];
let active: Tab | null = null;
let panel: HTMLElement | null = null;
let pill: HTMLButtonElement | null = null;

const STATE_TEXT: Record<SessionState, string> = {
  connecting: "verbindet",
  hostKey: "wartet auf Bestätigung",
  ready: "verbunden",
  closed: "beendet",
};

function button(className: string, label: string, text: string): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.title = label;
  el.setAttribute("aria-label", label);
  el.textContent = text;
  return el;
}

function ensurePanel(): HTMLElement {
  if (panel?.isConnected) return panel;

  panel = document.createElement("section");
  panel.id = "ssh-console-panel";
  panel.className = "ssh-console-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "SSH-Konsole");

  const header = document.createElement("header");
  header.className = "ssh-console-header";
  const tabList = document.createElement("div");
  tabList.className = "ssh-console-tabs";
  tabList.setAttribute("role", "tablist");
  const add = button("ssh-console-add", "Neue SSH-Verbindung", "+");
  add.dataset.action = "new";
  add.addEventListener("click", () => openSshDialog());
  const spacer = document.createElement("span");
  spacer.className = "ssh-console-spacer";
  const minimize = button("ssh-console-icon", "Minimieren", "–");
  minimize.dataset.action = "minimize";
  minimize.addEventListener("click", () => setMinimized(true));
  header.append(tabList, add, spacer, minimize);

  const body = document.createElement("div");
  body.className = "ssh-console-body";
  panel.append(header, body);
  document.body.append(panel);

  pill = button("ssh-console-pill", "SSH-Konsole wieder öffnen", "");
  pill.hidden = true;
  pill.addEventListener("click", () => setMinimized(false));
  document.body.append(pill);
  return panel;
}

function setMinimized(minimized: boolean): void {
  if (!panel || !pill) return;
  panel.hidden = minimized;
  pill.hidden = !minimized || tabs.length === 0;
  pill.textContent = `SSH (${tabs.length})`;
  if (!minimized) active?.session.focus();
}

function updateTab(tab: Tab): void {
  const state = tab.session.state;
  tab.button.dataset.state = state;
  tab.button.title = `${tab.session.label} – ${STATE_TEXT[state]}`;
}

function select(tab: Tab): void {
  active = tab;
  for (const t of tabs) {
    const selected = t === tab;
    t.button.setAttribute("aria-selected", String(selected));
    t.button.tabIndex = selected ? 0 : -1;
    t.session.pane.hidden = !selected;
  }
  tab.session.focus();
}

function closeTab(tab: Tab): void {
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  tabs.splice(index, 1);
  tab.session.dispose();
  tab.button.parentElement?.remove();

  if (tabs.length === 0) {
    active = null;
    panel?.remove();
    pill?.remove();
    panel = null;
    pill = null;
    return;
  }
  if (active === tab) select(tabs[Math.min(index, tabs.length - 1)]);
}

/** Opens a new session tab and connects. */
export function openSshConsole(target: ConsoleTarget): ConsoleSession {
  const root = ensurePanel();
  const tabList = root.querySelector(".ssh-console-tabs")!;
  const body = root.querySelector(".ssh-console-body")!;

  const session = new ConsoleSession(target);
  const wrapper = document.createElement("div");
  wrapper.className = "ssh-console-tab";
  const tabButton = button("ssh-console-tab-label", session.label, session.label);
  tabButton.setAttribute("role", "tab");
  const close = button("ssh-console-tab-close", `${session.label} schließen`, "×");
  wrapper.append(tabButton, close);
  tabList.append(wrapper);
  body.append(session.pane);

  const tab: Tab = { session, button: tabButton };
  tabs.push(tab);
  session.onStateChange = () => updateTab(tab);
  updateTab(tab);
  tabButton.addEventListener("click", () => select(tab));
  close.addEventListener("click", () => closeTab(tab));

  setMinimized(false);
  select(tab);
  void session.start();
  return session;
}

/** Open sessions, for tests and the status line. */
export function openSessionCount(): number {
  return tabs.length;
}

/** Closes every session; used by tests. */
export function closeAllSshConsoles(): void {
  for (const tab of [...tabs]) closeTab(tab);
}
