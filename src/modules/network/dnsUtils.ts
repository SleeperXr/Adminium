/**
 * @file dnsUtils.ts - DNS Record Formatting & Generator Helpers (SPF, DMARC)
 */

import type { SpfRecordParams, DmarcRecordParams } from "./types";

export function buildSpfRecord(params: SpfRecordParams): string {
  const parts = ["v=spf1"];
  if (params.a) parts.push("a");
  if (params.mx) parts.push("mx");
  if (params.ptr) parts.push("ptr");

  if (params.ip4) {
    params.ip4
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((ip) => parts.push(`ip4:${ip}`));
  }
  if (params.ip6) {
    params.ip6
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((ip) => parts.push(`ip6:${ip}`));
  }
  if (params.include) {
    params.include
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((inc) => parts.push(`include:${inc}`));
  }

  parts.push(params.policy || "~all");
  return parts.join(" ");
}

export function buildDmarcRecord(params: DmarcRecordParams): string {
  const policy = params.policy || "none";
  const parts = ["v=DMARC1", `p=${policy}`];
  if (params.pct && params.pct !== "100") parts.push(`pct=${params.pct}`);
  if (params.rua) parts.push(`rua=mailto:${params.rua}`);
  if (params.ruf) parts.push(`ruf=mailto:${params.ruf}`);
  if (params.sp) parts.push(`sp=${params.sp}`);
  return parts.join("; ");
}
