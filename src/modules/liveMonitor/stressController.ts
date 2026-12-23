/**
 * @file stressController.ts - Central CPU & GPU Stress Test Orchestration Controller
 *
 * Coordinates multi-threaded Rust CPU stress workers with WebGL2 GPU raymarching,
 * tracks thermal health, triggers thermal emergency cutoffs, detects hardware throttling,
 * and maintains UI synchronization.
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { showStatusMsg } from "../../appStartup";
import {
  startGpuStress,
  stopGpuStress,
  isGpuStressRunning,
  getActiveGpuRenderer,
  getGpuResolutionLabel,
  type GpuStressIntensity,
  type GpuStressResolution,
} from "./gpuStress";

export type StressTargetMode = "both" | "cpu" | "gpu";

interface StressState {
  isRunning: boolean;
  mode: StressTargetMode;
  durationSecs: number; // 0 = manual (up to 900s)
  cpuOption: "all" | "half";
  gpuIntensity: GpuStressIntensity;
  gpuResolution: GpuStressResolution;
  elapsedSeconds: number;
  timerInterval: ReturnType<typeof setInterval> | null;
  statusPollInterval: ReturnType<typeof setInterval> | null;
  consecutiveCpuOverheat: number;
  consecutiveGpuOverheat: number;
  isThrottling: boolean;
}

const state: StressState = {
  isRunning: false,
  mode: "both",
  durationSecs: 60,
  cpuOption: "all",
  gpuIntensity: "max",
  gpuResolution: "1080p",
  elapsedSeconds: 0,
  timerInterval: null,
  statusPollInterval: null,
  consecutiveCpuOverheat: 0,
  consecutiveGpuOverheat: 0,
  isThrottling: false,
};

let isInitialized = false;

export function getStressState(): Readonly<StressState> {
  return state;
}

export function formatSeconds(totalSecs: number): string {
  const m = Math.floor(totalSecs / 60);
  const s = totalSecs % 60;
  const mm = m < 10 ? `0${m}` : `${m}`;
  const ss = s < 10 ? `0${s}` : `${s}`;
  return `${mm}:${ss}`;
}

function updateTimerDisplay(): void {
  const timerEl = document.getElementById("stress-timer-display");
  if (!timerEl) return;

  const elapsedStr = formatSeconds(state.elapsedSeconds);
  if (state.durationSecs > 0) {
    const targetStr = formatSeconds(state.durationSecs);
    timerEl.textContent = `${elapsedStr} / ${targetStr}`;
  } else {
    timerEl.textContent = `${elapsedStr} (Manuell)`;
  }
}

function updateStatusPill(
  statusText: string,
  variant: "inactive" | "active" | "danger" | "warn"
): void {
  const pill = document.getElementById("stress-status-pill");
  if (!pill) return;

  pill.className = "status-pill";
  if (variant === "active") {
    pill.classList.add("status-pill-stress-active");
  } else if (variant === "danger") {
    pill.classList.add("status-pill-danger");
  } else if (variant === "warn") {
    pill.classList.add("status-pill-warn");
  } else {
    pill.classList.add("status-pill-inactive");
  }
  pill.textContent = statusText;
}

function updateToggleButton(running: boolean): void {
  const btn = document.getElementById("stress-btn-toggle");
  if (!btn) return;

  if (running) {
    btn.className = "btn btn-danger";
    btn.innerHTML = `<i data-lucide="square" class="icon-small"></i> <span>Stresstest stoppen</span>`;
  } else {
    btn.className = "btn btn-accent";
    btn.innerHTML = `<i data-lucide="play" class="icon-small"></i> <span>Stresstest starten</span>`;
  }
  createIcons({ icons });
}

function setControlsDisabled(disabled: boolean): void {
  const panel = document.getElementById("monitor-stress-panel");
  if (!panel) return;

  const segmentBtns = panel.querySelectorAll(".segment-btn");
  segmentBtns.forEach((btn) => {
    // Keep GPU resolution selectable on-the-fly during stress test if GPU is active
    if (btn.closest("#stress-gpu-resolution-select") && state.mode !== "cpu") {
      return;
    }
    (btn as HTMLButtonElement).disabled = disabled;
    if (disabled) {
      btn.classList.add("segment-btn-disabled");
    } else {
      btn.classList.remove("segment-btn-disabled");
    }
  });
}

export async function startStressTest(): Promise<boolean> {
  if (state.isRunning) return false;

  state.isRunning = true;
  state.elapsedSeconds = 0;
  state.consecutiveCpuOverheat = 0;
  state.consecutiveGpuOverheat = 0;
  state.isThrottling = false;

  updateStatusPill("● Läuft...", "active");
  updateToggleButton(true);
  setControlsDisabled(true);
  updateTimerDisplay();

  const throttlingBadge = document.getElementById("stress-throttling-badge");
  if (throttlingBadge) throttlingBadge.classList.add("hidden");

  // 1. CPU Stress (if target includes CPU)
  if (state.mode === "both" || state.mode === "cpu") {
    try {
      const halfOfThreads = Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2));
      const threadCount = state.cpuOption === "half" ? halfOfThreads : 0; // 0 tells backend to use all cores
      const durationSecs = state.durationSecs > 0 ? state.durationSecs : undefined;
      await invoke("start_cpu_stress", { threads: threadCount, durationSecs });
    } catch (err) {
      showStatusMsg(`Fehler beim Starten des CPU-Stresstests: ${err}`);
      stopStressTest("Fehler");
      return false;
    }
  }

  // 2. GPU Stress (if target includes GPU)
  if (state.mode === "both" || state.mode === "gpu") {
    const canvas = document.getElementById("stress-webgl-canvas") as HTMLCanvasElement | null;
    if (canvas) {
      const gpuSuccess = startGpuStress(canvas, state.gpuResolution, state.gpuIntensity);
      if (!gpuSuccess) {
        showStatusMsg("WebGL2 nicht verfügbar – GPU-Stresstest übersprungen.");
      } else {
        const gpuNameBadge = document.getElementById("stress-gpu-name-badge");
        if (gpuNameBadge) {
          gpuNameBadge.textContent = getActiveGpuRenderer();
        }
        const overlayText = document.getElementById("stress-canvas-overlay-text");
        if (overlayText) {
          overlayText.textContent = `WebGL2 Raymarching Engine (${getGpuResolutionLabel(state.gpuResolution)})`;
        }
      }
    }
  }

  // 3. Start Timer & Watchdog interval
  if (state.timerInterval) clearInterval(state.timerInterval);
  state.timerInterval = setInterval(() => {
    state.elapsedSeconds++;
    updateTimerDisplay();

    // Check duration limit
    if (state.durationSecs > 0 && state.elapsedSeconds >= state.durationSecs) {
      stopStressTest("Abgeschlossen");
    } else if (state.elapsedSeconds >= 900) {
      // Hard 15m safety limit
      stopStressTest("Sicherheitslimit (15 Min.)");
    }
  }, 1000);

  // 4. Poll CPU Throttling and Status with multi-sample verification
  let consecutiveThrottleDrops = 0;
  if (state.statusPollInterval) clearInterval(state.statusPollInterval);
  state.statusPollInterval = setInterval(async () => {
    if (!state.isRunning) return;

    if (state.mode === "both" || state.mode === "cpu") {
      try {
        const status: any = await invoke("get_cpu_stress_status");
        if (status && status.baseline_iterations_per_sec > 0 && status.iterations_per_sec > 0) {
          const ratio = status.iterations_per_sec / status.baseline_iterations_per_sec;

          // Throttling criteria:
          // 1. A sustained drop of at least 25% (ratio < 0.75) over at least 3 polls (4.5s)
          // 2. If CPU temperature is known (> 0), CPU must be >= 82°C (thermal throttling at 66°C is physically impossible)
          const cpuTempEl = document.getElementById("stress-live-cpu-temp");
          const currentTempText = cpuTempEl?.textContent || "";
          const parsedTemp = parseFloat(currentTempText);
          const hasColdCpu = !isNaN(parsedTemp) && parsedTemp > 0 && parsedTemp < 82.0;

          if (ratio < 0.75 && !hasColdCpu) {
            consecutiveThrottleDrops++;
            if (consecutiveThrottleDrops >= 3) {
              state.isThrottling = true;
              const badge = document.getElementById("stress-throttling-badge");
              if (badge) badge.classList.remove("hidden");
            }
          } else if (ratio >= 0.8 || hasColdCpu) {
            consecutiveThrottleDrops = 0;
            if (state.isThrottling) {
              state.isThrottling = false;
              const badge = document.getElementById("stress-throttling-badge");
              if (badge) badge.classList.add("hidden");
            }
          }
        }
      } catch {
        // Ignore polling error
      }
    }
  }, 1500);

  showStatusMsg("Stresstest gestartet.");
  return true;
}

export async function stopStressTest(reason = "Beendet"): Promise<void> {
  if (!state.isRunning) return;

  state.isRunning = false;

  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  if (state.statusPollInterval) {
    clearInterval(state.statusPollInterval);
    state.statusPollInterval = null;
  }

  updateToggleButton(false);
  setControlsDisabled(false);

  if (reason === "Abgeschlossen") {
    updateStatusPill("Abgeschlossen", "inactive");
    showStatusMsg("Stresstest erfolgreich abgeschlossen.");
  } else if (reason.includes("Not-Aus") || reason.includes("Überhitzung")) {
    updateStatusPill(reason, "danger");
    showStatusMsg(`Stresstest abgebrochen: ${reason}`);
  } else {
    updateStatusPill("Inaktiv", "inactive");
    showStatusMsg(`Stresstest ${reason.toLowerCase()}.`);
  }

  // Stop GPU engine
  stopGpuStress();

  // Stop CPU backend
  try {
    await invoke("stop_cpu_stress");
  } catch {
    // Ignore error
  }
}

/**
 * Handles incoming live telemetry data from pollingEngine to update real-time
 * temperature chips and verify thermal safety cutoffs.
 */
export function handleLiveTelemetrySample(data: any): void {
  if (!data) return;

  const cpuTemp = Number(data.cpu_temp) || 0;
  const cpuUsage = Number(data.cpu_usage) || 0;
  const gpuTemp = Number(data.gpu_temp) || 0;
  const gpuUsage = Number(data.gpu_usage) || 0;

  // Update Live Badges
  const cpuValEl = document.getElementById("stress-live-cpu-val");
  if (cpuValEl) cpuValEl.textContent = `${cpuUsage.toFixed(0)}%`;

  const cpuTempEl = document.getElementById("stress-live-cpu-temp");
  if (cpuTempEl) {
    cpuTempEl.textContent = cpuTemp > 0 ? `${cpuTemp.toFixed(0)}°C` : "N/A";
    if (cpuTemp > 0) {
      cpuTempEl.title = `CPU-Temperatur: ${cpuTemp.toFixed(0)}°C`;
    } else {
      cpuTempEl.title =
        "N/A: Windows stellt ohne Ring-0-Treiber keine CPU-Sensoren bereit (No-Trace-Prinzip). Detaillierte Hardware-Sensoren siehe Tab 'Links' (HWiNFO / Core Temp).";
    }
    if (cpuTemp >= 90) {
      cpuTempEl.classList.add("stress-temp-critical");
    } else {
      cpuTempEl.classList.remove("stress-temp-critical");
    }
  }

  const gpuValEl = document.getElementById("stress-live-gpu-val");
  if (gpuValEl) gpuValEl.textContent = `${gpuUsage.toFixed(0)}%`;

  const gpuTempEl = document.getElementById("stress-live-gpu-temp");
  if (gpuTempEl) {
    gpuTempEl.textContent = gpuTemp > 0 ? `${gpuTemp.toFixed(0)}°C` : "N/A";
    if (gpuTemp > 0) {
      gpuTempEl.title = `GPU-Temperatur: ${gpuTemp.toFixed(0)}°C`;
    } else {
      gpuTempEl.title = "N/A: Keine diskrete GPU aktiv oder Sensor nicht verfügbar.";
    }
    if (gpuTemp >= 88) {
      gpuTempEl.classList.add("stress-temp-critical");
    } else {
      gpuTempEl.classList.remove("stress-temp-critical");
    }
  }

  // Safety Thermal Cutoff during active stress test:
  // CPU > 100°C or GPU > 92°C for 3 consecutive samples = Emergency Stop
  if (state.isRunning) {
    if (cpuTemp >= 100) {
      state.consecutiveCpuOverheat++;
      if (state.consecutiveCpuOverheat >= 3) {
        stopStressTest("Thermischer Not-Aus (CPU > 100°C)");
        return;
      }
    } else {
      state.consecutiveCpuOverheat = 0;
    }

    if (gpuTemp >= 92) {
      state.consecutiveGpuOverheat++;
      if (state.consecutiveGpuOverheat >= 3) {
        stopStressTest("Thermischer Not-Aus (GPU > 92°C)");
        return;
      }
    } else {
      state.consecutiveGpuOverheat = 0;
    }
  }
}

export function initStressController(force = false): void {
  if (isInitialized && !force) return;
  isInitialized = true;

  // 1. Toolbar Open/Toggle Button
  const toolbarBtn = document.getElementById("monitor-btn-stress");
  const panel = document.getElementById("monitor-stress-panel");

  if (toolbarBtn && panel) {
    toolbarBtn.addEventListener("click", () => {
      panel.classList.toggle("collapsed");
      const isExpanded = !panel.classList.contains("collapsed");
      if (isExpanded) {
        toolbarBtn.classList.add("btn-accent");
        toolbarBtn.classList.remove("btn-secondary");
      } else {
        toolbarBtn.classList.remove("btn-accent");
        toolbarBtn.classList.add("btn-secondary");
      }
    });
  }

  // 2. Panel Close Button
  const closeBtn = document.getElementById("stress-btn-close");
  if (closeBtn && panel) {
    closeBtn.addEventListener("click", () => {
      panel.classList.add("collapsed");
      if (toolbarBtn) {
        toolbarBtn.classList.remove("btn-accent");
        toolbarBtn.classList.add("btn-secondary");
      }
    });
  }

  // 3. Segmented Controls: Target Mode
  const targetModeGroup = document.getElementById("stress-target-mode");
  if (targetModeGroup) {
    targetModeGroup.querySelectorAll(".segment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.isRunning) return;
        targetModeGroup
          .querySelectorAll(".segment-btn")
          .forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mode = ((btn as HTMLElement).dataset.target as StressTargetMode) || "both";

        // Show/hide sub-options based on selected mode
        const cpuGroup = document.getElementById("stress-cpu-config");
        const gpuGroup = document.getElementById("stress-gpu-config");
        if (cpuGroup) {
          if (state.mode === "gpu") {
            cpuGroup.classList.add("hidden");
          } else {
            cpuGroup.classList.remove("hidden");
          }
        }
        if (gpuGroup) {
          if (state.mode === "cpu") {
            gpuGroup.classList.add("hidden");
          } else {
            gpuGroup.classList.remove("hidden");
          }
        }
      });
    });
  }

  // 4. Segmented Controls: Duration
  const durationGroup = document.getElementById("stress-duration-select");
  if (durationGroup) {
    durationGroup.querySelectorAll(".segment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.isRunning) return;
        durationGroup.querySelectorAll(".segment-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.durationSecs = parseInt((btn as HTMLElement).dataset.duration || "60", 10);
        updateTimerDisplay();
      });
    });
  }

  // 5. Segmented Controls: CPU Threads
  const cpuThreadsGroup = document.getElementById("stress-cpu-threads-select");
  if (cpuThreadsGroup) {
    cpuThreadsGroup.querySelectorAll(".segment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.isRunning) return;
        cpuThreadsGroup
          .querySelectorAll(".segment-btn")
          .forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.cpuOption = ((btn as HTMLElement).dataset.threads as "all" | "half") || "all";
      });
    });
  }

  // 6. Segmented Controls: GPU Resolution
  const gpuResolutionGroup = document.getElementById("stress-gpu-resolution-select");
  if (gpuResolutionGroup) {
    gpuResolutionGroup.querySelectorAll(".segment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        gpuResolutionGroup
          .querySelectorAll(".segment-btn")
          .forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.gpuResolution =
          ((btn as HTMLElement).dataset.resolution as GpuStressResolution) || "1080p";
        const overlayText = document.getElementById("stress-canvas-overlay-text");
        if (overlayText) {
          overlayText.textContent = `WebGL2 Raymarching Engine (${getGpuResolutionLabel(state.gpuResolution)})`;
        }

        // Live resolution hot-swap while test is active
        if (state.isRunning && (state.mode === "both" || state.mode === "gpu")) {
          const canvas = document.getElementById("stress-webgl-canvas") as HTMLCanvasElement | null;
          if (canvas) {
            startGpuStress(canvas, state.gpuResolution, state.gpuIntensity);
            const gpuNameBadge = document.getElementById("stress-gpu-name-badge");
            if (gpuNameBadge) {
              gpuNameBadge.textContent = getActiveGpuRenderer();
            }
          }
        }
      });
    });
  }

  // Backwards-compatibility with intensity select if present
  const gpuIntensityGroup = document.getElementById("stress-gpu-intensity-select");
  if (gpuIntensityGroup) {
    gpuIntensityGroup.querySelectorAll(".segment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.isRunning) return;
        gpuIntensityGroup
          .querySelectorAll(".segment-btn")
          .forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.gpuIntensity =
          ((btn as HTMLElement).dataset.intensity as GpuStressIntensity) || "max";
      });
    });
  }

  // 7. Toggle Start / Stop Button
  const toggleBtn = document.getElementById("stress-btn-toggle");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      if (state.isRunning) {
        stopStressTest("Manuell gestoppt");
      } else {
        startStressTest();
      }
    });
  }

  // 8. 3D Visualizer Toggle
  const visualBtn = document.getElementById("stress-btn-toggle-visual");
  const visualContainer = document.getElementById("stress-visualizer-container");
  if (visualBtn && visualContainer) {
    visualBtn.addEventListener("click", () => {
      visualContainer.classList.toggle("hidden");
      const isVisible = !visualContainer.classList.contains("hidden");
      if (isVisible) {
        visualBtn.classList.add("btn-accent");
        visualBtn.classList.remove("btn-secondary");
      } else {
        visualBtn.classList.remove("btn-accent");
        visualBtn.classList.add("btn-secondary");
      }
    });
  }

  // 9. Lifecycle Safety Hooks
  window.addEventListener("beforeunload", () => {
    if (state.isRunning || isGpuStressRunning()) {
      invoke("stop_cpu_stress").catch(() => {});
      stopGpuStress();
    }
  });

  updateTimerDisplay();
}
