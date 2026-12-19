// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { showStatusMsg } from "./status";

describe("status utility", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<span id="status-text">Bereit</span>';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("updates the status text immediately and restores it after 2 seconds", () => {
    const el = document.getElementById("status-text")!;
    expect(el.textContent).toBe("Bereit");

    showStatusMsg("Kopiert!");
    expect(el.textContent).toBe("Kopiert!");

    vi.advanceTimersByTime(1999);
    expect(el.textContent).toBe("Kopiert!");

    vi.advanceTimersByTime(1);
    expect(el.textContent).toBe("Bereit");
  });

  it("handles missing element gracefully without error", () => {
    document.body.innerHTML = "";
    expect(() => showStatusMsg("Test")).not.toThrow();
  });
});
