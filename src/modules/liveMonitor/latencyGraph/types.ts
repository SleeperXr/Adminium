/**
 * @file types.ts - LatencyGraph Options and Shared Types
 */

export interface LatencyGraphOptions {
  unit?: string;
  minVal?: number;
  maxVal?: number;
  fixedMax?: boolean;
  color?: string;
  sparkline?: boolean;
}
