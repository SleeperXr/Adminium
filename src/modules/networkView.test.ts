// @vitest-environment jsdom
/**
 * @file networkView.test.ts - Unit Tests for Network Discovery & Diagnostics View Module
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  parseIpToNumber,
  sortHostsByIp,
  parsePortList,
  calculatePingStats,
  formatNetworkHostRowHtml,
  buildSpfRecord,
  buildDmarcRecord,
  getFavoritesFromStorage,
  saveFavoritesToStorage,
  getHistoryFromStorage,
  saveHistoryToStorage,
  DEFAULT_FAVORITE_PROFILES,
  DEFAULT_HISTORY_PROFILES,
  resetScannerButtons,
  resetPingButtons,
  resetTraceButtons,
} from "./networkView";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

vi.mock("./liveMonitor", () => ({
  LatencyGraph: class MockLatencyGraph {
    addSample() {}
    reset() {}
  },
}));

describe("networkView Module", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  describe("parseIpToNumber & sortHostsByIp", () => {
    it("converts IPv4 addresses to unsigned 32-bit integers accurately", () => {
      expect(parseIpToNumber("0.0.0.0")).toBe(0);
      expect(parseIpToNumber("192.168.1.1")).toBe(3232235777);
      expect(parseIpToNumber("10.0.0.1")).toBe(167772161);
      expect(parseIpToNumber("255.255.255.255")).toBe(4294967295);
    });

    it("returns 0 for invalid or empty IP strings", () => {
      expect(parseIpToNumber("")).toBe(0);
      expect(parseIpToNumber("invalid.ip")).toBe(0);
      expect(parseIpToNumber("192.168.1")).toBe(0);
    });

    it("sorts host arrays numerically by IPv4 address", () => {
      const hosts = [
        { ip: "192.168.1.100", name: "Host 100" },
        { ip: "192.168.1.2", name: "Host 2" },
        { ip: "10.0.0.1", name: "Gateway" },
        { ip: "192.168.1.20", name: "Host 20" },
      ];

      const sorted = sortHostsByIp(hosts);
      expect(sorted.map((h) => h.ip)).toEqual([
        "10.0.0.1",
        "192.168.1.2",
        "192.168.1.20",
        "192.168.1.100",
      ]);
    });
  });

  describe("parsePortList Helper", () => {
    it("returns default admin ports for empty or invalid input", () => {
      expect(parsePortList("")).toEqual([21, 22, 80, 443, 3389]);
      expect(parsePortList("invalid,abc")).toEqual([21, 22, 80, 443, 3389]);
    });

    it("parses comma-separated port numbers correctly", () => {
      expect(parsePortList("80, 443, 8080")).toEqual([80, 443, 8080]);
    });

    it("filters out out-of-range or negative port numbers", () => {
      expect(parsePortList("-1, 0, 80, 70000, 443")).toEqual([80, 443]);
    });
  });

  describe("calculatePingStats Helper", () => {
    it("calculates latency averages, min, max, and loss percentage", () => {
      const stats = calculatePingStats([10, 20, 30], 4);
      expect(stats.avg).toBe(20);
      expect(stats.min).toBe(10);
      expect(stats.max).toBe(30);
      expect(stats.lossPct).toBe(25); // 1 lost out of 4 (25% loss)
    });

    it("handles 100% packet loss gracefully", () => {
      const stats = calculatePingStats([], 5);
      expect(stats.avg).toBe(0);
      expect(stats.lossPct).toBe(100);
    });
  });

  describe("formatNetworkHostRowHtml Helper", () => {
    it("formats table row HTML for an online host", () => {
      const html = formatNetworkHostRowHtml({
        ip: "192.168.1.1",
        hostname: "router.local",
        mac: "00:11:22:33:44:55",
        vendor: "Cisco Systems",
        latency: 2,
        open_ports: [80, 443],
        status: "Online",
      });

      expect(html).toContain("192.168.1.1");
      expect(html).toContain("router.local");
      expect(html).toContain("Cisco Systems");
      expect(html).toContain("status-badge success");
      expect(html).toContain("Online");
      expect(html).toContain("80, 443");
    });

    it("formats table row HTML for an offline host", () => {
      const html = formatNetworkHostRowHtml({
        ip: "192.168.1.50",
        status: "Offline",
      });

      expect(html).toContain("192.168.1.50");
      expect(html).toContain("status-badge danger");
      expect(html).toContain("Offline");
      expect(html).toContain("---");
    });

    it("renders hostile scan data as text, not markup", () => {
      // Hostnames come from reverse DNS/NetBIOS and vendors from a lookup:
      // the scanned network controls both.
      const table = document.createElement("table");
      table.innerHTML = `<tbody><tr>${formatNetworkHostRowHtml({
        ip: "192.168.1.66",
        hostname: "<script>alert(1)</script>",
        mac: '"><img src=x onerror=alert(2)>',
        vendor: "<b>Evil</b> & Co",
        status: "<i>Online</i>",
      })}</tr></tbody>`;

      const cells = table.querySelectorAll("td");
      expect(table.querySelector("script, img, b, i")).toBeNull();
      expect(cells[1].textContent).toBe("<script>alert(1)</script>");
      expect(cells[2].textContent).toBe('"><img src=x onerror=alert(2)>');
      expect(cells[3].textContent).toBe("<b>Evil</b> & Co");
      expect(cells[5].textContent).toBe("<i>Online</i>");
    });
  });

  describe("buildSpfRecord Generator Helper", () => {
    it("generates default SPF record with ~all policy", () => {
      const record = buildSpfRecord({});
      expect(record).toBe("v=spf1 ~all");
    });

    it("includes A, MX, and PTR flags when enabled", () => {
      const record = buildSpfRecord({ a: true, mx: true, ptr: true, policy: "-all" });
      expect(record).toBe("v=spf1 a mx ptr -all");
    });

    it("formats multiple ip4, ip6, and include rules correctly", () => {
      const record = buildSpfRecord({
        a: true,
        ip4: "192.168.1.1, 10.0.0.2",
        ip6: "2001:db8::1",
        include: "_spf.google.com, spf.protection.outlook.com",
        policy: "~all",
      });

      expect(record).toBe(
        "v=spf1 a ip4:192.168.1.1 ip4:10.0.0.2 ip6:2001:db8::1 include:_spf.google.com include:spf.protection.outlook.com ~all"
      );
    });
  });

  describe("buildDmarcRecord Generator Helper", () => {
    it("generates default DMARC record with p=none", () => {
      const record = buildDmarcRecord({});
      expect(record).toBe("v=DMARC1; p=none");
    });

    it("generates complete DMARC record with custom policy, percentage, rua, ruf, and sp", () => {
      const record = buildDmarcRecord({
        policy: "quarantine",
        pct: "50",
        rua: "dmarc@example.com",
        ruf: "forensic@example.com",
        sp: "reject",
      });

      expect(record).toBe(
        "v=DMARC1; p=quarantine; pct=50; rua=mailto:dmarc@example.com; ruf=mailto:forensic@example.com; sp=reject"
      );
    });

    it("omits pct when set to 100%", () => {
      const record = buildDmarcRecord({ policy: "reject", pct: "100" });
      expect(record).toBe("v=DMARC1; p=reject");
    });
  });

  describe("LocalStorage Favorites & History Persistence", () => {
    it("returns default profiles when LocalStorage is empty", () => {
      expect(getFavoritesFromStorage(localStorage)).toEqual(DEFAULT_FAVORITE_PROFILES);
      expect(getHistoryFromStorage(localStorage)).toEqual(DEFAULT_HISTORY_PROFILES);
    });

    it("saves and retrieves custom favorite profiles", () => {
      const customFavs = ["10.10.0.0/16", "172.20.0.0/24"];
      saveFavoritesToStorage(customFavs, localStorage);

      expect(getFavoritesFromStorage(localStorage)).toEqual(customFavs);
    });

    it("saves and retrieves custom history profiles", () => {
      const customHist = ["10.0.0.1 (Gateway)", "192.168.1.5 (DNS)"];
      saveHistoryToStorage(customHist, localStorage);

      expect(getHistoryFromStorage(localStorage)).toEqual(customHist);
    });
  });

  describe("UI Button Resets", () => {
    it("resets scanner buttons correctly", () => {
      document.body.innerHTML = `
        <button id="net-scan-start-btn" disabled></button>
        <button id="net-scan-stop-btn"></button>
      `;

      resetScannerButtons();
      expect((document.getElementById("net-scan-start-btn") as HTMLButtonElement).disabled).toBe(
        false
      );
      expect((document.getElementById("net-scan-stop-btn") as HTMLButtonElement).disabled).toBe(
        true
      );
    });

    it("resets ping buttons correctly", () => {
      document.body.innerHTML = `
        <button id="ping-start-btn" disabled></button>
        <button id="ping-stop-btn"></button>
      `;

      resetPingButtons();
      expect((document.getElementById("ping-start-btn") as HTMLButtonElement).disabled).toBe(false);
      expect((document.getElementById("ping-stop-btn") as HTMLButtonElement).disabled).toBe(true);
    });

    it("resets trace buttons correctly", () => {
      document.body.innerHTML = `
        <button id="trace-start-btn" disabled></button>
        <button id="trace-stop-btn"></button>
      `;

      resetTraceButtons();
      expect((document.getElementById("trace-start-btn") as HTMLButtonElement).disabled).toBe(
        false
      );
      expect((document.getElementById("trace-stop-btn") as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
