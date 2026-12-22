/**
 * @file pollingEngine.ts - High-Frequency Live Telemetry Polling Engine
 *
 * Coordinates live IPC telemetry collection, hardware stats propagation,
 * history tracking, and snapshot exports.
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { showStatusMsg } from "../../appStartup";
import { pushSample, type MonitorMetric } from "./deviceMatching";
import {
  metricSamples,
  sparkCpu,
  sparkRam,
  sparkGpu,
  sparkVram,
  heroGraph,
  selectedMetric,
  syncDynamicSidebarTiles,
  ensureMonitorGraphs,
  selectMetric,
} from "./sidebarManager";
import {
  formatCpuTemp,
  formatGpuTemp,
  renderHeroDetailsGrid,
  updateHeroReadout,
} from "./detailsRenderer";
import {
  initStressController,
  handleLiveTelemetrySample,
  stopStressTest,
} from "./stressController";

let vitalStatsInterval: any = null;
let hasLoggedFirstVitalStats = false;
let pollingStartTime = performance.now();
let isMonitorPaused = false;
// The poller is started twice at boot (startup, then again with the saved
// refresh rate). Without these guards both starts fired their own system-info
// request and telemetry poll at the same moment.
let pollInFlight = false;
let sysInfoRequested = false;
export let monitorPollingRate = 2000;
let lastTelemetryData: any = null;
let lastSysInfoData: any = null;

export const monitorHistory: any[] = [];

export function getLastTelemetryData(): any {
  return lastTelemetryData;
}

export function getLastSysInfoData(): any {
  return lastSysInfoData;
}

export function setLiveMonitorSystemInfo(info: any): void {
  lastSysInfoData = info;
  syncDynamicSidebarTiles(info, lastTelemetryData);
  if (lastTelemetryData) {
    updateHeroReadout(selectedMetric, lastTelemetryData, info);
    renderHeroDetailsGrid(selectedMetric, lastTelemetryData, info);
  }
}

function sanitizeTelemetrySample(item: any) {
  return {
    cpu_usage: Number(item.cpu_usage) || 0,
    cpu_temp: Number(item.cpu_temp) || 0,
    ram_percent: Number(item.ram_percent) || 0,
    ram_used_gb: Number(item.ram_used_gb) || 0,
    ram_total_gb: Number(item.ram_total_gb) || 0,
    gpu_usage: Number(item.gpu_usage) || 0,
    gpu_temp: Number(item.gpu_temp) || 0,
    gpu_vram_used_mb: Math.round(Number(item.gpu_vram_used_mb)) || 0,
    gpu_vram_total_mb: Math.round(Number(item.gpu_vram_total_mb)) || 0,
    gpu_name: String(item.gpu_name || "Grafikkarte"),
    disk_read_bytes_sec: Math.round(Number(item.disk_read_bytes_sec)) || 0,
    disk_write_bytes_sec: Math.round(Number(item.disk_write_bytes_sec)) || 0,
    disk_active_pct: Number(item.disk_active_pct) || 0,
    net_send_bytes_sec: Math.round(Number(item.net_send_bytes_sec)) || 0,
    net_recv_bytes_sec: Math.round(Number(item.net_recv_bytes_sec)) || 0,
    net_adapter_name: String(item.net_adapter_name || "Netzwerk"),
    timestamp_ms: Number(item.timestamp_ms) || Date.now(),
  };
}

function bindSidebarTileClicks(): void {
  document.querySelectorAll(".monitor-sidebar-tile").forEach((tile) => {
    const el = tile as HTMLElement;
    if (el.dataset.bound === "true") return;
    el.dataset.bound = "true";

    el.addEventListener("click", () => {
      const metric = el.dataset.metric as MonitorMetric | undefined;
      if (metric) selectMetric(metric, lastTelemetryData, lastSysInfoData);
    });
  });
}

function bindPollingRateButtons(): void {
  document.querySelectorAll(".polling-rate-btn").forEach((btn) => {
    const el = btn as HTMLElement;
    if (el.dataset.bound === "true") return;
    el.dataset.bound = "true";

    el.addEventListener("click", () => {
      document.querySelectorAll(".polling-rate-btn").forEach((b) => b.classList.remove("active"));
      el.classList.add("active");
      const rate = parseInt(el.dataset.rate || "2000", 10);
      monitorPollingRate = rate;
      startVitalStatsPolling(rate);
      showStatusMsg(`Abtastrate auf ${rate / 1000}s gesetzt.`);
    });
  });
}

function bindPauseButton(): void {
  const pauseBtn = document.getElementById("monitor-btn-pause") as HTMLElement | null;
  if (!pauseBtn || pauseBtn.dataset.bound === "true") return;
  pauseBtn.dataset.bound = "true";
  pauseBtn.addEventListener("click", () => {
    isMonitorPaused = !isMonitorPaused;
    if (isMonitorPaused) {
      stopStressTest("Pausiert");
      pauseBtn.innerHTML = `<i data-lucide="play" style="width: 14px; height: 14px;"></i> <span>Fortsetzen</span>`;
      showStatusMsg("Live-Monitor pausiert.");
    } else {
      pauseBtn.innerHTML = `<i data-lucide="pause" style="width: 14px; height: 14px;"></i> <span>Pause</span>`;
      showStatusMsg("Live-Monitor fortgesetzt.");
    }
    createIcons({ icons });
  });
}

function bindSnapshotButton(): void {
  const snapshotBtn = document.getElementById("monitor-btn-snapshot") as HTMLElement | null;
  if (!snapshotBtn || snapshotBtn.dataset.bound === "true") return;
  snapshotBtn.dataset.bound = "true";
  snapshotBtn.addEventListener("click", async () => {
    if (monitorHistory.length === 0) {
      showStatusMsg("Noch keine Messwerte vorhanden.");
      return;
    }
    const latest = monitorHistory[monitorHistory.length - 1];
    const cleanData = sanitizeTelemetrySample(latest);
    try {
      const path = await invoke<string>("export_monitor_snapshot", { data: cleanData });
      const fileName = path.replace(/^.*[\\/]/, "");
      showStatusMsg(`✓ Snapshot gespeichert (${fileName})`);
    } catch (err) {
      console.error("Fehler beim Speichern des Snapshots:", err);
      showStatusMsg(`Fehler: ${err}`);
    }
  });
}

function bindCsvExportButton(): void {
  const csvBtn = document.getElementById("monitor-btn-csv") as HTMLElement | null;
  if (!csvBtn || csvBtn.dataset.bound === "true") return;
  csvBtn.dataset.bound = "true";
  csvBtn.addEventListener("click", async () => {
    if (monitorHistory.length === 0) {
      showStatusMsg("Noch keine Messdaten vorhanden.");
      return;
    }
    const cleanList = monitorHistory.map(sanitizeTelemetrySample);
    try {
      const path = await invoke<string>("export_monitor_csv", {
        data_points: cleanList,
        dataPoints: cleanList,
      });
      const fileName = path.replace(/^.*[\\/]/, "");
      showStatusMsg(`✓ CSV exportiert (${fileName})`);
    } catch (err) {
      console.error("Fehler beim CSV-Export:", err);
      showStatusMsg(`Fehler: ${err}`);
    }
  });
}

function bindOpenFolderButton(): void {
  const folderBtn = document.getElementById("monitor-btn-open-folder") as HTMLElement | null;
  if (!folderBtn || folderBtn.dataset.bound === "true") return;
  folderBtn.dataset.bound = "true";
  folderBtn.addEventListener("click", async () => {
    try {
      await invoke("open_snapshots_folder");
      showStatusMsg("Snapshot-Ordner geöffnet.");
    } catch (err) {
      console.error("Fehler beim Öffnen des Snapshot-Ordners:", err);
      showStatusMsg(`Fehler: ${err}`);
    }
  });
}

export function initLiveMonitorControls(): void {
  bindSidebarTileClicks();
  bindPollingRateButtons();
  bindPauseButton();
  bindSnapshotButton();
  bindCsvExportButton();
  bindOpenFolderButton();
  initStressController();
}

export function updateDisksLiveTelemetry(_disks: any[]): void {
  // Disks metric polling removed from live view
}

export function updateNetworkLiveTelemetry(_adapters: any[], _data: any): void {
  // Network metric polling removed from live view
}

export function updateStaticSidebarReadouts(
  cpuVal: number,
  ramVal: number,
  gpuVal: number,
  vramVal: number,
  data: any
): void {
  const sbCpuVal = document.getElementById("sidebar-cpu-val");
  if (sbCpuVal) sbCpuVal.textContent = `${cpuVal.toFixed(1)}%`;
  const sbCpuSub = document.getElementById("sidebar-cpu-sub");
  if (sbCpuSub) {
    sbCpuSub.textContent = formatCpuTemp(data.cpu_temp);
    if (!data.cpu_temp || data.cpu_temp <= 0) {
      sbCpuSub.title =
        "N/A: Ohne Ring-0-Treiber nicht auslesbar (No-Trace-Prinzip). Siehe Tab 'Links'.";
    } else {
      sbCpuSub.title = `CPU-Temperatur: ${data.cpu_temp.toFixed(0)} °C`;
    }
  }
  if (sparkCpu) sparkCpu.addSample(cpuVal);

  const sbRamVal = document.getElementById("sidebar-ram-val");
  if (sbRamVal) sbRamVal.textContent = `${ramVal.toFixed(0)}%`;
  const sbRamSub = document.getElementById("sidebar-ram-sub");
  if (sbRamSub)
    sbRamSub.textContent = `${(data.ram_used_gb || 0).toFixed(1)} / ${(data.ram_total_gb || 0).toFixed(1)} GB`;
  if (sparkRam) sparkRam.addSample(ramVal);

  const sbGpuVal = document.getElementById("sidebar-gpu-val");
  if (sbGpuVal) sbGpuVal.textContent = `${gpuVal.toFixed(0)}%`;
  const sbGpuSub = document.getElementById("sidebar-gpu-sub");
  if (sbGpuSub) sbGpuSub.textContent = formatGpuTemp(data.gpu_temp);
  if (sparkGpu) sparkGpu.addSample(gpuVal);

  const sbVramVal = document.getElementById("sidebar-vram-val");
  if (sbVramVal) sbVramVal.textContent = `${vramVal.toFixed(0)}%`;
  const sbVramSub = document.getElementById("sidebar-vram-sub");
  if (sbVramSub) {
    const usedGb = (data.gpu_vram_used_mb || 0) / 1024;
    const totalGb = (data.gpu_vram_total_mb || 0) / 1024;
    sbVramSub.textContent = `${usedGb.toFixed(1)} / ${totalGb.toFixed(1)} GB`;
  }
  if (sparkVram) sparkVram.addSample(vramVal);
}

export function updateHeroStageReadouts(
  metric: MonitorMetric,
  cpuVal: number,
  ramVal: number,
  gpuVal: number,
  vramVal: number,
  data: any,
  sysInfo: any
): void {
  if (heroGraph) {
    let currentSample = 0;
    if (metric === "cpu") {
      currentSample = cpuVal;
    } else if (metric === "ram") {
      currentSample = ramVal;
    } else if (metric === "gpu") {
      currentSample = gpuVal;
    } else if (metric === "vram") {
      currentSample = vramVal;
    }
    heroGraph.addSample(currentSample);
  }
  updateHeroReadout(metric, data, sysInfo);
  renderHeroDetailsGrid(metric, data, sysInfo);
}

/**
 * Live reading for the system-info GPU row `index`: matched by name, so an Intel iGPU
 * next to an AMD/NVIDIA card gets its own values instead of the primary GPU's.
 */
export function liveGpuForSysRow(sysInfo: any, index: number, data: any): any | undefined {
  const live: any[] = Array.isArray(data?.gpus) ? data.gpus : [];
  const sysGpus: any[] = sysInfo?.gpus || [];
  const name = `${sysGpus[index]?.name || ""}`.trim().toLowerCase();
  const byName = live.find((g) => `${g?.name || ""}`.trim().toLowerCase() === name);
  if (byName) return byName;
  if (live.length === 1 && sysGpus.length === 1) return live[0];
  // Older backends and the vital-stats fallback only send the primary GPU.
  if (live.length === 0 && index === 0) {
    return { usage: data?.gpu_usage || 0, temp: data?.gpu_temp || 0 };
  }
  return undefined;
}

export function updateOverviewAndDashboardGauges(
  cpuVal: number,
  ramVal: number,
  gpuVal: number,
  data: any,
  sysInfo: any
): void {
  const sysCpuVal = document.getElementById("cpu-usage-val");
  if (sysCpuVal) sysCpuVal.textContent = `${cpuVal.toFixed(1)}%`;
  const sysRamVal = document.getElementById("ram-usage-val");
  if (sysRamVal) sysRamVal.textContent = `${ramVal.toFixed(0)}%`;

  if (sysInfo && sysInfo.gpus) {
    sysInfo.gpus.forEach((_gpu: any, i: number) => {
      const live = liveGpuForSysRow(sysInfo, i, data);
      const usageVal = document.getElementById(`gpu-usage-val-${i}`);
      if (usageVal) usageVal.textContent = live ? `${(live.usage || 0).toFixed(0)}%` : "N/A";
      const tempVal = document.getElementById(`gpu-temp-val-${i}`);
      if (tempVal) tempVal.textContent = live ? formatGpuTemp(live.temp) : "N/A";
    });
  }

  // The dashboard cards render the "%" in their own .stat-card-unit span.
  const dbCpuVal = document.getElementById("db-cpu-usage-val");
  if (dbCpuVal) dbCpuVal.textContent = cpuVal.toFixed(0);
  const dbCpuFill = document.getElementById("db-cpu-progress-fill") as HTMLElement;
  if (dbCpuFill) dbCpuFill.style.width = `${cpuVal.toFixed(0)}%`;

  const dbRamVal = document.getElementById("db-ram-usage-val");
  if (dbRamVal) dbRamVal.textContent = ramVal.toFixed(0);
  const dbRamFill = document.getElementById("db-ram-progress-fill") as HTMLElement;
  if (dbRamFill) dbRamFill.style.width = `${ramVal.toFixed(0)}%`;

  const dbGpuVal = document.getElementById("db-gpu-usage-val");
  if (dbGpuVal) {
    dbGpuVal.textContent =
      data.gpu_temp > 0
        ? `${gpuVal.toFixed(0)}% (${formatGpuTemp(data.gpu_temp)})`
        : `${gpuVal.toFixed(0)}%`;
    const dbGpuFill = document.getElementById("db-gpu-progress-fill") as HTMLElement;
    if (dbGpuFill) dbGpuFill.style.width = `${gpuVal.toFixed(0)}%`;
  }
}

/** Without `refreshRate` the last one stays: the one from the settings or the live monitor. */
export function startVitalStatsPolling(
  refreshRate = monitorPollingRate,
  systemInfoGetter?: () => any
): void {
  if (vitalStatsInterval) clearInterval(vitalStatsInterval);
  monitorPollingRate = refreshRate;
  pollingStartTime = performance.now();

  initLiveMonitorControls();

  if (!lastSysInfoData && !sysInfoRequested) {
    sysInfoRequested = true;
    invoke("get_system_info")
      .then((info: any) => {
        if (info) {
          lastSysInfoData = info;
          syncDynamicSidebarTiles(lastSysInfoData, lastTelemetryData);
          if (lastTelemetryData) {
            renderHeroDetailsGrid(selectedMetric, lastTelemetryData, lastSysInfoData);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        sysInfoRequested = false;
      });
  }

  const pollFn = async () => {
    if (isMonitorPaused || pollInFlight) return;
    pollInFlight = true;

    try {
      let data: any = null;
      try {
        data = await invoke("get_live_monitor_data");
      } catch {
        const stats: any = await invoke("get_vital_stats");
        data = {
          cpu_usage: stats.cpu_usage || 0,
          cpu_temp: 45.0,
          ram_percent: stats.ram_percent || 0,
          ram_used_gb: (stats.ram_percent || 0) * 0.16,
          ram_total_gb: 16,
          gpu_usage: parseInt(`${stats.gpu_usage}`.replace("%", ""), 10) || 0,
          gpu_temp: parseInt(`${stats.gpu_temp}`.replace("°C", ""), 10) || 0,
          gpu_name: "Grafikkarte",
          gpu_vram_used_mb: 0,
          gpu_vram_total_mb: 0,
          disk_read_bytes_sec: 0,
          disk_write_bytes_sec: 0,
          disk_active_pct: 0,
          net_send_bytes_sec: 0,
          net_recv_bytes_sec: 0,
          net_adapter_name: "Aktiv",
          timestamp_ms: Date.now(),
        };
      }

      if (!data) return;

      lastTelemetryData = data;
      const sysInfo = systemInfoGetter ? systemInfoGetter() : null;
      if (sysInfo) {
        lastSysInfoData = sysInfo;
      }
      syncDynamicSidebarTiles(lastSysInfoData, data);

      monitorHistory.push(data);
      if (monitorHistory.length > 1000) {
        monitorHistory.shift();
      }

      const cpuVal = data.cpu_usage || 0;
      const ramVal = data.ram_percent || 0;
      const gpuVal = data.gpu_usage || 0;
      const vramVal =
        data.gpu_vram_total_mb > 0
          ? Math.round(((100 * data.gpu_vram_used_mb) / data.gpu_vram_total_mb) * 10) / 10
          : 0;

      pushSample(metricSamples.cpu, cpuVal);
      pushSample(metricSamples.ram, ramVal);
      pushSample(metricSamples.gpu, gpuVal);
      pushSample(metricSamples.vram, vramVal);

      updateDisksLiveTelemetry(data.disks);
      updateNetworkLiveTelemetry(lastSysInfoData?.adapters, data);

      if (!hasLoggedFirstVitalStats) {
        hasLoggedFirstVitalStats = true;
        const duration = performance.now() - pollingStartTime;
        invoke("log_perf", {
          tag: "Dashboard Item: Vital Stats (CPU/RAM/GPU)",
          durationMs: duration,
          extra: `CPU: ${data.cpu_usage}%, RAM: ${data.ram_percent}%`,
        }).catch(() => {});
      }

      ensureMonitorGraphs();
      updateStaticSidebarReadouts(cpuVal, ramVal, gpuVal, vramVal, data);
      updateHeroStageReadouts(
        selectedMetric,
        cpuVal,
        ramVal,
        gpuVal,
        vramVal,
        data,
        lastSysInfoData
      );
      updateOverviewAndDashboardGauges(cpuVal, ramVal, gpuVal, data, lastSysInfoData);
      handleLiveTelemetrySample(data);
    } catch (err) {
      console.error("Live telemetry polling error:", err);
    } finally {
      pollInFlight = false;
    }
  };

  pollFn();
  vitalStatsInterval = setInterval(pollFn, refreshRate);
}

export function stopVitalStatsPolling(): void {
  if (vitalStatsInterval) {
    clearInterval(vitalStatsInterval);
    vitalStatsInterval = null;
  }
  stopStressTest("Monitor gestoppt");
}
