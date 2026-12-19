/**
 * @file session.ts - One SSH session in the built-in console
 *
 * Owns an xterm.js terminal and the backend session behind it: keystrokes go
 * to `ssh_console_write`, output arrives as base64 on a Tauri channel, and a
 * new or changed host key is shown as a question above the terminal before
 * anything else happens. Server-provided text only ever reaches the DOM as
 * textContent.
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { ConsoleEvent } from "../../bindings/ConsoleEvent";
import type { HostKeyStatus } from "../../bindings/HostKeyStatus";
import { errorMessage } from "../../utils/errors";

export interface ConsoleTarget {
  /** IP address or DNS name. */
  host: string;
  port: number;
  username: string;
  password: string;
}

export type SessionState = "connecting" | "hostKey" | "ready" | "closed";

const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";
const RESIZE_DELAY_MS = 120;

export function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function targetLabel(target: Pick<ConsoleTarget, "host" | "port" | "username">): string {
  return target.port === 22
    ? `${target.username}@${target.host}`
    : `${target.username}@${target.host}:${target.port}`;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export class ConsoleSession {
  readonly label: string;
  readonly pane: HTMLElement;
  state: SessionState = "connecting";
  onStateChange?: (state: SessionState) => void;

  private id: number | null = null;
  private readonly term: Terminal;
  private readonly fit: FitAddon;
  private readonly hostKeyBox: HTMLElement;
  private readonly termBox: HTMLElement;
  private observer?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private target: ConsoleTarget;
  /** The tab is gone: late events are ignored, a late id is closed at once. */
  private disposed = false;
  /** The size the remote PTY last heard of, as "colsxrows". */
  private sentSize = "";

  constructor(target: ConsoleTarget) {
    this.target = target;
    this.label = targetLabel(target);
    this.pane = element("div", "ssh-console-pane");
    this.pane.setAttribute("role", "tabpanel");
    this.hostKeyBox = element("div", "ssh-console-hostkey");
    this.hostKeyBox.hidden = true;
    this.termBox = element("div", "ssh-console-term");
    this.pane.append(this.hostKeyBox, this.termBox);

    this.term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
      fontSize: 13,
      scrollback: 5000,
      theme: {
        background: "#0a101d",
        foreground: "#e6edf5",
        cursor: "#00b8e6",
        selectionBackground: "#2b3a52",
      },
    });
    this.fit = new FitAddon();
    this.term.loadAddon(this.fit);
  }

  /** Call once the pane is in the document, so the terminal can measure itself. */
  async start(): Promise<void> {
    this.term.open(this.termBox);
    this.fitNow();
    this.term.onData((data) => {
      if (this.id !== null && this.state === "ready") {
        invoke("ssh_console_write", { id: this.id, data }).catch(() => {});
      }
    });
    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(() => this.scheduleResize());
      this.observer.observe(this.termBox);
    }

    const channel = new Channel<ConsoleEvent>();
    channel.onmessage = (event) => this.handle(event);

    const { host, port, username, password } = this.target;
    // The password goes to the backend once and is not kept here.
    this.target = { ...this.target, password: "" };
    const { cols, rows } = this.term;
    this.sentSize = `${cols}x${rows}`;
    try {
      const id = await invoke<number>("ssh_console_open", {
        host,
        port,
        username,
        password,
        cols,
        rows,
        onEvent: channel,
      });
      if (this.disposed) {
        // Closed while the backend was still starting: end that session too.
        invoke("ssh_console_close", { id }).catch(() => {});
        return;
      }
      this.id = id;
    } catch (err) {
      this.handle({ type: "closed", message: errorMessage(err), exitCode: null });
    }
  }

  handle(event: ConsoleEvent): void {
    if (this.disposed) return;
    switch (event.type) {
      case "status":
        this.term.writeln(`${DIM}${event.message}${RESET}`);
        break;
      case "hostKey":
        this.showHostKey(event.fingerprint, event.status);
        this.setState("hostKey");
        break;
      case "ready":
        this.hideHostKey();
        this.setState("ready");
        // The window may have changed size while the host key question was open.
        this.reportSize();
        this.term.focus();
        break;
      case "data":
        this.term.write(decodeBase64(event.data));
        break;
      case "closed": {
        this.hideHostKey();
        if (event.message) {
          this.term.writeln(`\r\n${RED}${event.message}${RESET}`);
        }
        const code = event.exitCode === null ? "" : ` (Exit-Code ${event.exitCode})`;
        this.term.writeln(`\r\n${DIM}Verbindung beendet${code}.${RESET}`);
        this.setState("closed");
        break;
      }
    }
  }

  answerHostKey(accept: boolean): void {
    this.hideHostKey();
    if (this.id === null) return;
    invoke("ssh_console_host_key", { id: this.id, accept }).catch(() => {});
    if (accept) this.term.writeln(`${DIM}Schlüssel bestätigt.${RESET}`);
  }

  /** Shows the tab again: hidden, it could not follow a change of window size. */
  focus(): void {
    this.fitNow();
    this.reportSize();
    this.term.focus();
  }

  /** Ends the session and frees the terminal. */
  dispose(): void {
    this.disposed = true;
    if (this.id !== null && this.state !== "closed") {
      invoke("ssh_console_close", { id: this.id }).catch(() => {});
    }
    this.observer?.disconnect();
    clearTimeout(this.resizeTimer);
    this.term.dispose();
    this.pane.remove();
  }

  private setState(state: SessionState): void {
    this.state = state;
    this.pane.dataset.state = state;
    this.onStateChange?.(state);
  }

  private fitNow(): void {
    // Hidden panes measure 0x0; fitting them would shrink the terminal to nothing.
    if (this.termBox.clientWidth > 0 && this.termBox.clientHeight > 0) {
      try {
        this.fit.fit();
      } catch {
        // Not measurable yet.
      }
    }
  }

  private scheduleResize(): void {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.fitNow();
      this.reportSize();
    }, RESIZE_DELAY_MS);
  }

  /**
   * Tells the remote PTY the terminal's size when it differs from what it
   * last heard. Compared with the last report rather than with the size
   * before fitting, because `focus()` may already have fitted the terminal.
   */
  private reportSize(): void {
    const { cols, rows } = this.term;
    const size = `${cols}x${rows}`;
    if (this.id === null || this.state !== "ready" || size === this.sentSize) return;
    this.sentSize = size;
    invoke("ssh_console_resize", { id: this.id, cols, rows }).catch(() => {});
  }

  private showHostKey(fingerprint: string, status: HostKeyStatus): void {
    const box = this.hostKeyBox;
    box.replaceChildren();
    const changed = status.status === "changed";
    box.classList.toggle("is-changed", changed);

    box.append(
      element(
        "p",
        "ssh-console-hostkey-title",
        changed
          ? "Achtung: Der Host-Schlüssel hat sich geändert"
          : "Erste Verbindung zu diesem Gerät"
      ),
      element(
        "p",
        "ssh-console-hostkey-text",
        changed
          ? "Das passiert nach einem Zurücksetzen oder Austausch des Geräts. Ist das nicht der " +
              "Fall, kann sich jemand dazwischengeschaltet haben."
          : "Prüfen Sie den Fingerabdruck, wenn Sie ihn kennen. Nach der Bestätigung wird er " +
              "gespeichert."
      )
    );
    const fp = element("p", "ssh-console-hostkey-fp");
    fp.append(element("span", "", "Neu: "), element("code", "", fingerprint));
    box.append(fp);
    if (status.status === "changed") {
      const old = element("p", "ssh-console-hostkey-fp");
      old.append(element("span", "", "Bisher: "), element("code", "", status.previous));
      box.append(old);
    }

    const actions = element("div", "ssh-console-hostkey-actions");
    const accept = element(
      "button",
      changed ? "btn btn-danger" : "btn btn-accent",
      changed ? "Neuen Schlüssel übernehmen" : "Vertrauen und verbinden"
    );
    accept.type = "button";
    accept.dataset.action = "accept";
    accept.addEventListener("click", () => this.answerHostKey(true));
    const decline = element("button", "btn btn-secondary", "Abbrechen");
    decline.type = "button";
    decline.dataset.action = "decline";
    decline.addEventListener("click", () => this.answerHostKey(false));
    actions.append(decline, accept);
    box.append(actions);

    box.hidden = false;
    // A changed key must not be confirmed by a stray Enter.
    (changed ? decline : accept).focus();
  }

  private hideHostKey(): void {
    this.hostKeyBox.hidden = true;
    this.hostKeyBox.replaceChildren();
  }
}
