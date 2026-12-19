/**
 * @file deviceMatching.ts - Hardware & Interface Matching Engine
 *
 * Provides resolution of logical drive letters, network connection aliases,
 * physical NDIS adapter descriptions, and metric formatting.
 */

export type MonitorMetric = "cpu" | "ram" | "gpu" | "vram";

export interface LiveAdapter {
  name?: string;
  alias?: string;
  is_active?: boolean;
  rx_bytes_sec?: number;
  tx_bytes_sec?: number;
  [key: string]: any;
}

export interface SysInfoAdapter {
  name?: string;
  description?: string;
  ipv4?: string;
  [key: string]: any;
}

export function cleanId(str: string): string {
  return (str || "").replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function pushSample(arr: number[], val: number, maxSamples = 60): void {
  arr.push(val);
  if (arr.length > maxSamples) {
    arr.shift();
  }
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return "0.0 KB/s";
  if (bytesPerSec >= 1024 * 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(1)} GB/s`;
  }
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  if (bytesPerSec >= 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  }
  return `${bytesPerSec.toFixed(0)} B/s`;
}

function matchByDirectName(selectedId: string, adapters: LiveAdapter[]): LiveAdapter | undefined {
  const selLower = selectedId.toLowerCase();
  return adapters.find((a) => {
    const name = a.name?.toLowerCase();
    const alias = a.alias?.toLowerCase();
    return (
      a.name === selectedId || a.alias === selectedId || name === selLower || alias === selLower
    );
  });
}

function matchByDescription(desc: string, adapters: LiveAdapter[]): LiveAdapter | undefined {
  const descLower = desc.toLowerCase();
  return adapters.find((a) => {
    const name = (a.name || "").toLowerCase();
    const alias = (a.alias || "").toLowerCase();
    return (
      name === descLower ||
      alias === descLower ||
      (name.length > 0 && (name.includes(descLower) || descLower.includes(name))) ||
      (alias.length > 0 && (alias.includes(descLower) || descLower.includes(alias)))
    );
  });
}

function isTailscaleAdapter(a: LiveAdapter): boolean {
  const n = (a.name || "").toLowerCase();
  const al = (a.alias || "").toLowerCase();
  return n.includes("tailscale") || al.includes("tailscale") || n.includes("wintun");
}

function isWifiQuery(nameLower: string, descLower: string): boolean {
  return (
    nameLower.includes("wlan") ||
    nameLower.includes("wi-fi") ||
    nameLower.includes("wifi") ||
    descLower.includes("wireless") ||
    descLower.includes("wi-fi")
  );
}

function isWifiAdapter(a: LiveAdapter): boolean {
  const n = (a.name || "").toLowerCase();
  const al = (a.alias || "").toLowerCase();
  return (
    n.includes("wireless") ||
    al.includes("wireless") ||
    n.includes("wi-fi") ||
    n.includes("wlan") ||
    n.includes("802.11")
  );
}

function isLanQuery(nameLower: string): boolean {
  return (
    nameLower.includes("lan") || nameLower.includes("ethernet") || nameLower.includes(".local")
  );
}

function isLanAdapter(a: LiveAdapter): boolean {
  const n = (a.name || "").toLowerCase();
  const al = (a.alias || "").toLowerCase();
  const isEthernetLike =
    n.includes("gigabit") ||
    n.includes("ethernet") ||
    n.includes("i211") ||
    n.includes("pcie") ||
    al.includes("gigabit");
  const isExcluded = n.includes("wireless") || n.includes("xbox") || n.includes("bluetooth");
  return isEthernetLike && !isExcluded;
}

function matchBySpecialTypes(
  nameLower: string,
  descLower: string,
  adapters: LiveAdapter[]
): LiveAdapter | undefined {
  if (nameLower.includes("tailscale")) {
    return adapters.find(isTailscaleAdapter);
  }

  if (isWifiQuery(nameLower, descLower)) {
    return adapters.find(isWifiAdapter);
  }

  if (isLanQuery(nameLower)) {
    return adapters.find(isLanAdapter);
  }

  return undefined;
}

function matchByFuzzyName(nameLower: string, adapters: LiveAdapter[]): LiveAdapter | undefined {
  return adapters.find((a) => {
    const aLower = (a.name || "").toLowerCase();
    const aliasLower = (a.alias || "").toLowerCase();
    return (
      (aLower.length > 0 && (aLower.includes(nameLower) || nameLower.includes(aLower))) ||
      (aliasLower.length > 0 && (aliasLower.includes(nameLower) || nameLower.includes(aliasLower)))
    );
  });
}

export function findMatchingLiveAdapter(
  selectedId: string,
  data: { adapters?: LiveAdapter[] } | null | undefined,
  sysInfo: { adapters?: SysInfoAdapter[] } | null | undefined
): LiveAdapter | null {
  const adapters = data?.adapters;
  if (!adapters || !Array.isArray(adapters) || adapters.length === 0) {
    return null;
  }
  if (selectedId === "active") {
    return adapters.find((a) => a.is_active) || adapters[0] || null;
  }

  // 1. Direct name or alias match
  const directMatch = matchByDirectName(selectedId, adapters);
  if (directMatch) return directMatch;

  // 2. SysInfo adapter mapping
  const sysAd = sysInfo?.adapters?.find(
    (a) =>
      a.name === selectedId ||
      (a.name && selectedId.includes(a.name)) ||
      (a.ipv4 && selectedId.includes(a.ipv4))
  );

  if (sysAd) {
    const desc = sysAd.description || "";
    const descLower = desc.toLowerCase();
    const nameLower = (sysAd.name || "").toLowerCase();

    if (desc) {
      const descMatch = matchByDescription(desc, adapters);
      if (descMatch) return descMatch;
    }

    const typeMatch = matchBySpecialTypes(nameLower, descLower, adapters);
    if (typeMatch) return typeMatch;

    const fuzzyMatch = matchByFuzzyName(nameLower, adapters);
    if (fuzzyMatch) return fuzzyMatch;
  }

  return adapters.find((a) => a.is_active) || adapters[0] || null;
}
