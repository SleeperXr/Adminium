/**
 * @file adapterAdmin.ts - Network adapter management: table row formatting
 */

import { escapeHtml } from "../../utils/html";
export { escapeHtml };

export interface ManagedNetworkAdapter {
  name: string;
  description?: string;
  interface_description?: string;
  mac?: string;
  mac_address?: string;
  ip?: string;
  status?: string;
  speed?: string;
  link_speed?: string;
}

export function formatAdapterRowHtml(adapter: ManagedNetworkAdapter): string {
  const statusBadge =
    adapter.status === "Up"
      ? '<span class="status-badge success">Up</span>'
      : '<span class="status-badge danger">Down</span>';

  return `
    <td style="padding: 10px 15px; font-weight: 600;">${escapeHtml(adapter.name || "")}</td>
    <td style="padding: 10px 15px;">${escapeHtml(adapter.description || adapter.interface_description || "---")}</td>
    <td style="padding: 10px 15px; font-family: monospace;">${escapeHtml(adapter.mac || adapter.mac_address || "---")}</td>
    <td style="padding: 10px 15px;">${escapeHtml(adapter.ip || "---")}</td>
    <td style="padding: 10px 15px;">${statusBadge}</td>
    <td style="padding: 10px 15px;">${escapeHtml(adapter.speed || adapter.link_speed || "---")}</td>
  `;
}
