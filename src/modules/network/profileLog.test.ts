// @vitest-environment jsdom
/**
 * @file profileLog.test.ts - Unit tests for the shared IP profile live log
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

type LogHandler = (event: {
  payload: { interface: string; level: string; message: string };
}) => void;
let backendHandler: LogHandler | null = null;

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, handler: LogHandler) => {
    backendHandler = handler;
    return Promise.resolve(() => {});
  }),
}));

import { listen } from "@tauri-apps/api/event";
import {
  PROFILE_LOG_EVENT,
  adapterLabel,
  appendProfileLog,
  bindProfileLogPanels,
  clearProfileLog,
  profileLogText,
  resetProfileLog,
  startProfileLogOperation,
} from "./profileLog";

function panel(id: string): string {
  return `
    <div id="${id}" data-profile-log>
      <button data-profile-log-copy></button>
      <button data-profile-log-clear></button>
      <div data-profile-log-lines></div>
    </div>`;
}

function lines(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`#${id} [data-profile-log-lines]`)!;
}

describe("profileLog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    backendHandler = null;
    resetProfileLog();
    document.body.innerHTML = panel("manager") + panel("widget");
  });

  it("shows the empty hint until something is logged", () => {
    bindProfileLogPanels();
    expect(lines("manager").querySelector(".profile-log-empty")).not.toBeNull();

    appendProfileLog("info", "Erster Schritt");
    expect(lines("manager").querySelector(".profile-log-empty")).toBeNull();
  });

  it("renders every entry in both views", async () => {
    bindProfileLogPanels();
    await startProfileLogOperation("Profil anwenden auf 'Ethernet'");
    appendProfileLog("ok", "fertig");

    for (const id of ["manager", "widget"]) {
      expect(lines(id).querySelector(".profile-log-header")?.textContent).toContain(
        "Profil anwenden auf 'Ethernet'"
      );
      expect(lines(id).querySelector(".log-ok")?.textContent).toContain("fertig");
    }
  });

  it("shows entries logged before the panel was bound", () => {
    appendProfileLog("warn", "vorher");
    bindProfileLogPanels();
    expect(lines("manager").textContent).toContain("vorher");
  });

  it("appends what the backend streams, falling back to info for unknown levels", async () => {
    bindProfileLogPanels();
    await startProfileLogOperation("Test");

    expect(listen).toHaveBeenCalledWith(PROFILE_LOG_EVENT, expect.any(Function));
    backendHandler!({ payload: { interface: "Ethernet", level: "error", message: "kaputt" } });
    backendHandler!({ payload: { interface: "Ethernet", level: "debug", message: "egal" } });

    expect(lines("widget").querySelector(".log-error")?.textContent).toContain("kaputt");
    expect(lines("widget").querySelector(".log-info")?.textContent).toContain("egal");
  });

  it("subscribes to the backend only once", async () => {
    bindProfileLogPanels();
    bindProfileLogPanels();
    await startProfileLogOperation("A");
    await startProfileLogOperation("B");
    expect(listen).toHaveBeenCalledTimes(1);
  });

  it("escapes markup in messages", () => {
    bindProfileLogPanels();
    appendProfileLog("info", "<img src=x>");
    expect(lines("manager").querySelector("img")).toBeNull();
    expect(lines("manager").textContent).toContain("<img src=x>");
  });

  it("clears both views from either clear button", () => {
    bindProfileLogPanels();
    appendProfileLog("info", "weg damit");

    document.querySelector<HTMLButtonElement>("#widget [data-profile-log-clear]")!.click();

    expect(profileLogText()).toBe("");
    expect(lines("manager").textContent).not.toContain("weg damit");
  });

  it("copies the log as plain text with offsets", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    bindProfileLogPanels();
    await startProfileLogOperation("Kopiertest");
    appendProfileLog("info", "Zeile");

    document.querySelector<HTMLButtonElement>("#manager [data-profile-log-copy]")!.click();

    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain("Kopiertest");
    expect(text).toMatch(/\+\d+\.\d s {2}Zeile/);
  });

  it("keeps only the newest 300 entries", () => {
    bindProfileLogPanels();
    for (let i = 0; i < 305; i++) appendProfileLog("info", `Zeile ${i}`);

    expect(lines("manager").querySelectorAll(".profile-log-line")).toHaveLength(300);
    expect(profileLogText()).not.toContain("Zeile 4\n");
    expect(profileLogText()).toContain("Zeile 304");
  });

  it("names a missing adapter instead of printing empty quotes", () => {
    expect(adapterLabel("Ethernet")).toBe("'Ethernet'");
    expect(adapterLabel("")).toBe("(kein Adapter gewählt)");
  });

  it("clearProfileLog restores the empty hint", () => {
    bindProfileLogPanels();
    appendProfileLog("info", "x");
    clearProfileLog();
    expect(lines("manager").querySelector(".profile-log-empty")).not.toBeNull();
  });
});
