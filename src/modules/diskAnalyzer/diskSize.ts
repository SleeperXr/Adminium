/**
 * @file diskSize.ts - Belegter Speicher vs. logische Größe
 *
 * Cloud-Platzhalter (OneDrive "Nur online verfügbar") melden ihre volle logische
 * Größe, belegen lokal aber (fast) nichts. Für Prozente, Sortierung und die
 * Kapazitätsanzeige zählt daher der tatsächlich belegte Speicher.
 */

import { formatBytes } from "../../utils/formatters";

interface SizedNode {
  size: number;
  allocated_size?: number;
}

export function getDiskSize(node: SizedNode): number {
  return node.allocated_size ?? node.size;
}

/** Tooltip, wenn die logische Größe deutlich vom belegten Speicher abweicht. */
export function getSizeTooltip(node: SizedNode): string {
  const onDisk = getDiskSize(node);
  if (node.size - onDisk < 1024 ** 2 || node.size <= onDisk * 1.1) return "";
  return `Belegt: ${formatBytes(onDisk)} | Logische Größe: ${formatBytes(node.size)} (u.a. Nur-online-Dateien, z.B. OneDrive)`;
}
