// @vitest-environment jsdom
/**
 * @file index.html.test.ts - Structure, Accessibility & Security Verification for index.html
 */

import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "fs";
import * as path from "path";

describe("index.html template verification", () => {
  let htmlContent: string;
  let doc: Document;

  beforeAll(() => {
    const htmlPath = path.resolve(__dirname, "index.html");
    htmlContent = fs.readFileSync(htmlPath, "utf-8");
    const parser = new DOMParser();
    doc = parser.parseFromString(htmlContent, "text/html");
  });

  it("contains valid DOCTYPE, html language, and title", () => {
    expect(htmlContent.toLowerCase()).toContain("<!doctype html>");
    const htmlEl = doc.querySelector("html");
    expect(htmlEl?.getAttribute("lang")).toBe("de");
    expect(doc.title).toBe("Adminium");
  });

  it("enforces strict Content Security Policy (CSP)", () => {
    const cspMeta = doc.querySelector('meta[http-equiv="Content-Security-Policy"]');
    expect(cspMeta).not.toBeNull();
    const csp = cspMeta?.getAttribute("content") || "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("img-src 'self' data: asset:");
  });

  it("allows no remote origins in the CSP", () => {
    // The tool ships every asset locally: dependencies are bundled by Vite and
    // Montserrat is served from the woff2 files in src/assets/fonts.
    // Technicians run this on customer machines that may have no internet at
    // all, so a remote origin would either do nothing or become a dependency
    // the tool cannot rely on. Only Tauri's internal protocol origins are valid.
    const csp =
      doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ||
      "";
    const allowed = ["http://ipc.localhost", "https://tauri.localhost"];
    const remoteOrigins = (csp.match(/https?:\/\/[^\s;]+/g) || []).filter(
      (origin) => !allowed.includes(origin)
    );
    expect(remoteOrigins).toEqual([]);
  });

  it("keeps the meta CSP and tauri.conf.json in sync, without eval or the global API", () => {
    // Tauri applies the CSP from tauri.conf.json, the meta tag covers `vite dev`;
    // a drift between the two means one environment tests a different policy.
    const metaCsp =
      doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ||
      "";
    const tauriConf = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "src-tauri", "tauri.conf.json"), "utf-8")
    );

    expect(tauriConf.app.security.csp).toBe(metaCsp);
    expect(metaCsp).not.toContain("'unsafe-eval'");
    // Fonts are files now; data: URIs are no longer needed for them.
    expect(metaCsp).not.toMatch(/font-src[^;]*data:/);
    // Every module imports @tauri-apps/api; window.__TAURI__ is not needed.
    expect(tauriConf.app.withGlobalTauri).toBe(false);
  });

  it("loads main entry script as module with defer", () => {
    const mainScript = doc.querySelector('script[src="/src/main.ts"]');
    expect(mainScript).not.toBeNull();
    expect(mainScript?.getAttribute("type")).toBe("module");
  });

  it("defines all primary navigation tabs", () => {
    const expectedTabs = [
      "dashboard",
      "system",
      "network",
      "ipprofile",
      "unifi",
      "speedtest",
      "software",
      "updates",
      "disk_analyzer",
      "secureboot",
      "optimizer",
      "maintenance",
      "tools",
      "links",
      "settings",
    ];

    for (const tab of expectedTabs) {
      const tabBtn = doc.querySelector(`button.nav-item[data-tab="${tab}"]`);
      expect(tabBtn, `Missing navigation button with data-tab="${tab}"`).not.toBeNull();
    }
  });

  it("defines all primary view panels", () => {
    const expectedViews = [
      "dashboard-view",
      "system-view",
      "network-view",
      "ipprofile-view",
      "unifi-view",
      "speedtest-view",
      "software-view",
      "updates-view",
      "disk-view",
      "secureboot-view",
      "optimizer-view",
      "maintenance-view",
      "tools-view",
      "links-view",
      "settings-view",
    ];

    for (const viewId of expectedViews) {
      const viewEl = doc.getElementById(viewId);
      expect(viewEl, `Missing view container #${viewId}`).not.toBeNull();
    }
  });

  it("includes header and branding elements", () => {
    expect(doc.getElementById("app-logo-container")).not.toBeNull();
    expect(doc.getElementById("module-title")).not.toBeNull();
    expect(doc.getElementById("btn-minimize-to-tray")).not.toBeNull();
    expect(doc.getElementById("btn-admin-restart")).not.toBeNull();
  });

  it("includes status bar and key telemetry indicators", () => {
    expect(doc.querySelector(".status-bar")).not.toBeNull();
    expect(doc.getElementById("status-indicator")).not.toBeNull();
    expect(doc.getElementById("status-text")).not.toBeNull();
    expect(doc.getElementById("status-admin")).not.toBeNull();
    expect(doc.getElementById("status-ip")).not.toBeNull();
    expect(doc.getElementById("status-host")).not.toBeNull();
    expect(doc.getElementById("status-serial")).not.toBeNull();
    expect(doc.getElementById("status-subnet")).not.toBeNull();
    expect(doc.getElementById("status-version")).not.toBeNull();
  });

  it("includes tools drawer and widget hub elements", () => {
    expect(doc.getElementById("tools-drawer")).not.toBeNull();
    expect(doc.getElementById("tools-drawer-handle")).not.toBeNull();
    expect(doc.getElementById("tools-drawer-resizer")).not.toBeNull();
    expect(doc.getElementById("tools-drawer-close")).not.toBeNull();
  });
});
