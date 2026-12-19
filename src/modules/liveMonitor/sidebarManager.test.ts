// @vitest-environment jsdom
/**
 * @file sidebarManager.test.ts - Unit Tests for Live Monitor Sidebar Manager
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getSelectedMetric,
  selectMetric,
  ensureMonitorGraphs,
  syncDynamicSidebarTiles,
} from "./sidebarManager";

vi.mock("./latencyGraph", () => {
  return {
    LatencyGraph: vi.fn().mockImplementation(() => ({
      setOptions: vi.fn(),
      setSamples: vi.fn(),
      push: vi.fn(),
      draw: vi.fn(),
    })),
  };
});

vi.mock("./detailsRenderer", () => ({
  renderHeroDetailsGrid: vi.fn(),
  updateHeroReadout: vi.fn(),
}));

describe("sidebarManager Module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `
      <canvas id="sidebar-cpu-canvas"></canvas>
      <canvas id="sidebar-ram-canvas"></canvas>
      <canvas id="sidebar-gpu-canvas"></canvas>
      <canvas id="sidebar-vram-canvas"></canvas>
      <canvas id="monitor-hero-canvas"></canvas>
      <div id="monitor-hero-title"></div>
      <div id="monitor-hero-subtitle"></div>
      <div class="monitor-sidebar-tile" data-metric="cpu"></div>
      <div class="monitor-sidebar-tile" data-metric="ram"></div>
      <div class="monitor-sidebar-tile" data-metric="gpu"></div>
      <div class="monitor-sidebar-tile" data-metric="vram"></div>
    `;
  });

  it("ensures monitor graphs are instantiated for available canvases", () => {
    expect(() => ensureMonitorGraphs()).not.toThrow();
  });

  it("selects CPU metric and updates active class and titles", () => {
    selectMetric("cpu");
    expect(getSelectedMetric()).toBe("cpu");

    const cpuTile = document.querySelector('.monitor-sidebar-tile[data-metric="cpu"]');
    expect(cpuTile?.classList.contains("active")).toBe(true);

    const heroTitle = document.getElementById("monitor-hero-title");
    expect(heroTitle?.textContent).toBe("CPU");
  });

  it("selects RAM metric and updates hero titles and graph options", () => {
    selectMetric("ram");
    expect(getSelectedMetric()).toBe("ram");

    const heroTitle = document.getElementById("monitor-hero-title");
    expect(heroTitle?.textContent).toBe("Arbeitsspeicher");
    const heroSub = document.getElementById("monitor-hero-subtitle");
    expect(heroSub?.textContent).toBe("RAM-Belegung und Auslastung");
  });

  it("selects GPU and VRAM metrics properly", () => {
    selectMetric("gpu");
    expect(document.getElementById("monitor-hero-title")?.textContent).toBe("Grafikkarte (GPU)");

    selectMetric("vram");
    expect(document.getElementById("monitor-hero-title")?.textContent).toBe(
      "Grafikspeicher (VRAM)"
    );
  });

  it("syncDynamicSidebarTiles executes without throwing", () => {
    expect(() => syncDynamicSidebarTiles({}, {})).not.toThrow();
  });
});
