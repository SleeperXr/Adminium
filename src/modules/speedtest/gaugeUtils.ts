/**
 * @file gaugeUtils.ts - Speedtest Real-time Gauge & Quality Stats Display Helpers
 */

import type { GaugeProgressPayload, QualityStatsPayload } from "./types";

const PHASE_LABELS: Record<string, { status: string; unit: string }> = {
  download: { status: "Messung Download...", unit: "Download" },
  upload: { status: "Messung Upload...", unit: "Upload" },
};

function setTextById(id: string, text: string, doc: Document): void {
  const el = doc.getElementById(id);
  if (el) el.textContent = text;
}

export function setTemporaryButtonFeedback(
  btn: HTMLElement | null,
  text: string,
  durationMs: number = 2000
): void {
  if (!btn) return;
  const originalHtml = btn.innerHTML;
  const originalColor = btn.style.color;
  btn.innerHTML = `<span>${text}</span>`;
  btn.style.color = "var(--success)";
  setTimeout(() => {
    btn.innerHTML = originalHtml;
    btn.style.color = originalColor;
  }, durationMs);
}

export function updateGaugeProgress(payload: GaugeProgressPayload, doc: Document = document): void {
  setTextById("speed-gauge-val", payload.speed_mbps.toFixed(1), doc);
  const progressFill = doc.getElementById("speed-progress-fill") as HTMLElement | null;
  if (progressFill) progressFill.style.width = `${payload.progress * 100}%`;

  const info = PHASE_LABELS[payload.phase];
  if (info) {
    setTextById("speed-gauge-status", info.status, doc);
    setTextById("speed-gauge-unit", info.unit, doc);
  }
}

export function updateQualityStats(payload: QualityStatsPayload, doc: Document = document): void {
  setTextById("speed-stat-ping", payload.ping.toFixed(1), doc);
  setTextById("speed-stat-jitter", payload.jitter.toFixed(1), doc);
  setTextById(
    "speed-stat-loss",
    payload.loss == null ? "N/A" : payload.loss.toFixed(1).replace(/\.0$/, ""),
    doc
  );

  if (payload.loaded_ping !== undefined) {
    setTextById("speed-stat-loaded-ping", payload.loaded_ping.toFixed(1), doc);
  }
  if (payload.upload !== undefined) {
    setTextById("speed-stat-upload", payload.upload.toFixed(1), doc);
  }
}

export function resetGaugeUIBeforeStart(doc: Document = document): void {
  setTextById("speed-gauge-val", "0.0", doc);
  setTextById("speed-gauge-status", "Initialisiere...", doc);
  const progressFill = doc.getElementById("speed-progress-fill") as HTMLElement | null;
  if (progressFill) progressFill.style.width = "0%";

  const fields = ["ping", "loaded-ping", "jitter", "loss", "upload"];
  fields.forEach((f) => setTextById(`speed-stat-${f}`, "-", doc));
}
