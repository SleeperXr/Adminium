/**
 * @file sshQuickConnect.ts - SSH quick menu in the Widget Hub
 *
 * "Neue SSH-Verbindung" opens the login dialog with an empty host; below it
 * the recent connections (host, port, user; never a password) open the
 * dialog filled in, so only the password is left to type. The list follows
 * the dialog through the `SSH_RECENT_EVENT` it fires after every connect.
 */

import {
  forgetSshConnection,
  openSshDialog,
  recentSshConnections,
  SSH_RECENT_EVENT,
  type SshConnection,
} from "../network/sshDialog";
import { closeToolsDrawer } from "./drawerLayout";

export function connectionLabel(c: SshConnection): string {
  return c.port === 22 ? `${c.username}@${c.host}` : `${c.username}@${c.host}:${c.port}`;
}

function openDialog(host?: string, preset?: Omit<SshConnection, "host">): void {
  closeToolsDrawer();
  openSshDialog(host, preset);
}

/** Renders the recent connections into `#widget-ssh-recent`. */
export function renderSshQuickConnect(): void {
  const list = document.getElementById("widget-ssh-recent");
  if (!list) return;
  list.replaceChildren();

  const recent = recentSshConnections();
  if (recent.length === 0) {
    const empty = document.createElement("li");
    empty.className = "widget-ssh-empty";
    empty.textContent = "Noch keine Verbindungen. Zuletzt genutzte erscheinen hier.";
    list.append(empty);
    return;
  }

  for (const connection of recent) {
    const label = connectionLabel(connection);
    const item = document.createElement("li");
    item.className = "widget-ssh-item";

    const open = document.createElement("button");
    open.type = "button";
    open.className = "widget-ssh-open";
    open.textContent = label;
    open.title = `${label} verbinden`;
    open.addEventListener("click", () =>
      openDialog(connection.host, { port: connection.port, username: connection.username })
    );

    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "widget-ssh-forget";
    forget.textContent = "×";
    forget.title = `${label} aus der Liste entfernen`;
    forget.setAttribute("aria-label", forget.title);
    forget.addEventListener("click", () => forgetSshConnection(connection));

    item.append(open, forget);
    list.append(item);
  }
}

let wired = false;

export function setupSshQuickConnect(): void {
  document.getElementById("widget-ssh-new")?.addEventListener("click", () => openDialog());
  renderSshQuickConnect();
  if (!wired) {
    wired = true;
    window.addEventListener(SSH_RECENT_EVENT, renderSshQuickConnect);
  }
}
