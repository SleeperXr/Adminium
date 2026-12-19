/**
 * @file format.ts - Display helpers for discovered UniFi devices
 */

import type { UnifiDevice } from "../../bindings/UnifiDevice";

export type StateTone = "success" | "warning" | "info";

export interface DeviceState {
  label: string;
  tone: StateTone;
  hint?: string;
}

const UPTIME_UNITS: ReadonlyArray<readonly [number, string]> = [
  [86_400, "T"],
  [3_600, "h"],
  [60, "min"],
  [1, "s"],
];

/** "1 T 1 h", "1 h 2 min", "59 s": the largest unit and the one below it. */
export function formatUptime(seconds: number | null): string {
  if (seconds === null) return "–";

  const first = UPTIME_UNITS.findIndex(([size]) => seconds >= size);
  if (first === -1) return "0 s";

  const [size, unit] = UPTIME_UNITS[first];
  const parts = [`${Math.floor(seconds / size)} ${unit}`];
  const next = UPTIME_UNITS[first + 1];
  if (next) {
    const rest = Math.floor((seconds % size) / next[0]);
    if (rest > 0) parts.push(`${rest} ${next[1]}`);
  }
  return parts.join(" ");
}

/** Tooltip for a device that did not answer the discovery. */
export const SILENT_DEVICE_HINT =
  "Antwortet nicht auf die UniFi-Erkennung, was bei adoptierten Geräten üblich ist. Erkannt an der Ubiquiti-MAC. Modell und Firmware liefert der Befehl „info“ in der SSH-Konsole.";

/** A device in factory state is the one waiting for a set-inform. */
export function deviceState(device: Pick<UnifiDevice, "adopted" | "discovered">): DeviceState {
  if (!device.discovered) return { label: "Nur per MAC", tone: "info", hint: SILENT_DEVICE_HINT };
  if (device.adopted === true) return { label: "Adoptiert", tone: "success" };
  if (device.adopted === false) return { label: "Werkszustand", tone: "warning" };
  return { label: "Unbekannt", tone: "info" };
}

/** "6 Geräte gefunden, 5 davon nur an der MAC erkannt." */
export function searchSummary(devices: UnifiDevice[]): string {
  if (devices.length === 0) return "Kein UniFi-Gerät gefunden.";
  const total = devices.length === 1 ? "1 Gerät" : `${devices.length} Geräte`;
  const silent = devices.filter((device) => !device.discovered).length;
  if (silent === 0) return `${total} gefunden.`;
  if (silent === devices.length) return `${total} gefunden, nur an der MAC erkannt.`;
  return `${total} gefunden, ${silent} davon nur an der MAC erkannt.`;
}

/** How a device is named in questions and log lines. */
export function deviceLabel(device: UnifiDevice): string {
  const name = device.name || device.model;
  return name ? `${name} (${device.ip})` : device.ip;
}

export function filterDevices(devices: UnifiDevice[], query: string): UnifiDevice[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return devices;
  return devices.filter((device) =>
    [device.name, device.model, device.ip, device.mac, device.firmware].some((value) =>
      value?.toLowerCase().includes(needle)
    )
  );
}
