// @vitest-environment jsdom
/**
 * @file stressController.test.ts - Unit Tests for Stress Test Controller
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  formatSeconds,
  getStressState,
  startStressTest,
  stopStressTest,
  handleLiveTelemetrySample,
  initStressController,
} from "./stressController";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../../appStartup", () => ({
  showStatusMsg: vi.fn(),
}));

vi.mock("./gpuStress", () => ({
  startGpuStress: vi.fn().mockReturnValue(true),
  stopGpuStress: vi.fn(),
  isGpuStressRunning: vi.fn().mockReturnValue(false),
  getActiveGpuRenderer: vi.fn().mockReturnValue("NVIDIA GeForce RTX 4070"),
  getGpuResolutionLabel: vi.fn((res) => {
    if (res === "16k") return "16K Extreme (15360×8640 • 132.7 MP)";
    if (res === "8k") return "8K FUHD (7680×4320 • 33.2 MP)";
    if (res === "4k") return "4K UHD (3840×2160 • 8.3 MP)";
    if (res === "1440p") return "2K QHD (2560×1440 • 3.7 MP)";
    return "FHD (1920×1080 • 2.1 MP)";
  }),
}));

describe("stressController module", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    (invoke as any).mockResolvedValue({});

    // Setup mock DOM elements required by stressController
    document.body.innerHTML = `
      <div id="monitor-stage-controls">
        <button id="monitor-btn-stress" class="btn btn-secondary btn-small"></button>
      </div>
      <div id="monitor-stress-panel" class="monitor-stress-panel collapsed">
        <span id="stress-status-pill" class="status-pill status-pill-inactive">Inaktiv</span>
        <span id="stress-throttling-badge" class="stress-throttling-badge hidden">Throttling</span>
        <span id="stress-timer-display" class="stress-timer">00:00 / 01:00</span>
        <button id="stress-btn-close"></button>
        <div id="stress-target-mode">
          <button class="segment-btn active" data-target="both"></button>
          <button class="segment-btn" data-target="cpu"></button>
          <button class="segment-btn" data-target="gpu"></button>
        </div>
        <div id="stress-duration-select">
          <button class="segment-btn active" data-duration="60"></button>
        </div>
        <div id="stress-cpu-config">
          <div id="stress-cpu-threads-select">
            <button class="segment-btn active" data-threads="all"></button>
          </div>
        </div>
        <div id="stress-gpu-config">
          <div id="stress-gpu-resolution-select">
            <button class="segment-btn active" data-resolution="1080p"></button>
            <button class="segment-btn" data-resolution="4k"></button>
            <button class="segment-btn" data-resolution="8k"></button>
            <button class="segment-btn" data-resolution="16k"></button>
          </div>
          <div id="stress-gpu-intensity-select">
            <button class="segment-btn active" data-intensity="max"></button>
          </div>
        </div>
        <button id="stress-btn-toggle" class="btn btn-accent"></button>
        <button id="stress-btn-toggle-visual" class="btn btn-secondary btn-small"></button>
        <span id="stress-live-cpu-val">--%</span>
        <span id="stress-live-cpu-temp">--°C</span>
        <span id="stress-live-gpu-val">--%</span>
        <span id="stress-live-gpu-temp">--°C</span>
        <span id="stress-gpu-name-badge">--</span>
        <div id="stress-visualizer-container" class="stress-visualizer-wrap hidden">
          <canvas id="stress-webgl-canvas"></canvas>
          <span id="stress-canvas-overlay-text"></span>
        </div>
      </div>
    `;

    initStressController(true);
    await stopStressTest();
  });

  afterEach(async () => {
    await stopStressTest();
    vi.restoreAllMocks();
  });

  it("formats seconds into MM:SS correctly", () => {
    expect(formatSeconds(0)).toBe("00:00");
    expect(formatSeconds(45)).toBe("00:45");
    expect(formatSeconds(60)).toBe("01:00");
    expect(formatSeconds(125)).toBe("02:05");
    expect(formatSeconds(3600)).toBe("60:00");
  });

  it("starts and stops the stress test cleanly with IPC and UI synchronization", async () => {
    const started = await startStressTest();
    expect(started).toBe(true);
    expect(getStressState().isRunning).toBe(true);

    expect(invoke).toHaveBeenCalledWith("start_cpu_stress", {
      threads: 0,
      durationSecs: 60,
    });

    const statusPill = document.getElementById("stress-status-pill");
    expect(statusPill?.textContent).toBe("● Läuft...");
    expect(statusPill?.classList.contains("status-pill-stress-active")).toBe(true);

    await stopStressTest("Manuell gestoppt");
    expect(getStressState().isRunning).toBe(false);
    expect(invoke).toHaveBeenCalledWith("stop_cpu_stress");
    expect(statusPill?.textContent).toBe("Inaktiv");
  });

  it("updates live telemetry values and critical temperature flags", async () => {
    await startStressTest();

    handleLiveTelemetrySample({
      cpu_usage: 98.5,
      cpu_temp: 93.0,
      gpu_usage: 95.0,
      gpu_temp: 89.0,
    });

    const cpuVal = document.getElementById("stress-live-cpu-val");
    const cpuTemp = document.getElementById("stress-live-cpu-temp");
    const gpuVal = document.getElementById("stress-live-gpu-val");
    const gpuTemp = document.getElementById("stress-live-gpu-temp");

    expect(cpuVal?.textContent).toBe("99%");
    expect(cpuTemp?.textContent).toBe("93°C");
    expect(cpuTemp?.classList.contains("stress-temp-critical")).toBe(true);

    expect(gpuVal?.textContent).toBe("95%");
    expect(gpuTemp?.textContent).toBe("89°C");
    expect(gpuTemp?.classList.contains("stress-temp-critical")).toBe(true);

    handleLiveTelemetrySample({
      cpu_usage: 50.0,
      cpu_temp: 0,
      gpu_usage: 40.0,
      gpu_temp: 0,
    });
    expect(cpuTemp?.textContent).toBe("N/A");
    expect(gpuTemp?.textContent).toBe("N/A");
  });

  it("triggers thermal emergency cutoff if CPU exceeds 100°C for 3 consecutive samples", async () => {
    await startStressTest();

    // 1st sample > 100°C
    handleLiveTelemetrySample({ cpu_usage: 100, cpu_temp: 101, gpu_usage: 50, gpu_temp: 60 });
    expect(getStressState().isRunning).toBe(true);

    // 2nd sample > 100°C
    handleLiveTelemetrySample({ cpu_usage: 100, cpu_temp: 102, gpu_usage: 50, gpu_temp: 60 });
    expect(getStressState().isRunning).toBe(true);

    // 3rd sample > 100°C -> CUTOFF!
    handleLiveTelemetrySample({ cpu_usage: 100, cpu_temp: 103, gpu_usage: 50, gpu_temp: 60 });
    expect(getStressState().isRunning).toBe(false);

    const statusPill = document.getElementById("stress-status-pill");
    expect(statusPill?.textContent).toContain("Thermischer Not-Aus (CPU > 100°C)");
  });

  it("triggers thermal emergency cutoff if GPU exceeds 92°C for 3 consecutive samples", async () => {
    await startStressTest();

    // 1st and 2nd sample
    handleLiveTelemetrySample({ cpu_usage: 80, cpu_temp: 70, gpu_usage: 99, gpu_temp: 93 });
    handleLiveTelemetrySample({ cpu_usage: 80, cpu_temp: 70, gpu_usage: 99, gpu_temp: 94 });
    expect(getStressState().isRunning).toBe(true);

    // 3rd sample -> CUTOFF!
    handleLiveTelemetrySample({ cpu_usage: 80, cpu_temp: 70, gpu_usage: 99, gpu_temp: 95 });
    expect(getStressState().isRunning).toBe(false);

    const statusPill = document.getElementById("stress-status-pill");
    expect(statusPill?.textContent).toContain("Thermischer Not-Aus (GPU > 92°C)");
  });

  it("toggles the 3D visualizer visibility when visual button is clicked", () => {
    const visualBtn = document.getElementById("stress-btn-toggle-visual");
    const container = document.getElementById("stress-visualizer-container");

    expect(container?.classList.contains("hidden")).toBe(true);

    visualBtn?.click();
    expect(container?.classList.contains("hidden")).toBe(false);

    visualBtn?.click();
    expect(container?.classList.contains("hidden")).toBe(true);
  });

  it("updates state and overlay text when resolution preset is selected (16k)", () => {
    const btn16k = document.querySelector<HTMLButtonElement>(
      '#stress-gpu-resolution-select button[data-resolution="16k"]'
    );
    expect(btn16k).not.toBeNull();
    btn16k?.click();

    expect(getStressState().gpuResolution).toBe("16k");
    const overlayText = document.getElementById("stress-canvas-overlay-text");
    expect(overlayText?.textContent).toContain("16K Extreme");
  });

  it("hot-swaps resolution while the stress test is actively running", async () => {
    const toggleBtn = document.getElementById("stress-btn-toggle");
    toggleBtn?.click();

    expect(getStressState().isRunning).toBe(true);

    const btn8k = document.querySelector<HTMLButtonElement>(
      '#stress-gpu-resolution-select button[data-resolution="8k"]'
    );
    expect(btn8k?.disabled).toBe(false);
    btn8k?.click();

    expect(getStressState().gpuResolution).toBe("8k");
    const overlayText = document.getElementById("stress-canvas-overlay-text");
    expect(overlayText?.textContent).toContain("8K FUHD");
  });
});
