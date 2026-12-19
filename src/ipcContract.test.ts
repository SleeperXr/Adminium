/**
 * @file ipcContract.test.ts - Every command the frontend invokes must exist
 *
 * The AV cleaner, autostart toggle, drawer reboot and drawer
 * shortcuts all called command names the backend never registered, so the
 * buttons failed on every click. Unit tests mock `invoke` and accepted any
 * name; only a check against the real handler list in lib.rs catches that.
 */

import { describe, it, expect } from "vitest";
import libRs from "../src-tauri/src/lib.rs?raw";

const sources = import.meta.glob<string>(["./**/*.ts", "!./**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

function registeredCommands(): Set<string> {
  const start = libRs.indexOf("generate_handler![");
  const end = libRs.indexOf("])", start);
  const body = libRs.slice(start, end).replace(/\/\/[^\n]*/g, "");
  return new Set(
    body
      .split(/[,\s[\]]+/)
      .map((path) => path.split("::").pop() || "")
      .filter((name) => /^[a-z][a-z0-9_]*$/.test(name))
  );
}

function invokedCommands(): Map<string, string> {
  const found = new Map<string, string>();
  const pattern = /invoke(?:<[^>()]*(?:<[^>]*>[^>()]*)*>)?\(\s*"([a-z][a-z0-9_]*)"/g;
  for (const [file, text] of Object.entries(sources)) {
    for (const match of text.matchAll(pattern)) {
      found.set(match[1], file);
    }
  }
  return found;
}

describe("IPC contract", () => {
  it("finds the handler list and the frontend calls", () => {
    expect(registeredCommands().size).toBeGreaterThan(100);
    expect(invokedCommands().size).toBeGreaterThan(50);
  });

  it("invokes only commands that lib.rs registers", () => {
    const registered = registeredCommands();
    const missing = [...invokedCommands()]
      .filter(([name]) => !registered.has(name))
      .map(([name, file]) => `${name} (${file})`);
    expect(missing).toEqual([]);
  });
});
