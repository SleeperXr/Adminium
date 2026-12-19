// @vitest-environment jsdom
/**
 * @file winmtr.test.ts - Unit tests for WinMTR module
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  formatLossBadge,
  formatMtrAsciiExport,
  formatMtrCsvExport,
  renderWinMtrTable,
  MtrHopState,
  getActiveHops,
  setActiveHopsForTest,
  resetWinMtrButtons,
} from "./winmtr";

describe("winmtr module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="net-pane-winmtr">
        <input type="text" id="winmtr-target" value="8.8.8.8" />
        <input type="number" id="winmtr-interval" value="1000" />
        <input type="number" id="winmtr-max-hops" value="30" />
        <input type="checkbox" id="winmtr-resolve-dns" checked />
        <button id="winmtr-start-btn">Start</button>
        <button id="winmtr-stop-btn" disabled>Stop</button>
        <button id="winmtr-reset-btn">Reset</button>
        <button id="winmtr-copy-btn">Kopieren</button>
        <button id="winmtr-csv-btn">CSV</button>
        <span id="winmtr-status-text">Bereit.</span>
        <table>
          <tbody id="winmtr-table-body"></tbody>
        </table>
      </div>
    `;
  });

  it("formats loss badges with proper threshold styling", () => {
    expect(formatLossBadge(0)).toContain("badge-mtr-good");
    expect(formatLossBadge(0)).toContain("0%");

    expect(formatLossBadge(4.5)).toContain("badge-mtr-warn");
    expect(formatLossBadge(4.5)).toContain("4.5%");

    expect(formatLossBadge(12.8)).toContain("badge-mtr-danger");
    expect(formatLossBadge(12.8)).toContain("12.8%");
  });

  it("formats ASCII export table correctly", () => {
    const mockHops: MtrHopState[] = [
      {
        hop: 1,
        host: "fritz.box",
        ip: "192.168.1.1",
        loss_pct: 0,
        sent: 10,
        recv: 10,
        best_ms: 1.2,
        avrg_ms: 1.5,
        worst_ms: 2.1,
        last_ms: 1.4,
      },
      {
        hop: 2,
        host: "dns.google",
        ip: "8.8.8.8",
        loss_pct: 10,
        sent: 10,
        recv: 9,
        best_ms: 12.0,
        avrg_ms: 15.0,
        worst_ms: 22.0,
        last_ms: 14.0,
      },
    ];

    const ascii = formatMtrAsciiExport(mockHops, "8.8.8.8");
    expect(ascii).toContain("WinMTR Statistics for: 8.8.8.8");
    expect(ascii).toContain("fritz.box");
    expect(ascii).toContain("dns.google");
    expect(ascii).toContain("Loss%");
    expect(ascii).toContain("10%");
  });

  it("formats CSV export correctly", () => {
    const mockHops: MtrHopState[] = [
      {
        hop: 1,
        host: "gateway.local",
        ip: "192.168.178.1",
        loss_pct: 0,
        sent: 5,
        recv: 5,
        best_ms: 0.8,
        avrg_ms: 1.1,
        worst_ms: 1.6,
        last_ms: 0.9,
      },
    ];

    const csv = formatMtrCsvExport(mockHops);
    expect(csv).toContain("Hop;Hostname;IP;LossPct;Sent;Recv;BestMs;AvrgMs;WorstMs;LastMs");
    expect(csv).toContain('1;"gateway.local";192.168.178.1;0.0;5;5;0.8;1.1;1.6;0.9');
  });

  it("renders empty state when no hops are present", () => {
    renderWinMtrTable([]);
    const tbody = document.getElementById("winmtr-table-body");
    expect(tbody?.innerHTML).toContain("Keine Hop-Daten");
  });

  it("renders table rows dynamically when hops are provided", () => {
    const mockHops: MtrHopState[] = [
      {
        hop: 1,
        host: "router.home",
        ip: "10.0.0.1",
        loss_pct: 0,
        sent: 20,
        recv: 20,
        best_ms: 0.5,
        avrg_ms: 0.8,
        worst_ms: 1.2,
        last_ms: 0.7,
      },
    ];

    renderWinMtrTable(mockHops);
    const tbody = document.getElementById("winmtr-table-body");
    expect(tbody?.innerHTML).toContain("router.home");
    expect(tbody?.innerHTML).toContain("10.0.0.1");
    expect(tbody?.innerHTML).toContain("badge-mtr-good");
  });

  it("manages activeHops state correctly", () => {
    const mockHops: MtrHopState[] = [
      {
        hop: 1,
        host: "test.local",
        ip: "1.1.1.1",
        loss_pct: 0,
        sent: 1,
        recv: 1,
        best_ms: 5,
        avrg_ms: 5,
        worst_ms: 5,
        last_ms: 5,
      },
    ];
    setActiveHopsForTest(mockHops);
    expect(getActiveHops()).toHaveLength(1);
    expect(getActiveHops()[0].ip).toBe("1.1.1.1");
  });

  it("resets button states and stops properly", () => {
    const startBtn = document.getElementById("winmtr-start-btn") as HTMLButtonElement;
    const stopBtn = document.getElementById("winmtr-stop-btn") as HTMLButtonElement;
    const status = document.getElementById("winmtr-status-text");

    startBtn.disabled = true;
    stopBtn.disabled = false;
    if (status) status.textContent = "WinMTR läuft...";

    resetWinMtrButtons();

    expect(startBtn.disabled).toBe(false);
    expect(stopBtn.disabled).toBe(true);
    expect(status?.textContent).toBe("Angehalten.");
  });
});
