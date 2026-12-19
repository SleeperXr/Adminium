/**
 * @file usbTable.ts - USB Peripherals Table Renderer
 */

import { setupCopyListeners } from "./rowRenderer";

export function renderUsbTable(devices: any[]): void {
  const countEl = document.getElementById("usb-count-val");
  if (countEl) {
    countEl.textContent = `${devices?.length || 0} Gerät${devices?.length === 1 ? "" : "e"}`;
  }

  const tbody = document.getElementById("usb-table-body");
  if (!tbody) return;

  if (!devices || devices.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">Keine USB-Geräte erkannt.</td></tr>`;
    return;
  }

  const prio: Record<string, number> = {
    "💾 Festplatte/Speicher": 0,
    "🔌 Docking Station": 1,
    "⚡ Thunderbolt": 2,
    Peripherie: 3,
  };

  const sorted = [...devices].sort((a: any, b: any) => {
    const prioA = prio[a.category] !== undefined ? prio[a.category] : 99;
    const prioB = prio[b.category] !== undefined ? prio[b.category] : 99;
    return prioA - prioB;
  });

  let html = "";
  sorted.forEach((dev: any) => {
    html += `
      <tr>
        <td style="font-weight: 600;">${dev.name || "—"}</td>
        <td>${dev.category || "Peripherie"}</td>
        <td>${dev.type || "—"}</td>
        <td>${dev.speed || "—"}</td>
        <td>${dev.manufacturer || "—"}</td>
      </tr>
    `;
  });
  tbody.innerHTML = html;
  setupCopyListeners(tbody);
}
