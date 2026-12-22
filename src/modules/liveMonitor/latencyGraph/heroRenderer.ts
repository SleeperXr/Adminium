/**
 * @file heroRenderer.ts - 2D Canvas Hero Graph with Axis, Grid, Glowing Lines and Tooltips
 */

import { LatencyGraphOptions } from "./types";

export interface HeroGraphState {
  samples: (number | null)[];
  options: LatencyGraphOptions;
  scrollOffset: number;
  dx: number;
  mouseX: number | null;
  mouseY: number | null;
  threshold?: number | null;
}

export function drawHeroGraph(
  ctx: CanvasRenderingContext2D,
  state: HeroGraphState,
  width: number,
  height: number,
  dpr: number
): void {
  const leftMargin = 55 * dpr;
  const rightMargin = 20 * dpr;
  const topMargin = 20 * dpr;
  const bottomMargin = 30 * dpr;

  const plotW = width - leftMargin - rightMargin;
  const plotH = height - topMargin - bottomMargin;

  let maxVal = state.options.maxVal || 100;
  if (!state.options.fixedMax) {
    let maxSeen = 0;
    for (const s of state.samples) {
      if (s !== null && s > maxSeen) maxSeen = s;
    }
    maxVal = Math.max(state.options.minVal || 0, maxSeen * 1.2 || 10);
  }
  const minVal = state.options.minVal || 0;
  const range = maxVal - minVal || 1;
  const unit = state.options.unit || "";
  const accentColor = state.options.color || "#38bdf8";

  // 1. Draw Grid Lines (Y-Axis)
  const yDivisions = 4;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
  ctx.lineWidth = 1 * dpr;
  ctx.fillStyle = "#64748b";
  ctx.font = `${Math.floor(10 * dpr)}px system-ui, sans-serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= yDivisions; i++) {
    const y = topMargin + (plotH / yDivisions) * i;
    const v = maxVal - (range / yDivisions) * i;

    ctx.beginPath();
    ctx.moveTo(leftMargin, y);
    ctx.lineTo(width - rightMargin, y);
    ctx.stroke();

    const label = `${v >= 100 ? v.toFixed(0) : v.toFixed(1)}${unit ? " " + unit : ""}`;
    ctx.fillText(label, leftMargin - 8 * dpr, y);
  }

  // 2. Plot Points
  const dx = state.dx * dpr;
  const points: [number, number][] = [];
  const validIndices: number[] = [];

  state.samples.forEach((val, idx) => {
    const x = leftMargin + idx * dx - state.scrollOffset;
    if (val !== null) {
      const y = topMargin + plotH - ((val - minVal) / range) * plotH;
      points.push([x, y]);
      validIndices.push(idx);
    }
  });

  // 3. Draw Gradient Fill Area
  if (points.length > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(leftMargin, topMargin, plotW, plotH);
    ctx.clip();

    const grad = ctx.createLinearGradient(0, topMargin, 0, topMargin + plotH);
    grad.addColorStop(0, `${accentColor}35`);
    grad.addColorStop(1, `${accentColor}02`);

    ctx.beginPath();
    ctx.moveTo(points[0][0], topMargin + plotH);
    ctx.lineTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i][0], points[i][1]);
    }
    ctx.lineTo(points[points.length - 1][0], topMargin + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  // 4. Draw Main Plot Line
  if (points.length > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(leftMargin, topMargin, plotW, plotH);
    ctx.clip();

    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i][0], points[i][1]);
    }
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 2 * dpr;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Threshold Line
  const threshold = state.threshold ?? null;
  if (threshold !== null && threshold >= minVal && threshold <= maxVal) {
    const y = topMargin + plotH - ((threshold - minVal) / range) * plotH;
    ctx.save();
    ctx.strokeStyle = "#ff4d4d";
    ctx.lineWidth = 1 * dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.beginPath();
    ctx.moveTo(leftMargin, y);
    ctx.lineTo(width - rightMargin, y);
    ctx.stroke();
    ctx.restore();
  }

  // 6. Interactive Hover Tooltip
  drawTooltip(
    ctx,
    state,
    points,
    validIndices,
    leftMargin,
    rightMargin,
    topMargin,
    plotH,
    width,
    dpr,
    accentColor,
    unit
  );
}

function drawTooltip(
  ctx: CanvasRenderingContext2D,
  state: HeroGraphState,
  points: [number, number][],
  validIndices: number[],
  leftMargin: number,
  rightMargin: number,
  topMargin: number,
  plotH: number,
  width: number,
  dpr: number,
  accentColor: string,
  unit: string
): void {
  let closestIdx: number | null = null;
  let minDistance = 18 * dpr;

  points.forEach((p, idx) => {
    if (
      state.mouseX !== null &&
      state.mouseY !== null &&
      p[0] >= leftMargin &&
      p[0] <= width - rightMargin
    ) {
      const dist = Math.abs(p[0] - state.mouseX);
      if (dist < minDistance) {
        minDistance = dist;
        closestIdx = validIndices[idx];
      }
    }
  });

  if (closestIdx === null) return;

  const pIdx = validIndices.indexOf(closestIdx);
  if (pIdx === -1) return;

  const activePt = points[pIdx];
  const val = state.samples[closestIdx];

  // Vertical Guide Line
  ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
  ctx.lineWidth = 1 * dpr;
  ctx.setLineDash([3 * dpr, 3 * dpr]);
  ctx.beginPath();
  ctx.moveTo(activePt[0], topMargin);
  ctx.lineTo(activePt[0], topMargin + plotH);
  ctx.stroke();
  ctx.setLineDash([]);

  // Active Dot Glowing Ring
  ctx.beginPath();
  ctx.arc(activePt[0], activePt[1], 6 * dpr, 0, 2 * Math.PI);
  ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
  ctx.fill();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 2 * dpr;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(activePt[0], activePt[1], 3 * dpr, 0, 2 * Math.PI);
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  // Tooltip Text & Box Calculations
  let valFormatted: string;
  if (val === null) {
    valFormatted = "Zeitüberschreitung";
  } else if (typeof val === "number") {
    if (unit === "%" || unit === "°C") {
      valFormatted = `${val.toFixed(1)} ${unit}`;
    } else if (unit === "MB/s" || unit === "KB/s") {
      valFormatted = `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${unit}`;
    } else if (unit === "ms") {
      valFormatted = `${val.toFixed(1)} ${unit}`;
    } else {
      valFormatted = `${Number.isInteger(val) ? val : val.toFixed(1)}${unit ? " " + unit : ""}`;
    }
  } else {
    valFormatted = `${val}${unit ? " " + unit : ""}`;
  }
  const text = valFormatted;
  const timeText = `@ ${closestIdx}s (Sekunde)`;

  ctx.font = `bold ${Math.floor(12 * dpr)}px system-ui, sans-serif`;
  const valTextW = ctx.measureText(text).width;
  ctx.font = `600 ${Math.floor(10 * dpr)}px system-ui, sans-serif`;
  const timeTextW = ctx.measureText(timeText).width;

  const tooltipW = Math.max(valTextW, timeTextW) + 24 * dpr;
  const tooltipH = 44 * dpr;

  let tooltipX = activePt[0] + 12 * dpr;
  let tooltipY = activePt[1] - 22 * dpr;

  if (tooltipX + tooltipW > width - rightMargin) {
    tooltipX = activePt[0] - tooltipW - 12 * dpr;
  }
  if (tooltipY < topMargin) {
    tooltipY = topMargin + 5 * dpr;
  }
  if (tooltipY + tooltipH > topMargin + plotH) {
    tooltipY = topMargin + plotH - tooltipH - 5 * dpr;
  }

  // Draw Solid Dark Tooltip Backdrop Card with Accent Border & Shadow
  ctx.shadowBlur = 12 * dpr;
  ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
  ctx.fillStyle = "#090d16";
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.5 * dpr;

  ctx.beginPath();
  ctx.roundRect(tooltipX, tooltipY, tooltipW, tooltipH, 6 * dpr);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Render Pure White High-Contrast Value Text
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${Math.floor(12 * dpr)}px system-ui, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(text, tooltipX + 12 * dpr, tooltipY + 8 * dpr);

  // Render Slate Gray Sub-Text
  ctx.fillStyle = "#94a3b8";
  ctx.font = `600 ${Math.floor(10 * dpr)}px system-ui, sans-serif`;
  ctx.fillText(timeText, tooltipX + 12 * dpr, tooltipY + 24 * dpr);
}
