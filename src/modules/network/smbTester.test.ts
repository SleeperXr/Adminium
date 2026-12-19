// @vitest-environment jsdom
/**
 * @file smbTester.test.ts - Unit tests for SMB Diagnostic Tester module
 */

import { describe, it, expect, beforeEach } from "vitest";
import { renderSmbResult, SmbTestResult } from "./smbTester";

describe("smbTester module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="smb-result-container" class="hidden">
        <span id="smb-res-badge"></span>
        <p id="smb-res-message"></p>
        <span id="smb-res-port445"></span>
        <span id="smb-res-port139"></span>
        <span id="smb-res-auth"></span>
        <span id="smb-res-read"></span>
        <span id="smb-res-write"></span>
        <div id="smb-res-trouble-card" class="hidden">
          <ul id="smb-res-trouble-list"></ul>
        </div>
      </div>
    `;
  });

  it("renders successful SMB test result correctly", () => {
    const successResult: SmbTestResult = {
      success: true,
      server: "192.168.1.100",
      share: "Scans",
      port_445_open: true,
      port_445_latency_ms: 2,
      port_139_open: false,
      auth_success: true,
      read_success: true,
      write_success: true,
      message: "SMB-Verbindung hergestellt und Schreibtest erfolgreich.",
      error_code: null,
      troubleshooting: [],
      duration_ms: 35,
    };

    renderSmbResult(successResult);

    const container = document.getElementById("smb-result-container");
    const badge = document.getElementById("smb-res-badge");
    const p445 = document.getElementById("smb-res-port445");
    const write = document.getElementById("smb-res-write");
    const troubleCard = document.getElementById("smb-res-trouble-card");

    expect(container?.classList.contains("hidden")).toBe(false);
    expect(badge?.textContent).toBe("Erfolgreich");
    expect(badge?.className).toContain("success");
    expect(p445?.innerHTML).toContain("Offen (2 ms)");
    expect(write?.innerHTML).toContain("Schreibtest erfolgreich");
    expect(troubleCard?.classList.contains("hidden")).toBe(true);
  });

  it("renders read-only warning when write permission is denied", () => {
    const readOnlyResult: SmbTestResult = {
      success: false,
      server: "FILESERVER",
      share: "Public",
      port_445_open: true,
      port_445_latency_ms: 5,
      port_139_open: true,
      auth_success: true,
      read_success: true,
      write_success: false,
      message: "Lesen möglich, aber Schreibzugriff verweigert.",
      error_code: "5 (Access Denied)",
      troubleshooting: ["Prüfe NTFS-Berechtigungen.", "Scan-User benötigt Schreibberechtigung."],
      duration_ms: 48,
    };

    renderSmbResult(readOnlyResult);

    const badge = document.getElementById("smb-res-badge");
    const write = document.getElementById("smb-res-write");
    const troubleCard = document.getElementById("smb-res-trouble-card");
    const troubleList = document.getElementById("smb-res-trouble-list");

    expect(badge?.textContent).toBe("Nur Leserecht");
    expect(badge?.className).toContain("warning");
    expect(write?.innerHTML).toContain("Schreibzugriff verweigert");
    expect(troubleCard?.classList.contains("hidden")).toBe(false);
    expect(troubleList?.innerHTML).toContain("Prüfe NTFS-Berechtigungen");
  });

  it("renders failure when port 445 is unreachable", () => {
    const failureResult: SmbTestResult = {
      success: false,
      server: "10.0.0.99",
      share: "Scans",
      port_445_open: false,
      port_445_latency_ms: null,
      port_139_open: false,
      auth_success: false,
      read_success: false,
      write_success: false,
      message: "Server nicht erreichbar.",
      error_code: "53 (Network Path Not Found)",
      troubleshooting: ["Port 445 durch Firewall blockiert.", "Server ist offline."],
      duration_ms: 2500,
    };

    renderSmbResult(failureResult);

    const badge = document.getElementById("smb-res-badge");
    const p445 = document.getElementById("smb-res-port445");
    const auth = document.getElementById("smb-res-auth");

    expect(badge?.textContent).toBe("Fehlgeschlagen");
    expect(badge?.className).toContain("danger");
    expect(p445?.innerHTML).toContain("Nicht erreichbar");
    expect(auth?.innerHTML).toContain("Abgewiesen");
    expect(auth?.innerHTML).toContain("53");
  });
});
