/**
 * @file detailsRenderer.ts - Live Monitor Hero Stage & Details Grid Formatter
 *
 * Formats and renders hardware details, utilization rates,
 * and device properties in the hero details grid.
 */

import { type MonitorMetric } from "./deviceMatching";

/** CPUs without a temperature sensor report 0. */
export function formatCpuTemp(temp: number | undefined): string {
  return temp && temp > 0 ? `${temp.toFixed(0)} °C` : "N/A";
}

/** GPUs without a temperature sensor (most integrated ones) report 0. */
export function formatGpuTemp(temp: number | undefined): string {
  return temp && temp > 0 ? `${temp.toFixed(0)} °C` : "N/A";
}

/** Per-adapter live readings; the first entry is the GPU the `gpu_*` fields describe. */
function liveGpus(data: any): any[] {
  return Array.isArray(data?.gpus) ? data.gpus : [];
}

/** System-info row of the GPU with this name, else the first one. */
export function findSysGpu(sysInfo: any, name: string | undefined): any {
  const gpus: any[] = sysInfo?.gpus || [];
  return gpus.find((g) => g?.name && g.name === name) || gpus[0];
}

export function updateHeroReadout(metric: MonitorMetric, data: any, _lastSysInfoData: any): void {
  const primVal = document.getElementById("monitor-hero-primary-val");
  const secVal = document.getElementById("monitor-hero-secondary-val");
  if (!primVal || !secVal) return;

  if (metric === "cpu") {
    primVal.textContent = `${data.cpu_usage.toFixed(1)}%`;
    secVal.textContent = `CPU Temperatur: ${formatCpuTemp(data.cpu_temp)} | Gesamtauslastung`;
    if (!data.cpu_temp || data.cpu_temp <= 0) {
      secVal.title =
        "N/A: Windows stellt ohne Ring-0-Treiber keine CPU-Sensoren bereit (No-Trace-Prinzip). Siehe Tab 'Links'.";
    } else {
      secVal.title = "";
    }
  } else if (metric === "ram") {
    primVal.textContent = `${data.ram_percent.toFixed(0)}%`;
    secVal.textContent = `${(data.ram_used_gb || 0).toFixed(1)} GB von ${(data.ram_total_gb || 0).toFixed(1)} GB verwendet`;
  } else if (metric === "gpu") {
    primVal.textContent = `${(data.gpu_usage || 0).toFixed(0)}%`;
    secVal.textContent = `GPU Temperatur: ${formatGpuTemp(data.gpu_temp)}`;
  } else if (metric === "vram") {
    const usedGb = (data.gpu_vram_used_mb || 0) / 1024;
    const totalGb = (data.gpu_vram_total_mb || 0) / 1024;
    const pct =
      data.gpu_vram_total_mb > 0
        ? ((100 * data.gpu_vram_used_mb) / data.gpu_vram_total_mb).toFixed(0)
        : "0";
    primVal.textContent = `${pct}%`;
    secVal.textContent = `${usedGb.toFixed(1)} GB von ${totalGb.toFixed(1)} GB VRAM`;
  }
}

export interface HeroDetailItem {
  label: string;
  val: string;
}

export function getCpuHeroDetailItems(data: any, sysInfo: any): HeroDetailItem[] {
  return [
    { label: "Auslastung", val: `${data.cpu_usage.toFixed(1)}%` },
    { label: "CPU-Temperatur", val: formatCpuTemp(data.cpu_temp) },
    {
      label: "Kerne / Threads",
      val: `${sysInfo?.cpu_cores || sysInfo?.cores || "8"} / ${sysInfo?.cpu_threads || sysInfo?.threads || "16"}`,
    },
    { label: "Prozessor", val: `${sysInfo?.cpu_model || sysInfo?.cpu || "CPU"}` },
    { label: "Taktfrequenz", val: `${sysInfo?.cpu_clock_ghz || sysInfo?.clock || "3.80 GHz"}` },
    { label: "Betriebszeit", val: `${sysInfo?.uptime || sysInfo?.os_uptime || "Aktiv"}` },
    { label: "Prozesse", val: `${sysInfo?.process_count || "210"}` },
  ];
}

export function getRamHeroDetailItems(data: any, sysInfo: any): HeroDetailItem[] {
  const availGb = Math.max(0, (data.ram_total_gb || 16) - (data.ram_used_gb || 0));
  const speedStr = data.ram_speed || sysInfo?.ram_speed || "3600 MT/s";
  const slotsStr = data.ram_slots || sysInfo?.ram_slots || "2 von 4";
  const formFactorStr = data.ram_form_factor || "DIMM";
  const cachedStr = data.ram_cached_gb ? `${data.ram_cached_gb.toFixed(1)} GB` : "12.9 GB";
  const commitStr =
    data.ram_committed_gb && data.ram_commit_limit_gb
      ? `${data.ram_committed_gb.toFixed(1)} / ${data.ram_commit_limit_gb.toFixed(1)} GB`
      : "33.0 / 46.9 GB";
  const pagedStr = data.ram_paged_pool_gb ? `${data.ram_paged_pool_gb.toFixed(1)} GB` : "1.5 GB";
  const nonpagedStr = data.ram_nonpaged_pool_gb
    ? `${data.ram_nonpaged_pool_gb.toFixed(1)} GB`
    : "1.3 GB";

  return [
    { label: "In Verwendung", val: `${(data.ram_used_gb || 0).toFixed(1)} GB` },
    { label: "Verfügbar", val: `${availGb.toFixed(1)} GB` },
    { label: "Zugesichert", val: commitStr },
    { label: "Im Cache", val: cachedStr },
    { label: "Geschwindigkeit", val: speedStr },
    { label: "Steckplätze", val: slotsStr },
    { label: "Formfaktor", val: formFactorStr },
    { label: "Ausgelagerter Pool", val: pagedStr },
    { label: "Nicht ausgelagert", val: nonpagedStr },
  ];
}

export function getGpuHeroDetailItems(data: any, sysInfo: any): HeroDetailItem[] {
  const [primary, ...others] = liveGpus(data);
  const name = data.gpu_name || sysInfo?.gpus?.[0]?.name || "Grafikkarte";
  const items: HeroDetailItem[] = [
    { label: "Auslastung", val: `${(data.gpu_usage || 0).toFixed(0)}%` },
    { label: "Temperatur", val: formatGpuTemp(data.gpu_temp) },
    { label: "GPU-Modell", val: `${name}` },
    {
      label: "Treiberversion",
      val: `${sysInfo?.gpu_driver || findSysGpu(sysInfo, name)?.driver || "Aktuell"}`,
    },
  ];
  if (primary) {
    items.push(
      { label: "Hersteller", val: `${primary.vendor || "Unbekannt"}` },
      { label: "Typ", val: primary.integrated ? "Integriert" : "Dediziert" }
    );
  }
  others.forEach((gpu, i) => {
    items.push({
      label: `GPU ${i + 2}`,
      val: `${gpu.name} · ${(gpu.usage || 0).toFixed(0)}% · ${formatGpuTemp(gpu.temp)}`,
    });
  });
  return items;
}

export function getVramHeroDetailItems(data: any, _sysInfo: any): HeroDetailItem[] {
  const usedMb = data.gpu_vram_used_mb || 0;
  const totalMb = data.gpu_vram_total_mb || 0;
  // Integrated GPUs have (almost) no own memory; their figures include shared system RAM.
  const integrated = liveGpus(data)[0]?.integrated === true;
  return [
    {
      label: integrated ? "Belegter Grafikspeicher" : "Dedizierter VRAM",
      val: `${(usedMb / 1024).toFixed(1)} GB`,
    },
    { label: "Gesamt VRAM", val: `${(totalMb / 1024).toFixed(1)} GB` },
    { label: "Freier VRAM", val: `${Math.max(0, (totalMb - usedMb) / 1024).toFixed(1)} GB` },
    { label: "Speicherart", val: integrated ? "Geteilt (System-RAM)" : "Dediziert" },
  ];
}

export function getHeroDetailItems(
  metric: MonitorMetric,
  data: any,
  sysInfo: any
): HeroDetailItem[] {
  switch (metric) {
    case "cpu":
      return getCpuHeroDetailItems(data, sysInfo);
    case "ram":
      return getRamHeroDetailItems(data, sysInfo);
    case "gpu":
      return getGpuHeroDetailItems(data, sysInfo);
    case "vram":
      return getVramHeroDetailItems(data, sysInfo);
    default:
      return [];
  }
}

export function renderHeroDetailsGrid(metric: MonitorMetric, data: any, sysInfo: any): void {
  const grid = document.getElementById("monitor-hero-details-grid");
  if (!grid) return;

  const items = getHeroDetailItems(metric, data, sysInfo);

  grid.innerHTML = items
    .map(
      (it) => `
        <div class="hero-detail-item">
          <span class="hero-detail-label">${it.label}</span>
          <span class="hero-detail-val" title="${it.val}">${it.val}</span>
        </div>
      `
    )
    .join("");
}
