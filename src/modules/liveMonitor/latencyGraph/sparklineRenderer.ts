/**
 * @file sparklineRenderer.ts - 2D Canvas Sparkline Mini Graph Renderer
 */

import { LatencyGraphOptions } from "./types";

function calculateMaxValue(samples: (number | null)[], options: LatencyGraphOptions): number {
  if (options.fixedMax) {
    return options.maxVal || 100;
  }
  let maxSeen = 0;
  for (const s of samples) {
    if (s !== null && s > maxSeen) maxSeen = s;
  }
  return Math.max(options.minVal || 0, maxSeen * 1.15 || 1);
}

function calculateSparklinePoints(
  samples: (number | null)[],
  width: number,
  height: number,
  minVal: number,
  range: number
): [number, number][] {
  const step = width / (samples.length - 1);
  return samples.map((val, idx) => {
    const v = val === null ? 0 : val;
    const x = idx * step;
    const y = height - ((v - minVal) / range) * (height - 4) - 2;
    return [x, y];
  });
}

export function drawSparkline(
  ctx: CanvasRenderingContext2D,
  samples: (number | null)[],
  options: LatencyGraphOptions,
  width: number,
  height: number
): void {
  if (samples.length < 2) return;

  const maxVal = calculateMaxValue(samples, options);
  const minVal = options.minVal || 0;
  const range = maxVal - minVal || 1;
  const color = options.color || "#38bdf8";

  const points = calculateSparklinePoints(samples, width, height, minVal, range);

  // Fill Area Gradient
  ctx.beginPath();
  ctx.moveTo(points[0][0], height);
  ctx.lineTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i][0], points[i][1]);
  }
  ctx.lineTo(points[points.length - 1][0], height);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, `${color}44`);
  grad.addColorStop(1, `${color}00`);
  ctx.fillStyle = grad;
  ctx.fill();

  // Line Path
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i][0], points[i][1]);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5 * (window.devicePixelRatio || 1);
  ctx.stroke();
}
