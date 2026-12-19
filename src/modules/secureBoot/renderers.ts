/**
 * @file renderers.ts - Secure Boot Status & Key Cards DOM Renderers
 */

import { formatUefiCa2023Status } from "../../utils/formatters";

export interface CertEntry {
  subject?: string;
  valid_until?: string;
  thumbprint?: string;
  is_2023?: boolean;
}

export interface SecureBootInfo {
  secure_boot_enabled?: boolean;
  overall_status?: string;
  available_updates?: number;
  uefi_ca_2023_status?: string;
  has_2023_kek?: boolean;
  has_2023_db?: boolean;
  dbx_entry_count?: number;
  kek?: CertEntry[];
  db?: CertEntry[];
}

export interface BitLockerKey {
  drive: string;
  key_id: string;
  recovery_key: string;
}

export function renderKekCard(container: HTMLElement | null, kekList: CertEntry[]): void {
  if (!container) return;
  if (!kekList || kekList.length === 0) {
    container.innerHTML = '<div class="empty-state">Keine KEK-Einträge gefunden</div>';
    return;
  }

  container.innerHTML = kekList
    .map(
      (c) => `
    <div style="padding:8px;border-bottom:1px solid var(--border);font-size:12px;">
      <div style="font-weight:600;color:var(--text-primary);">${c.subject || "Unbekannt"}</div>
      <div style="color:var(--text-secondary);font-size:11px;">Gültig bis: ${c.valid_until || "---"} | Thumbprint: ${c.thumbprint?.substring(0, 16) || "---"}...</div>
      <div style="margin-top:4px;">${c.is_2023 ? '<span class="badge badge-success">2023 Cert</span>' : '<span class="badge badge-warning">2011 Cert</span>'}</div>
    </div>`
    )
    .join("");
}

export function renderDbCard(container: HTMLElement | null, dbList: CertEntry[]): void {
  if (!container) return;
  if (!dbList || dbList.length === 0) {
    container.innerHTML = '<div class="empty-state">Keine DB-Einträge gefunden</div>';
    return;
  }

  container.innerHTML = dbList
    .map(
      (c) => `
    <div style="padding:8px;border-bottom:1px solid var(--border);font-size:12px;">
      <div style="font-weight:600;color:var(--text-primary);">${c.subject || "Unbekannt"}</div>
      <div style="color:var(--text-secondary);font-size:11px;">Gültig bis: ${c.valid_until || "---"} | Thumbprint: ${c.thumbprint?.substring(0, 16) || "---"}...</div>
      <div style="margin-top:4px;">${c.is_2023 ? '<span class="badge badge-success">2023 Cert</span>' : '<span class="badge badge-neutral">Standard Cert</span>'}</div>
    </div>`
    )
    .join("");
}

export function renderDbxCard(container: HTMLElement | null, count: number): void {
  if (!container) return;
  container.innerHTML = `
    <div style="padding:12px;font-size:13px;">
      <div style="font-size:24px;font-weight:700;color:var(--accent);">${count || 0}</div>
      <div style="color:var(--text-secondary);margin-top:4px;">Gesperrte Bootloader-Einträge in DBX</div>
    </div>`;
}

export function renderRegistryCard(container: HTMLElement | null, info: SecureBootInfo): void {
  if (!container) return;
  const updatesHex = (info.available_updates || 0).toString(16).toUpperCase();
  container.innerHTML = `
    <div style="padding:8px;font-size:12px;display:flex;flex-direction:column;gap:6px;">
      <div><b>AvailableUpdates:</b> <code>0x${updatesHex}</code></div>
      <div><b>UEFI CA 2023 Status:</b> ${formatUefiCa2023Status(info.uefi_ca_2023_status)}</div>
      <div><b>2023 KEK:</b> ${info.has_2023_kek ? "Vorhanden" : "Fehlt"}</div>
      <div><b>2023 DB:</b> ${info.has_2023_db ? "Vorhanden" : "Fehlt"}</div>
    </div>`;
}

export function renderBitLockerKeys(container: HTMLElement | null, keys: BitLockerKey[]): void {
  if (!container) return;
  if (!Array.isArray(keys) || keys.length === 0) {
    container.innerHTML =
      '<div class="empty-state">Keine BitLocker Wiederherstellungsschlüssel gefunden</div>';
    return;
  }

  container.innerHTML = keys
    .map(
      (k) => `
    <div style="padding:10px;border-bottom:1px solid var(--border);font-family:monospace;font-size:12px;">
      <div><b>Laufwerk ${k.drive}</b></div>
      <div style="color:var(--text-secondary);font-size:11px;">ID: ${k.key_id}</div>
      <div style="color:var(--accent);font-size:14px;font-weight:700;margin-top:4px;">${k.recovery_key}</div>
    </div>`
    )
    .join("");
}
