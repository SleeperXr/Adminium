/**
 * @file deviceTable.ts - Row markup for the UniFi device table
 *
 * Everything a device reports about itself (name, model, firmware) is data
 * from the customer network and goes through `escapeHtml` before it reaches
 * `innerHTML`.
 */

import { escapeHtml } from "../../utils/html";
import type { UnifiDevice } from "../../bindings/UnifiDevice";
import { deviceLabel, deviceState, formatUptime } from "./format";

const COLUMN_COUNT = 8;

export function renderEmptyRow(message: string): string {
  return `<tr><td colspan="${COLUMN_COUNT}" class="empty-state"><i data-lucide="radar" size="48"></i><p>${escapeHtml(message)}</p></td></tr>`;
}

function textCell(value: string | null, className = ""): string {
  const classAttr = className ? ` class="${className}"` : "";
  if (!value) return `<td${classAttr}><span class="net-value-muted">–</span></td>`;
  return `<td${classAttr} title="${escapeHtml(value)}">${escapeHtml(value)}</td>`;
}

function renderRow(device: UnifiDevice, busy: boolean, selected: boolean): string {
  const mac = escapeHtml(device.mac);
  const label = escapeHtml(deviceLabel(device));
  const state = deviceState(device);
  const stateHint = state.hint ? ` title="${escapeHtml(state.hint)}"` : "";
  const disabled = busy ? " disabled" : "";
  const rowClass = `unifi-row${selected ? " is-selected" : ""}${busy ? " is-busy" : ""}`;

  return `
    <tr class="${rowClass}" data-unifi-mac="${mac}">
      <td><span class="status-badge ${state.tone}"${stateHint}>${state.label}</span></td>
      ${textCell(device.name, "unifi-cell-name")}
      ${textCell(device.model, "unifi-cell-model")}
      <td class="net-mono">${escapeHtml(device.ip)}</td>
      <td class="net-mono">${mac}</td>
      ${textCell(device.firmware, "unifi-cell-firmware")}
      <td class="unifi-cell-uptime">${formatUptime(device.uptime_secs)}</td>
      <td>
        <div class="unifi-row-actions">
          <button class="btn btn-secondary unifi-row-btn" data-unifi-action="console" data-unifi-mac="${mac}" aria-label="SSH-Konsole für ${label}"${disabled}>SSH</button>
          <button class="btn btn-accent unifi-row-btn" data-unifi-action="set-inform" data-unifi-mac="${mac}" aria-label="Set-Inform an ${label} senden"${disabled}>Set-Inform</button>
          <button class="btn btn-secondary btn-icon-only unifi-row-btn" data-unifi-action="terminal" data-unifi-mac="${mac}" title="Im Windows-Terminal öffnen (Passwort dort eingeben)" aria-label="${label} im Windows-Terminal öffnen"><i data-lucide="square-terminal"></i></button>
        </div>
      </td>
    </tr>`;
}

export function renderDeviceRows(
  devices: UnifiDevice[],
  busyMacs: ReadonlySet<string>,
  selectedMac: string | null
): string {
  return devices
    .map((device) => renderRow(device, busyMacs.has(device.mac), device.mac === selectedMac))
    .join("");
}
