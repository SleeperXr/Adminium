/**
 * @file formatters.ts
 * Pure data formatting and utility functions for byte sizing, modified timestamps,
 * CIDR subnet calculation, and security status string formatting.
 */

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
  let size = bytes;
  for (const unit of units) {
    if (size < 1024) return `${size.toFixed(1)} ${unit}`;
    size /= 1024;
  }
  return `${size.toFixed(1)} ZB`;
}

export function getSizeClass(size: number): string {
  if (size > 10 * 1024 ** 3) return "size-giant";
  if (size > 1 * 1024 ** 3) return "size-big";
  if (size > 100 * 1024 ** 2) return "size-medium";
  return "";
}

export function formatModified(mtime: number): string {
  if (!mtime || mtime <= 0) return "";
  const date = new Date(mtime * 1000);
  return date.toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getCIDRSubnet(ip: string, mask: string): string {
  if (!ip || !mask || ip === "127.0.0.1" || ip === "N/A" || mask === "N/A") return "N/A";
  try {
    const ipParts = ip.split(".").map(Number);
    const maskParts = mask.split(".").map(Number);
    if (ipParts.length !== 4 || maskParts.length !== 4) return "N/A";

    const subnetParts = ipParts.map((octet, i) => octet & maskParts[i]);
    const prefixLength = countMaskBits(maskParts);

    return `${subnetParts.join(".")}/${prefixLength}`;
  } catch {
    return "N/A";
  }
}

function countMaskBits(maskParts: number[]): number {
  return maskParts.reduce((count, byte) => {
    let m = byte;
    let b = 0;
    while (m > 0) {
      if (m & 1) b++;
      m >>= 1;
    }
    return count + b;
  }, 0);
}

export function formatUefiCa2023Status(statusText?: string): string {
  if (!statusText) return "Unbekannt";
  const statusLower = statusText.toLowerCase();
  if (statusLower === "notstarted" || statusLower === "0") {
    return "Inaktiv (NotStarted)";
  } else if (statusLower === "inprogress" || statusLower === "1") {
    return "Ausstehend (InProgress)";
  } else if (statusLower === "updated" || statusLower === "2" || statusLower === "3") {
    return "Aktualisiert (Updated)";
  } else if (statusLower === "failed") {
    return "Fehlgeschlagen (Failed)";
  }
  return statusText;
}

import type { ScanNode, SoftwareInfo } from "../types";

export type { ScanNode, SoftwareInfo };

export function sortNodes(nodes: ScanNode[], col: string, asc: boolean): ScanNode[] {
  return [...nodes].sort((a, b) => {
    let comparison = 0;
    if (col === "name") {
      comparison = a.name.localeCompare(b.name);
    } else if (col === "size") {
      comparison = a.size - b.size;
    } else if (col === "items") {
      comparison = a.item_count - b.item_count;
    }
    return asc ? comparison : -comparison;
  });
}

export function filterSoftware(software: SoftwareInfo[], query: string): SoftwareInfo[] {
  const q = query.toLowerCase().trim();
  if (!q) return software;
  return software.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.publisher.toLowerCase().includes(q) ||
      s.version.toLowerCase().includes(q)
  );
}
