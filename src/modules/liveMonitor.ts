/**
 * @file liveMonitor.ts - Canvas 2D Live Telemetry & Latency Graph Module
 *
 * Facade module coordinating the Canvas 2D LatencyGraph renderer, hardware device matching,
 * live telemetry polling engine, and Windows 11 Task-Manager sidebar visualizers.
 */

export { LatencyGraph, type LatencyGraphOptions } from "./liveMonitor/latencyGraph";

export {
  type MonitorMetric,
  cleanId,
  pushSample,
  formatSpeed,
  findMatchingLiveAdapter,
} from "./liveMonitor/deviceMatching";

export { renderHeroDetailsGrid, updateHeroReadout } from "./liveMonitor/detailsRenderer";

export {
  metricSamples,
  sparkCpu,
  sparkRam,
  sparkGpu,
  sparkVram,
  heroGraph,
  selectedMetric,
  getSelectedMetric,
  syncDynamicSidebarTiles,
  ensureMonitorGraphs,
  selectMetric,
} from "./liveMonitor/sidebarManager";

export {
  monitorHistory,
  monitorPollingRate,
  setLiveMonitorSystemInfo,
  initLiveMonitorControls,
  startVitalStatsPolling,
  stopVitalStatsPolling,
  getLastTelemetryData,
  getLastSysInfoData,
} from "./liveMonitor/pollingEngine";

export {
  startStressTest,
  stopStressTest,
  getStressState,
  initStressController,
  handleLiveTelemetrySample,
  type StressTargetMode,
} from "./liveMonitor/stressController";

export {
  startGpuStress,
  stopGpuStress,
  isGpuStressRunning,
  getActiveGpuRenderer,
  type GpuStressIntensity,
} from "./liveMonitor/gpuStress";
