// @vitest-environment jsdom
/**
 * @file sshQuickConnect.test.ts - SSH quick menu in the Widget Hub
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { openSshDialog } from "../network/sshDialog";
import { connectionLabel, setupSshQuickConnect } from "./sshQuickConnect";

const store = vi.hoisted(() => ({
  recent: [] as Array<{ host: string; port: number; username: string }>,
}));

vi.mock("../network/sshDialog", () => ({
  SSH_RECENT_EVENT: "admintool:ssh-recent",
  openSshDialog: vi.fn(),
  recentSshConnections: () => store.recent,
  forgetSshConnection: vi.fn((c: { host: string }) => {
    store.recent = store.recent.filter((r) => r.host !== c.host);
    window.dispatchEvent(new Event("admintool:ssh-recent"));
  }),
}));

const MARKUP = `
  <div id="tools-drawer" class="tools-drawer open"></div>
  <button id="widget-ssh-new"></button>
  <ul id="widget-ssh-recent"></ul>
`;

const items = () => [...document.querySelectorAll<HTMLElement>(".widget-ssh-item")];

describe("SSH quick menu", () => {
  beforeEach(() => {
    document.body.innerHTML = MARKUP;
    store.recent = [];
    vi.mocked(openSshDialog).mockClear();
  });

  it("opens an empty dialog for a new connection and closes the drawer", () => {
    setupSshQuickConnect();
    document.getElementById("widget-ssh-new")!.click();

    expect(openSshDialog).toHaveBeenCalledWith(undefined, undefined);
    expect(document.getElementById("tools-drawer")!.classList.contains("open")).toBe(false);
  });

  it("says so when there are no recent connections yet", () => {
    setupSshQuickConnect();
    expect(items()).toHaveLength(0);
    expect(document.querySelector(".widget-ssh-empty")).not.toBeNull();
  });

  it("lists recent connections and fills the dialog from one", () => {
    store.recent = [
      { host: "10.0.0.5", port: 22, username: "pi" },
      { host: "nas01", port: 2222, username: "admin" },
    ];
    setupSshQuickConnect();

    expect(items().map((i) => i.querySelector(".widget-ssh-open")!.textContent)).toEqual([
      "pi@10.0.0.5",
      "admin@nas01:2222",
    ]);
    items()[1].querySelector<HTMLButtonElement>(".widget-ssh-open")!.click();
    expect(openSshDialog).toHaveBeenCalledWith("nas01", { port: 2222, username: "admin" });
  });

  it("follows changes to the list and can forget an entry", () => {
    store.recent = [{ host: "10.0.0.5", port: 22, username: "pi" }];
    setupSshQuickConnect();
    expect(items()).toHaveLength(1);

    items()[0].querySelector<HTMLButtonElement>(".widget-ssh-forget")!.click();
    expect(items()).toHaveLength(0);

    store.recent = [{ host: "10.0.0.9", port: 22, username: "root" }];
    window.dispatchEvent(new Event("admintool:ssh-recent"));
    expect(items()).toHaveLength(1);
  });

  it("shows host names as text, never as markup", () => {
    store.recent = [{ host: "<img src=x onerror=alert(1)>", port: 22, username: "pi" }];
    setupSshQuickConnect();
    expect(document.querySelector("#widget-ssh-recent img")).toBeNull();
  });

  it("names the port only when it is not 22", () => {
    expect(connectionLabel({ host: "h", port: 22, username: "u" })).toBe("u@h");
    expect(connectionLabel({ host: "h", port: 2200, username: "u" })).toBe("u@h:2200");
  });
});
