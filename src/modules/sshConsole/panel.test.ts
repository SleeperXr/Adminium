// @vitest-environment jsdom
/**
 * @file panel.test.ts - Built-in SSH console: tabs, host key question, data flow
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { ConsoleEvent } from "../../bindings/ConsoleEvent";
import { closeAllSshConsoles, openSessionCount, openSshConsole } from "./panel";
import { decodeBase64, targetLabel } from "./session";
import { openSshDialog } from "../network/sshDialog";

// Hoisted with the mocks below, which run before the module body.
const { FakeTerminal, terminals } = vi.hoisted(() => {
  const terminals: Array<InstanceType<typeof FakeTerminal>> = [];

  class FakeTerminal {
    cols = 132;
    rows = 43;
    written: string[] = [];
    disposed = false;
    private dataHandler: ((data: string) => void) | null = null;
    constructor() {
      terminals.push(this);
    }
    open(): void {}
    loadAddon(): void {}
    focus(): void {}
    write(data: Uint8Array | string): void {
      this.written.push(typeof data === "string" ? data : new TextDecoder().decode(data));
    }
    writeln(data: string): void {
      this.written.push(`${data}\n`);
    }
    onData(handler: (data: string) => void): void {
      this.dataHandler = handler;
    }
    type(data: string): void {
      this.dataHandler?.(data);
    }
    dispose(): void {
      this.disposed = true;
    }
    get text(): string {
      return this.written.join("");
    }
  }

  return { FakeTerminal, terminals };
});

vi.mock("@xterm/xterm", () => ({ Terminal: FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit(): void {}
  },
}));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("../network/sshDialog", () => ({ openSshDialog: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: (event: unknown) => void = () => {};
  },
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));
const encode = (text: string) => btoa(text);

let nextId = 1;
let channels: Array<{ onmessage: (event: ConsoleEvent) => void }> = [];

function lastChannel() {
  return channels[channels.length - 1];
}

function emit(event: ConsoleEvent) {
  lastChannel().onmessage(event);
}

function callsTo(command: string) {
  return vi
    .mocked(invoke)
    .mock.calls.filter(([cmd]) => cmd === command)
    .map(([, args]) => args);
}

const TARGET = { host: "192.168.1.20", port: 22, username: "pi", password: "geheim" };

describe("built-in SSH console", () => {
  beforeEach(() => {
    terminals.length = 0;
    channels = [];
    nextId = 1;
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "ssh_console_open") {
        channels.push((args as { onEvent: (typeof channels)[number] }).onEvent);
        return nextId++;
      }
      return undefined;
    });
  });

  afterEach(() => {
    closeAllSshConsoles();
  });

  it("opens a tab and connects with the terminal's size and the password", async () => {
    openSshConsole(TARGET);
    await flushPromises();

    expect(document.getElementById("ssh-console-panel")).not.toBeNull();
    expect(document.querySelector(".ssh-console-tab-label")!.textContent).toBe("pi@192.168.1.20");
    const [open] = callsTo("ssh_console_open") as Array<Record<string, unknown>>;
    expect(open).toMatchObject({
      host: "192.168.1.20",
      port: 22,
      username: "pi",
      password: "geheim",
      cols: 132,
      rows: 43,
    });
  });

  it("asks about a new host key and passes the answer on", async () => {
    openSshConsole(TARGET);
    await flushPromises();

    emit({ type: "hostKey", fingerprint: "SHA256:abc", status: { status: "new" } });
    const box = document.querySelector(".ssh-console-hostkey") as HTMLElement;
    expect(box.hidden).toBe(false);
    expect(box.textContent).toContain("SHA256:abc");
    expect(document.activeElement?.getAttribute("data-action")).toBe("accept");

    (box.querySelector('[data-action="accept"]') as HTMLButtonElement).click();
    expect(callsTo("ssh_console_host_key")).toEqual([{ id: 1, accept: true }]);
    expect(box.hidden).toBe(true);
  });

  it("warns about a changed key, shows both and defaults to cancel", async () => {
    openSshConsole(TARGET);
    await flushPromises();

    emit({
      type: "hostKey",
      fingerprint: "SHA256:neu",
      status: { status: "changed", previous: "SHA256:alt" },
    });
    const box = document.querySelector(".ssh-console-hostkey") as HTMLElement;
    expect(box.classList.contains("is-changed")).toBe(true);
    expect(box.textContent).toContain("SHA256:alt");
    expect(document.activeElement?.getAttribute("data-action")).toBe("decline");

    (box.querySelector('[data-action="decline"]') as HTMLButtonElement).click();
    expect(callsTo("ssh_console_host_key")).toEqual([{ id: 1, accept: false }]);
  });

  it("shows server-provided text as text, never as markup", async () => {
    openSshConsole(TARGET);
    await flushPromises();

    emit({
      type: "hostKey",
      fingerprint: '<img src=x onerror="alert(1)">',
      status: { status: "new" },
    });
    expect(document.querySelector(".ssh-console-hostkey img")).toBeNull();
  });

  it("sends keystrokes only once the shell runs, and writes output", async () => {
    openSshConsole(TARGET);
    await flushPromises();
    const term = terminals[0];

    term.type("vorher");
    emit({ type: "ready", fingerprint: "SHA256:abc" });
    emit({ type: "data", data: encode("welcome\r\n") });
    term.type("ls\r");

    expect(term.text).toContain("welcome");
    expect(callsTo("ssh_console_write")).toEqual([{ id: 1, data: "ls\r" }]);
    expect(document.querySelector(".ssh-console-tab-label")!.getAttribute("data-state")).toBe(
      "ready"
    );
  });

  it("reports why a session ended", async () => {
    openSshConsole(TARGET);
    await flushPromises();

    emit({ type: "closed", message: "Benutzer oder Passwort stimmen nicht.", exitCode: null });
    expect(terminals[0].text).toContain("Benutzer oder Passwort stimmen nicht.");
    expect(terminals[0].text).toContain("Verbindung beendet");
    expect(document.querySelector(".ssh-console-tab-label")!.getAttribute("data-state")).toBe(
      "closed"
    );
  });

  it("shows a refused start in the terminal instead of failing silently", async () => {
    vi.mocked(invoke).mockRejectedValueOnce({ kind: "InvalidInput", message: "Port ungültig." });
    openSshConsole(TARGET);
    await flushPromises();

    expect(terminals[0].text).toContain("Port ungültig.");
  });

  it("keeps several sessions in tabs and closes them one by one", async () => {
    openSshConsole(TARGET);
    await flushPromises();
    openSshConsole({ ...TARGET, host: "192.168.1.21", port: 2222 });
    await flushPromises();
    expect(openSessionCount()).toBe(2);

    const labels = [...document.querySelectorAll(".ssh-console-tab-label")];
    expect(labels.map((l) => l.textContent)).toEqual(["pi@192.168.1.20", "pi@192.168.1.21:2222"]);
    expect(labels[1].getAttribute("aria-selected")).toBe("true");
    const panes = [...document.querySelectorAll<HTMLElement>(".ssh-console-pane")];
    expect(panes.map((p) => p.hidden)).toEqual([true, false]);

    (document.querySelectorAll(".ssh-console-tab-close")[1] as HTMLButtonElement).click();
    expect(callsTo("ssh_console_close")).toEqual([{ id: 2 }]);
    expect(terminals[1].disposed).toBe(true);
    expect(openSessionCount()).toBe(1);
    expect(panes[0].hidden).toBe(false);

    (document.querySelector(".ssh-console-tab-close") as HTMLButtonElement).click();
    expect(document.getElementById("ssh-console-panel")).toBeNull();
  });

  it("minimises to a pill that brings it back", async () => {
    openSshConsole(TARGET);
    await flushPromises();
    const panel = document.getElementById("ssh-console-panel") as HTMLElement;

    (panel.querySelector('[data-action="minimize"]') as HTMLButtonElement).click();
    const pill = document.querySelector(".ssh-console-pill") as HTMLButtonElement;
    expect(panel.hidden).toBe(true);
    expect(pill.hidden).toBe(false);
    expect(pill.textContent).toBe("SSH (1)");

    pill.click();
    expect(panel.hidden).toBe(false);
    expect(pill.hidden).toBe(true);
  });

  it("ends a session the backend starts after its tab was already closed", async () => {
    let started: (id: number) => void = () => {};
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "ssh_console_open") {
        channels.push((args as { onEvent: (typeof channels)[number] }).onEvent);
        return new Promise<number>((resolve) => (started = resolve));
      }
      return undefined;
    });
    openSshConsole(TARGET);
    await flushPromises();

    (document.querySelector(".ssh-console-tab-close") as HTMLButtonElement).click();
    expect(callsTo("ssh_console_close")).toEqual([]);
    started(5);
    await flushPromises();

    expect(callsTo("ssh_console_close")).toEqual([{ id: 5 }]);
    const written = terminals[0].written.length;
    emit({ type: "data", data: encode("spät") });
    expect(terminals[0].written.length).toBe(written);
  });

  it("tells the device about a size change that happened while the tab was hidden", async () => {
    openSshConsole(TARGET);
    await flushPromises();
    emit({ type: "ready", fingerprint: "SHA256:abc" });
    const panel = document.getElementById("ssh-console-panel") as HTMLElement;
    const pill = () => document.querySelector(".ssh-console-pill") as HTMLButtonElement;

    (panel.querySelector('[data-action="minimize"]') as HTMLButtonElement).click();
    terminals[0].cols = 100; // what fitting the restored pane yields
    pill().click();
    expect(callsTo("ssh_console_resize")).toEqual([{ id: 1, cols: 100, rows: 43 }]);

    // Restoring again without a change sends nothing more.
    (panel.querySelector('[data-action="minimize"]') as HTMLButtonElement).click();
    pill().click();
    expect(callsTo("ssh_console_resize")).toHaveLength(1);
  });

  it("opens the login dialog for another host from the + after the tabs", async () => {
    openSshConsole(TARGET);
    await flushPromises();
    vi.mocked(openSshDialog).mockClear();

    const add = document.querySelector('[data-action="new"]') as HTMLButtonElement;
    expect(add.getAttribute("aria-label")).toBe("Neue SSH-Verbindung");
    expect(add.previousElementSibling?.classList.contains("ssh-console-tabs")).toBe(true);
    add.click();

    expect(openSshDialog).toHaveBeenCalledWith();
    expect(openSessionCount()).toBe(1);
  });
});

describe("console helpers", () => {
  it("decodes output bytes that are not valid UTF-8 on their own", () => {
    // Half of a "ü" arrives as one raw byte and must stay that byte.
    expect([...decodeBase64(btoa("\xc3"))]).toEqual([0xc3]);
    expect([...decodeBase64(btoa("ok"))]).toEqual([0x6f, 0x6b]);
  });

  it("names the port only when it is not 22", () => {
    expect(targetLabel({ host: "10.0.0.1", port: 22, username: "root" })).toBe("root@10.0.0.1");
    expect(targetLabel({ host: "10.0.0.1", port: 2222, username: "root" })).toBe(
      "root@10.0.0.1:2222"
    );
  });
});
