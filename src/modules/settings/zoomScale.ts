/**
 * @file zoomScale.ts - UI Zoom & Scale Calculation Utilities
 */

export function calculateClampedZoom(percentVal: number): number {
  return Math.max(80, Math.min(200, percentVal));
}

export function applyZoomScale(percentVal: number): void {
  const scale = calculateClampedZoom(percentVal);
  const appLayout = document.querySelector(".app-layout") as HTMLElement | null;
  if (appLayout) {
    appLayout.style.zoom = `${scale / 100}`;
  } else if (typeof document !== "undefined" && document.body) {
    document.body.style.zoom = `${scale / 100}`;
  }
}
