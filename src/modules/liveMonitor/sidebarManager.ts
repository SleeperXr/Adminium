/**
 * @file sidebarManager.ts - Live Monitor Sidebar Tiles & Sparkline Manager
 *
 * Synchronizes hardware tiles (CPU, RAM, GPU, VRAM),
 * binds click events, and instantiates Canvas 2D sparkline visualizers.
 */

import { LatencyGraph } from "./latencyGraph";
import { type MonitorMetric } from "./deviceMatching";
import { renderHeroDetailsGrid, updateHeroReadout } from "./detailsRenderer";

export const metricSamples: Record<string, number[]> = {
  cpu: [],
  ram: [],
  gpu: [],
  vram: [],
};

// Sidebar Sparkline Graphs
export let sparkCpu: LatencyGraph | null = null;
export let sparkRam: LatencyGraph | null = null;
export let sparkGpu: LatencyGraph | null = null;
export let sparkVram: LatencyGraph | null = null;

// Main Stage Hero Graph
export let heroGraph: LatencyGraph | null = null;
export let selectedMetric: MonitorMetric = "cpu";

export function getSelectedMetric(): MonitorMetric {
  return selectedMetric;
}

export function syncDynamicSidebarTiles(_sysInfo: any, _telemetryData: any): void {
  // Disks and Network metrics removed from live monitor view as requested
}

function createSparkline(canvasId: string, color: string): LatencyGraph | null {
  if (!document.getElementById(canvasId)) return null;
  return new LatencyGraph(canvasId, {
    unit: "%",
    minVal: 0,
    maxVal: 100,
    fixedMax: true,
    sparkline: true,
    color,
  });
}

export function ensureMonitorGraphs(): void {
  if (!sparkCpu) sparkCpu = createSparkline("sidebar-cpu-canvas", "#38bdf8");
  if (!sparkRam) sparkRam = createSparkline("sidebar-ram-canvas", "#818cf8");
  if (!sparkGpu) sparkGpu = createSparkline("sidebar-gpu-canvas", "#34d399");
  if (!sparkVram) sparkVram = createSparkline("sidebar-vram-canvas", "#f472b6");

  if (!heroGraph && document.getElementById("monitor-hero-canvas")) {
    heroGraph = new LatencyGraph("monitor-hero-canvas", {
      unit: "%",
      minVal: 0,
      maxVal: 100,
      fixedMax: true,
      color: "#38bdf8",
    });
    heroGraph.setSamples(metricSamples.cpu || []);
  }
}

interface MetricDisplayConfig {
  title: string;
  subtitle: string;
  color: string;
}

const METRIC_CONFIGS: Record<MonitorMetric, MetricDisplayConfig> = {
  cpu: { title: "CPU", subtitle: "Prozessor-Auslastung", color: "#38bdf8" },
  ram: { title: "Arbeitsspeicher", subtitle: "RAM-Belegung und Auslastung", color: "#818cf8" },
  gpu: {
    title: "Grafikkarte (GPU)",
    subtitle: "Grafikprozessor-Auslastung & Temperatur",
    color: "#34d399",
  },
  vram: { title: "Grafikspeicher (VRAM)", subtitle: "Dedizierter Videospeicher", color: "#f472b6" },
};

export function selectMetric(
  metric: MonitorMetric,
  lastTelemetryData?: any,
  lastSysInfoData?: any
): void {
  selectedMetric = metric;

  document.querySelectorAll(".monitor-sidebar-tile").forEach((tile) => {
    const m = (tile as HTMLElement).dataset.metric;
    tile.classList.toggle("active", m === metric);
  });

  const heroTitle = document.getElementById("monitor-hero-title");
  const heroSub = document.getElementById("monitor-hero-subtitle");

  ensureMonitorGraphs();

  const cfg = METRIC_CONFIGS[metric];
  if (cfg) {
    if (heroTitle) heroTitle.textContent = cfg.title;
    if (heroSub) heroSub.textContent = cfg.subtitle;
    heroGraph?.setOptions({ unit: "%", minVal: 0, maxVal: 100, fixedMax: true, color: cfg.color });
    heroGraph?.setSamples(metricSamples[metric] || []);
  }

  if (lastTelemetryData) {
    updateHeroReadout(metric, lastTelemetryData, lastSysInfoData);
    renderHeroDetailsGrid(metric, lastTelemetryData, lastSysInfoData);
  }
}
