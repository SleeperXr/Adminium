// @vitest-environment jsdom
/**
 * @file liveMonitor.test.ts - Unit Tests for Live Telemetry and Latency Monitor
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  cleanId,
  pushSample,
  formatSpeed,
  findMatchingLiveAdapter,
} from "./liveMonitor/deviceMatching";
import { updateHeroReadout } from "./liveMonitor/detailsRenderer";

describe("deviceMatching & telemetry helpers", () => {
  it("cleanId sanitizes strings for DOM element ids", () => {
    expect(cleanId("Ethernet (Adapter #1)")).toBe("Ethernet__Adapter__1_");
    expect(cleanId("C:\\Disk/0")).toBe("C__Disk_0");
    expect(cleanId("normal_id-123")).toBe("normal_id-123");
  });

  it("pushSample maintains rolling array buffer up to max limit", () => {
    const samples: number[] = [1, 2, 3];
    pushSample(samples, 4, 3);
    expect(samples).toEqual([2, 3, 4]);

    pushSample(samples, 5, 3);
    expect(samples).toEqual([3, 4, 5]);
  });

  it("formatSpeed formats bytes per second into human readable units", () => {
    expect(formatSpeed(500)).toBe("500 B/s");
    expect(formatSpeed(1024)).toBe("1.0 KB/s");
    expect(formatSpeed(1024 * 1024 * 5)).toBe("5.0 MB/s");
    expect(formatSpeed(1024 * 1024 * 1024 * 2.5)).toBe("2.5 GB/s");
  });

  it("findMatchingLiveAdapter matches by name or alias and falls back gracefully", () => {
    const telemetryData = {
      adapters: [
        { name: "Ethernet 2", rx_bytes_per_sec: 1000, tx_bytes_per_sec: 2000, is_active: true },
        {
          name: "Wi-Fi",
          alias: "WLAN",
          rx_bytes_per_sec: 500,
          tx_bytes_per_sec: 300,
          is_active: false,
        },
      ],
    };

    const match1 = findMatchingLiveAdapter("Ethernet 2", telemetryData, null);
    expect(match1).toBeDefined();
    expect(match1?.name).toBe("Ethernet 2");

    const match2 = findMatchingLiveAdapter("WLAN", telemetryData, null);
    expect(match2).toBeDefined();
    expect(match2?.name).toBe("Wi-Fi");

    const matchActive = findMatchingLiveAdapter("active", telemetryData, null);
    expect(matchActive).toBeDefined();
    expect(matchActive?.name).toBe("Ethernet 2");

    // Falls back to active adapter if not found
    const matchFallback = findMatchingLiveAdapter("NonExistent", telemetryData, null);
    expect(matchFallback).toBeDefined();
    expect(matchFallback?.name).toBe("Ethernet 2");

    // Returns null if adapters list is empty
    const matchEmpty = findMatchingLiveAdapter("any", { adapters: [] }, null);
    expect(matchEmpty).toBeNull();
  });
});

describe("detailsRenderer hero readout updates", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="monitor-hero-primary-val"></div>
      <div id="monitor-hero-secondary-val"></div>
    `;
  });

  it("updates CPU readout values properly", () => {
    const data = { cpu_usage: 24.56, cpu_temp: 55 };
    updateHeroReadout("cpu", data, null);

    expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("24.6%");
    expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toContain("55 °C");
  });

  it("updates RAM readout values properly", () => {
    const data = { ram_percent: 62.1, ram_used_gb: 19.8, ram_total_gb: 31.9 };
    updateHeroReadout("ram", data, null);

    expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("62%");
    expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toBe(
      "19.8 GB von 31.9 GB verwendet"
    );
  });

  it("updates GPU & VRAM readout values properly", () => {
    const data = {
      gpu_usage: 45,
      gpu_temp: 60,
      gpu_vram_used_mb: 4096,
      gpu_vram_total_mb: 8192,
    };
    updateHeroReadout("gpu", data, null);
    expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("45%");

    updateHeroReadout("vram", data, null);
    expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("50%");
    expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toBe(
      "4.0 GB von 8.0 GB VRAM"
    );
  });
});
