/**
 * @file scanUtils.ts - IP Address Arithmetic, Port Parsing, Ping Calculations, & Table Formatters
 */

import { escapeHtml } from "../../utils/html";

export function parseIpToNumber(ip: string): number {
  if (!ip) return 0;
  const parts = ip.split(".").map((num) => parseInt(num, 10) || 0);
  if (parts.length !== 4) return 0;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function sortHostsByIp<T extends { ip: string }>(hosts: T[]): T[] {
  return [...hosts].sort((a, b) => parseIpToNumber(a.ip) - parseIpToNumber(b.ip));
}

export function parsePortList(input: string): number[] {
  if (!input || typeof input !== "string") return [21, 22, 80, 443, 3389];
  const ports = input
    .split(",")
    .map((p) => parseInt(p.trim(), 10))
    .filter((p) => !isNaN(p) && p > 0 && p <= 65535);
  return ports.length > 0 ? ports : [21, 22, 80, 443, 3389];
}

export function calculatePingStats(
  latencies: number[],
  sentCount: number
): { avg: number; min: number; max: number; lossPct: number } {
  if (!latencies || latencies.length === 0) {
    return { avg: 0, min: 0, max: 0, lossPct: sentCount > 0 ? 100 : 0 };
  }
  const valid = latencies.filter((l) => typeof l === "number" && !isNaN(l) && l >= 0);
  if (valid.length === 0) {
    return { avg: 0, min: 0, max: 0, lossPct: sentCount > 0 ? 100 : 0 };
  }
  const sum = valid.reduce((acc, curr) => acc + curr, 0);
  const avg = Math.round(sum / valid.length);
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const lossPct = sentCount > 0 ? Math.round(((sentCount - valid.length) / sentCount) * 100) : 0;
  return { avg, min, max, lossPct };
}

export function formatNetworkHostRowHtml(host: {
  ip: string;
  hostname?: string;
  mac?: string;
  vendor?: string;
  latency?: number;
  open_ports?: number[];
  status?: string;
}): string {
  const isOnline = host.status === "Online";
  const badgeClass = isOnline ? "status-badge success" : "status-badge danger";
  const latencyText = typeof host.latency === "number" ? `${host.latency} ms` : "---";
  const portsText =
    Array.isArray(host.open_ports) && host.open_ports.length > 0
      ? host.open_ports.join(", ")
      : "---";

  return `
    <td style="padding: 10px 15px; font-weight: 600; font-family: monospace;">${escapeHtml(host.ip)}</td>
    <td style="padding: 10px 15px;">${escapeHtml(host.hostname || "---")}</td>
    <td style="padding: 10px 15px; font-family: monospace;">${escapeHtml(host.mac || "---")}</td>
    <td style="padding: 10px 15px;">${escapeHtml(host.vendor || "---")}</td>
    <td style="padding: 10px 15px;">${escapeHtml(latencyText)}</td>
    <td style="padding: 10px 15px;"><span class="${badgeClass}">${escapeHtml(host.status || "Offline")}</span></td>
    <td style="padding: 10px 15px;">${escapeHtml(portsText)}</td>
  `;
}
