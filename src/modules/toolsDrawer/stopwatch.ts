/**
 * @file stopwatch.ts - Precision Stopwatch Widget Helper
 */

import { createIcons, icons } from "lucide";

let stopwatchSeconds = 0;
let stopwatchInterval: any = null;
let isStopwatchRunning = false;

function refreshIcons() {
  createIcons({ icons });
}

export function formatStopwatchTime(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return [
    hrs.toString().padStart(2, "0"),
    mins.toString().padStart(2, "0"),
    secs.toString().padStart(2, "0"),
  ].join(":");
}

export function updateStopwatchDisplay(): void {
  const display = document.getElementById("widget-stopwatch-time");
  if (!display) return;
  display.textContent = formatStopwatchTime(stopwatchSeconds);
}

export function startStopwatch(): void {
  const btn = document.getElementById("widget-stopwatch-start") as HTMLButtonElement | null;
  if (!btn) return;

  if (isStopwatchRunning) {
    isStopwatchRunning = false;
    if (stopwatchInterval) {
      clearInterval(stopwatchInterval);
      stopwatchInterval = null;
    }
    btn.innerHTML = '<i data-lucide="play"></i> <span>Start</span>';
  } else {
    isStopwatchRunning = true;
    btn.innerHTML = '<i data-lucide="pause"></i> <span>Pause</span>';
    stopwatchInterval = setInterval(() => {
      stopwatchSeconds++;
      updateStopwatchDisplay();
    }, 1000);
  }
  refreshIcons();
}

export function resetStopwatch(): void {
  const btn = document.getElementById("widget-stopwatch-start") as HTMLButtonElement | null;
  isStopwatchRunning = false;
  if (stopwatchInterval) {
    clearInterval(stopwatchInterval);
    stopwatchInterval = null;
  }
  stopwatchSeconds = 0;
  updateStopwatchDisplay();
  if (btn) {
    btn.innerHTML = '<i data-lucide="play"></i> <span>Start</span>';
    refreshIcons();
  }
}
