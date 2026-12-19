/**
 * @file types.ts - Speedtest & iPerf Data Structures
 */

export interface IperfParams {
  mode: string;
  version: string;
  host: string;
  port: string;
  protocol: string;
  duration: string;
  parallel: string;
  buffer: string;
  bandwidth: string;
  reverse: boolean;
  bidir: boolean;
  jsonOut: boolean;
  omit: string;
}

export interface GaugeProgressPayload {
  speed_mbps: number;
  progress: number;
  phase: string;
}

export interface QualityStatsPayload {
  ping: number;
  jitter: number;
  loss: number;
  loaded_ping?: number;
  upload?: number;
}
