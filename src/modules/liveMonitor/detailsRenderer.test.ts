// @vitest-environment jsdom
/**
 * @file detailsRenderer.test.ts - Unit Tests for Live Monitor Details Renderer
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  updateHeroReadout,
  renderHeroDetailsGrid,
  getHeroDetailItems,
  getCpuHeroDetailItems,
  getRamHeroDetailItems,
  getGpuHeroDetailItems,
  getVramHeroDetailItems,
  formatGpuTemp,
  formatCpuTemp,
} from "./detailsRenderer";

describe("detailsRenderer Module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="monitor-hero-primary-val"></div>
      <div id="monitor-hero-secondary-val"></div>
      <div id="monitor-hero-details-grid"></div>
    `;
  });

  describe("updateHeroReadout", () => {
    it("renders CPU telemetry readout accurately", () => {
      updateHeroReadout("cpu", { cpu_usage: 42.5, cpu_temp: 58.2 }, {});
      expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("42.5%");
      expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toContain("58 °C");
    });

    it("renders RAM telemetry readout accurately", () => {
      updateHeroReadout("ram", { ram_percent: 60, ram_used_gb: 9.6, ram_total_gb: 16.0 }, {});
      expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("60%");
      expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toContain(
        "9.6 GB von 16.0 GB"
      );
    });

    it("renders GPU & VRAM telemetry readouts", () => {
      updateHeroReadout("gpu", { gpu_usage: 75, gpu_temp: 65 }, {});
      expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("75%");
      expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toContain("65 °C");

      updateHeroReadout("vram", { gpu_vram_used_mb: 4096, gpu_vram_total_mb: 8192 }, {});
      expect(document.getElementById("monitor-hero-primary-val")?.textContent).toBe("50%");
      expect(document.getElementById("monitor-hero-secondary-val")?.textContent).toContain(
        "4.0 GB von 8.0 GB"
      );
    });
  });

  describe("renderHeroDetailsGrid", () => {
    it("renders CPU details grid", () => {
      renderHeroDetailsGrid(
        "cpu",
        { cpu_usage: 25.0, cpu_temp: 45 },
        { physical_cores: 8, logical_cores: 16, cpu_name: "Intel i7" }
      );
      const grid = document.getElementById("monitor-hero-details-grid");
      expect(grid?.innerHTML).toContain("Auslastung");
      expect(grid?.innerHTML).toContain("25.0%");
      expect(grid?.innerHTML).toContain("Intel i7");
      expect(grid?.innerHTML).toContain("8 / 16");
    });

    it("renders RAM details grid", () => {
      renderHeroDetailsGrid(
        "ram",
        { ram_used_gb: 8.0, ram_total_gb: 32.0, ram_speed: "3200 MT/s" },
        {}
      );
      const grid = document.getElementById("monitor-hero-details-grid");
      expect(grid?.innerHTML).toContain("In Verwendung");
      expect(grid?.innerHTML).toContain("8.0 GB");
      expect(grid?.innerHTML).toContain("3200 MT/s");
    });

    it("renders GPU details grid", () => {
      renderHeroDetailsGrid(
        "gpu",
        { gpu_usage: 80, gpu_temp: 68, gpu_name: "NVIDIA RTX 4070" },
        { gpus: [{ name: "NVIDIA RTX 4070", driver: "551.23" }] }
      );
      const grid = document.getElementById("monitor-hero-details-grid");
      expect(grid?.innerHTML).toContain("NVIDIA RTX 4070");
      expect(grid?.innerHTML).toContain("551.23");
      expect(grid?.innerHTML).toContain("68 °C");
    });

    it("renders VRAM details grid", () => {
      renderHeroDetailsGrid("vram", { gpu_vram_used_mb: 6144, gpu_vram_total_mb: 12288 }, {});
      const grid = document.getElementById("monitor-hero-details-grid");
      expect(grid?.innerHTML).toContain("Dedizierter VRAM");
      expect(grid?.innerHTML).toContain("6.0 GB");
      expect(grid?.innerHTML).toContain("12.0 GB");
    });
  });

  describe("getHeroDetailItems", () => {
    it("builds CPU detail items list", () => {
      const items = getCpuHeroDetailItems({ cpu_usage: 10.5, cpu_temp: 40 }, { physical_cores: 4 });
      expect(items.some((i) => i.label === "Auslastung" && i.val === "10.5%")).toBe(true);
      expect(items.some((i) => i.label === "CPU-Temperatur" && i.val === "40 °C")).toBe(true);
    });

    it("invents no values the system does not report", () => {
      const missing = (items: { label: string; val: string }[]) =>
        items.filter((i) => i.val.startsWith("N/A")).map((i) => i.label);
      expect(missing(getCpuHeroDetailItems({ cpu_usage: 1 }, null))).toEqual([
        "CPU-Temperatur",
        "Kerne / Threads",
        "Prozessor",
        "Betriebszeit",
      ]);
      expect(
        missing(getRamHeroDetailItems({ ram_total_gb: 32, ram_used_gb: 12 }, null))
      ).toHaveLength(7);
    });

    it("builds RAM detail items list with calculated available RAM", () => {
      const items = getRamHeroDetailItems({ ram_total_gb: 32, ram_used_gb: 12 }, {});
      expect(items.some((i) => i.label === "Verfügbar" && i.val === "20.0 GB")).toBe(true);
      expect(items.some((i) => i.label === "In Verwendung" && i.val === "12.0 GB")).toBe(true);
    });

    it("shows N/A instead of 0 °C for GPUs and CPUs without a temperature sensor", () => {
      expect(formatGpuTemp(0)).toBe("N/A");
      expect(formatGpuTemp(undefined)).toBe("N/A");
      expect(formatGpuTemp(61.4)).toBe("61 °C");

      expect(formatCpuTemp(0)).toBe("N/A");
      expect(formatCpuTemp(undefined)).toBe("N/A");
      expect(formatCpuTemp(66.2)).toBe("66 °C");
    });

    it("builds GPU items for an Intel iGPU next to an AMD card", () => {
      const data = {
        gpu_usage: 64,
        gpu_temp: 58,
        gpu_name: "AMD Radeon RX 7800 XT",
        gpus: [
          { name: "AMD Radeon RX 7800 XT", vendor: "AMD", usage: 64, temp: 58, integrated: false },
          {
            name: "Intel(R) UHD Graphics 770",
            vendor: "Intel",
            usage: 12,
            temp: 0,
            integrated: true,
          },
        ],
      };
      const sysInfo = {
        gpus: [
          { name: "Intel(R) UHD Graphics 770", driver: "31.0.101.5186" },
          { name: "AMD Radeon RX 7800 XT", driver: "32.0.11021.1011" },
        ],
      };
      const items = getGpuHeroDetailItems(data, sysInfo);
      const val = (label: string) => items.find((i) => i.label === label)?.val;
      expect(val("Hersteller")).toBe("AMD");
      expect(val("Typ")).toBe("Dediziert");
      expect(val("Treiberversion")).toBe("32.0.11021.1011");
      expect(val("GPU 2")).toBe("Intel(R) UHD Graphics 770 · 12% · N/A");
      expect(items.some((i) => i.val === "PCIe x16")).toBe(false);
    });

    it("labels shared memory for an integrated primary GPU", () => {
      const items = getVramHeroDetailItems(
        {
          gpu_vram_used_mb: 1024,
          gpu_vram_total_mb: 16512,
          gpus: [{ name: "Intel(R) Iris(R) Xe Graphics", integrated: true }],
        },
        {}
      );
      expect(items[0].label).toBe("Belegter Grafikspeicher");
      expect(items.find((i) => i.label === "Speicherart")?.val).toBe("Geteilt (System-RAM)");
    });

    it("routes metric to corresponding detail item builder", () => {
      const items = getHeroDetailItems("cpu", { cpu_usage: 50 }, {});
      expect(items.length).toBeGreaterThan(0);
      expect(items[0].label).toBe("Auslastung");

      const emptyItems = getHeroDetailItems("unknown" as any, {}, {});
      expect(emptyItems).toEqual([]);
    });
  });
});
