// @vitest-environment jsdom
/**
 * @file sshDialog.test.ts - The login prompt in front of an SSH session
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { openSshConsole } from "../sshConsole/panel";
import {
  forgetSshConnection,
  openSshDialog,
  recentSshConnections,
  rememberedUser,
  setupSshDialog,
  SSH_RECENT_EVENT,
  SSH_RECENT_KEY,
  SSH_USERS_KEY,
} from "./sshDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("lucide", () => ({ createIcons: vi.fn(), icons: {} }));
vi.mock("../sshConsole/panel", () => ({ openSshConsole: vi.fn() }));

// The console module is imported on demand; let that import settle too.
const flushPromises = async () => {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const MARKUP = `
  <div id="ssh-connect-modal" class="modal-overlay hidden">
    <form id="ssh-connect-form">
      <button type="button" id="ssh-connect-close"></button>
      <input id="ssh-connect-host" />
      <input id="ssh-connect-user" />
      <input id="ssh-connect-port" type="number" value="22" />
      <input id="ssh-connect-password" type="password" />
      <p id="ssh-connect-error" hidden></p>
      <button type="button" id="ssh-connect-cancel"></button>
      <button type="button" id="ssh-connect-external"></button>
      <button type="submit" id="ssh-connect-submit"></button>
    </form>
  </div>
  <div id="status-text"></div>
`;

const modal = () => document.getElementById("ssh-connect-modal")!;
const hostInput = () => document.getElementById("ssh-connect-host") as HTMLInputElement;
const userInput = () => document.getElementById("ssh-connect-user") as HTMLInputElement;
const portInput = () => document.getElementById("ssh-connect-port") as HTMLInputElement;
const passwordInput = () => document.getElementById("ssh-connect-password") as HTMLInputElement;
const errorLine = () => document.getElementById("ssh-connect-error") as HTMLElement;
const submit = () =>
  document
    .getElementById("ssh-connect-form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const external = () => document.getElementById("ssh-connect-external")!.click();

describe("sshDialog", () => {
  beforeEach(() => {
    document.body.innerHTML = MARKUP;
    localStorage.clear();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(undefined);
    vi.mocked(openSshConsole).mockReset();
    setupSshDialog();
  });

  it("asks for the user instead of connecting with the Windows account", () => {
    openSshDialog("192.168.1.10");

    expect(modal().classList.contains("hidden")).toBe(false);
    expect(hostInput().value).toBe("192.168.1.10");
    expect(invoke).not.toHaveBeenCalled();
    expect(openSshConsole).not.toHaveBeenCalled();
  });

  it("connects in the built-in console with user, port and password", async () => {
    openSshDialog("192.168.1.10");
    userInput().value = " pi ";
    portInput().value = "2222";
    passwordInput().value = "geheim";
    submit();
    await flushPromises();

    expect(openSshConsole).toHaveBeenCalledWith({
      host: "192.168.1.10",
      port: 2222,
      username: "pi",
      password: "geheim",
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(modal().classList.contains("hidden")).toBe(true);
  });

  it("forgets the password as soon as the dialog has handed it on", async () => {
    openSshDialog("192.168.1.10");
    userInput().value = "pi";
    passwordInput().value = "geheim";
    submit();
    await flushPromises();
    expect(passwordInput().value).toBe("");

    openSshDialog("192.168.1.10");
    expect(passwordInput().value).toBe("");
    expect(JSON.stringify(localStorage)).not.toContain("geheim");
  });

  it("can still open the Windows terminal, without the password", async () => {
    openSshDialog("192.168.1.10");
    userInput().value = "pi";
    portInput().value = "2222";
    passwordInput().value = "geheim";
    external();
    await flushPromises();

    expect(invoke).toHaveBeenCalledWith("open_ssh_terminal", {
      host: "192.168.1.10",
      username: "pi",
      port: 2222,
    });
    expect(openSshConsole).not.toHaveBeenCalled();
    expect(passwordInput().value).toBe("");
    expect(modal().classList.contains("hidden")).toBe(true);
  });

  it("refuses an empty user and keeps the dialog open", async () => {
    openSshDialog("192.168.1.10");
    userInput().value = "   ";
    submit();
    await flushPromises();

    expect(openSshConsole).not.toHaveBeenCalled();
    expect(errorLine().hidden).toBe(false);
    expect(userInput().getAttribute("aria-invalid")).toBe("true");
    expect(modal().classList.contains("hidden")).toBe(false);
  });

  it("refuses a user the backend would refuse, before remembering it", async () => {
    openSshDialog("192.168.1.10");
    for (const bad of ["admin@lab", "a b", "-oX", "a&b", "x".repeat(33)]) {
      userInput().value = bad;
      submit();
      external();
      await flushPromises();
      expect(openSshConsole, bad).not.toHaveBeenCalled();
      expect(invoke, bad).not.toHaveBeenCalled();
      expect(userInput().getAttribute("aria-invalid"), bad).toBe("true");
    }
    expect(rememberedUser("192.168.1.10")).toBe("");
  });

  it("accepts the user and host names the backend accepts", async () => {
    openSshDialog();
    hostInput().value = "fe80::1";
    userInput().value = "svc.backup_01-x";
    submit();
    await flushPromises();
    expect(openSshConsole).toHaveBeenCalledTimes(1);

    openSshDialog();
    hostInput().value = "switch_01.firma.local.";
    userInput().value = "ubnt";
    submit();
    await flushPromises();
    expect(openSshConsole).toHaveBeenCalledTimes(2);
  });

  it("refuses a port outside 1-65535", async () => {
    openSshDialog("192.168.1.10");
    userInput().value = "root";
    for (const bad of ["0", "70000", "", "abc", "22.5"]) {
      portInput().value = bad;
      submit();
      external();
      await flushPromises();
      expect(openSshConsole, bad).not.toHaveBeenCalled();
      expect(invoke, bad).not.toHaveBeenCalled();
      expect(errorLine().hidden, bad).toBe(false);
    }
  });

  it("shows the backend's refusal of the Windows terminal in the dialog", async () => {
    vi.mocked(invoke).mockRejectedValueOnce({
      kind: "InvalidInput",
      message: "SSH-Benutzer ungültig.",
    });
    openSshDialog("192.168.1.10");
    userInput().value = "root";
    external();
    await flushPromises();

    expect(errorLine().textContent).toBe("SSH-Benutzer ungültig.");
    expect(modal().classList.contains("hidden")).toBe(false);
    expect(rememberedUser("192.168.1.10")).toBe("");
  });

  it("remembers the user per host, and the last one for new hosts", async () => {
    openSshDialog("192.168.1.10");
    userInput().value = "pi";
    submit();
    await flushPromises();

    openSshDialog("192.168.1.20");
    userInput().value = "ubnt";
    external();
    await flushPromises();

    expect(rememberedUser("192.168.1.10")).toBe("pi");
    expect(rememberedUser("192.168.1.20")).toBe("ubnt");
    expect(rememberedUser("192.168.1.99")).toBe("ubnt");

    openSshDialog("192.168.1.10");
    expect(userInput().value).toBe("pi");
  });

  it("starts empty and copes with unreadable storage", () => {
    localStorage.setItem(SSH_USERS_KEY, "{kaputt");
    expect(rememberedUser("192.168.1.10")).toBe("");

    openSshDialog("192.168.1.10");
    expect(userInput().value).toBe("");
    expect(portInput().value).toBe("22");
  });

  it("closes on cancel, the close button and Escape without connecting", () => {
    for (const close of [
      () => document.getElementById("ssh-connect-cancel")!.click(),
      () => document.getElementById("ssh-connect-close")!.click(),
      () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    ]) {
      openSshDialog("192.168.1.10");
      passwordInput().value = "geheim";
      close();
      expect(modal().classList.contains("hidden")).toBe(true);
      expect(passwordInput().value).toBe("");
    }
    expect(invoke).not.toHaveBeenCalled();
    expect(openSshConsole).not.toHaveBeenCalled();
  });

  it("opens empty for a new connection and starts at the host field", () => {
    openSshDialog();

    expect(modal().classList.contains("hidden")).toBe(false);
    expect(hostInput().value).toBe("");
    expect(portInput().value).toBe("22");
    expect(document.activeElement).toBe(hostInput());
  });

  it("connects to a typed host name", async () => {
    openSshDialog();
    hostInput().value = " nas01.firma.local ";
    userInput().value = "admin";
    passwordInput().value = "geheim";
    submit();
    await flushPromises();

    expect(openSshConsole).toHaveBeenCalledWith({
      host: "nas01.firma.local",
      port: 22,
      username: "admin",
      password: "geheim",
    });
  });

  it("refuses an empty or malformed host", async () => {
    openSshDialog();
    userInput().value = "pi";
    for (const bad of [
      "",
      "   ",
      "pi@10.0.0.1",
      "ssh://10.0.0.1",
      "a b",
      "-oProxyCommand",
      "host..local",
      "host-",
      "nas.-intern.local",
    ]) {
      hostInput().value = bad;
      submit();
      external();
      await flushPromises();
      expect(openSshConsole, bad).not.toHaveBeenCalled();
      expect(invoke, bad).not.toHaveBeenCalled();
      expect(hostInput().getAttribute("aria-invalid"), bad).toBe("true");
    }
  });

  it("takes port and user of a recent connection, so only the password is left", () => {
    openSshDialog("10.0.0.5", { port: 2222, username: "ubnt" });

    expect(hostInput().value).toBe("10.0.0.5");
    expect(portInput().value).toBe("2222");
    expect(userInput().value).toBe("ubnt");
    expect(document.activeElement).toBe(passwordInput());
  });

  it("keeps recent connections newest first, without duplicates or passwords", async () => {
    const changed = vi.fn();
    window.addEventListener(SSH_RECENT_EVENT, changed);
    for (const [host, user] of [
      ["10.0.0.1", "pi"],
      ["10.0.0.2", "root"],
      ["10.0.0.1", "pi"],
    ]) {
      openSshDialog(host);
      userInput().value = user;
      passwordInput().value = "geheim";
      submit();
      await flushPromises();
    }
    window.removeEventListener(SSH_RECENT_EVENT, changed);

    expect(recentSshConnections()).toEqual([
      { host: "10.0.0.1", port: 22, username: "pi" },
      { host: "10.0.0.2", port: 22, username: "root" },
    ]);
    expect(changed).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem(SSH_RECENT_KEY)).not.toContain("geheim");
  });

  it("keeps at most eight recent connections and can forget one", async () => {
    for (let i = 1; i <= 10; i++) {
      openSshDialog(`10.0.0.${i}`);
      userInput().value = "pi";
      submit();
      await flushPromises();
    }
    const recent = recentSshConnections();
    expect(recent).toHaveLength(8);
    expect(recent[0].host).toBe("10.0.0.10");

    forgetSshConnection(recent[0]);
    expect(recentSshConnections().map((c) => c.host)).not.toContain("10.0.0.10");
  });

  it("skips broken stored connections", () => {
    localStorage.setItem(
      SSH_RECENT_KEY,
      JSON.stringify([
        { host: "10.0.0.1", port: 22, username: "pi" },
        { host: "", port: 22, username: "x" },
        { host: "10.0.0.2", port: 0, username: "x" },
        "kaputt",
      ])
    );
    expect(recentSshConnections()).toEqual([{ host: "10.0.0.1", port: 22, username: "pi" }]);
    localStorage.setItem(SSH_RECENT_KEY, "{kaputt");
    expect(recentSshConnections()).toEqual([]);
  });

  it("connects only once when it was set up from several places", async () => {
    setupSshDialog();
    setupSshDialog();
    openSshDialog("192.168.1.10");
    userInput().value = "pi";
    submit();
    await flushPromises();

    expect(openSshConsole).toHaveBeenCalledTimes(1);
  });
});
