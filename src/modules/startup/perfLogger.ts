/**
 * @file perfLogger.ts - Diagnostic Performance Logging & Status Bar Messages
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";

export function logPerf(tag: string, startTime: number, extraDetails?: string): void {
  const duration = performance.now() - startTime;
  const durationStr = duration.toFixed(2);
  const detailsStr = extraDetails ? ` (${extraDetails})` : "";
  console.log(
    `%c⏱️ [PERF] ${tag}: ${durationStr}ms${detailsStr}`,
    "color: #38bdf8; font-weight: bold; background: #0f172a; padding: 2px 6px; border-radius: 4px;"
  );
  invoke("log_perf", { tag, durationMs: duration, extra: extraDetails || null }).catch(() => {});
}

export { showStatusMsg } from "../../utils/status";

export function refreshIcons(): void {
  createIcons({ icons });
}
