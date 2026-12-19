// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { resolveTabTitle, NAV_TAB_TITLES } from "./navigation";

describe("Navigation Module", () => {
  it("resolves correct German titles for known navigation tabs", () => {
    expect(resolveTabTitle("dashboard")).toBe("Dashboard");
    expect(resolveTabTitle("system")).toBe("System-Info");
    expect(resolveTabTitle("network")).toBe("Netzwerk");
    expect(resolveTabTitle("speedtest")).toBe("Speedtest");
    expect(resolveTabTitle("software")).toBe("Software & Programme");
    expect(resolveTabTitle("updates")).toBe("Windows Updates");
    expect(resolveTabTitle("disk_analyzer")).toBe("Speicher-Analyse");
  });

  it("returns raw tab ID as fallback for unknown navigation tabs", () => {
    expect(resolveTabTitle("custom_tab_123")).toBe("custom_tab_123");
    expect(resolveTabTitle("unknown")).toBe("unknown");
  });

  it("contains all required navigation titles in NAV_TAB_TITLES", () => {
    expect(Object.keys(NAV_TAB_TITLES).length).toBeGreaterThanOrEqual(16);
    expect(NAV_TAB_TITLES["maintenance"]).toBe("Wartung & Tools");
    expect(NAV_TAB_TITLES["optimizer"]).toBe("System-Bereinigung");
  });
});
