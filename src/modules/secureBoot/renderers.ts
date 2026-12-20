/**
 * @file renderers.ts - Secure Boot Status & Key Cards DOM Renderers
 */

import { formatUefiCa2023Status } from "../../utils/formatters";
import { escapeHtml } from "../../utils/html";

export interface CertEntry {
  subject?: string;
  valid_until?: string;
  thumbprint?: string;
  is_2023?: boolean;
  is_expired?: boolean;
  kind?: string;
}

export interface SecureBootInfo {
  is_admin?: boolean;
  secure_boot_enabled?: boolean;
  overall_status?: string;
  available_updates?: number;
  uefi_ca_2023_status?: string;
  uefi_ca_2023_error?: number;
  uefi_ca_2023_error_event?: number;
  windows_uefi_ca_2023_capable?: number;
  has_2023_kek?: boolean;
  has_2023_db?: boolean;
  has_2023_uefi_db?: boolean;
  has_2023_option_rom_db?: boolean;
  has_2011_uefi_ca?: boolean;
  pca2011_revoked?: boolean;
  pk_untrusted?: boolean;
  boot_manager_2023?: boolean;
  last_event_id?: number;
  last_event_time?: string;
  dbx_entry_count?: number;
  pk?: CertEntry[];
  kek?: CertEntry[];
  db?: CertEntry[];
  findings?: string[];
  error?: string | null;
}

export interface BitLockerKey {
  drive: string;
  key_id: string;
  recovery_key: string;
}

/** AvailableUpdates bits as documented by Microsoft (KB5025885, KB5068202). */
export const AVAILABLE_UPDATE_BITS: ReadonlyArray<[number, string]> = [
  [0x0002, "DBX-Update"],
  [0x0004, "KEK 2K CA 2023"],
  [0x0020, "SkuSiPolicy (VBS)"],
  [0x0040, "Windows UEFI CA 2023 → db"],
  [0x0080, "PCA 2011 → dbx (Sperre)"],
  [0x0100, "Boot Manager 2023"],
  [0x0200, "SVN-Update"],
  [0x0400, "SBAT-Update"],
  [0x0800, "Option ROM UEFI CA 2023 → db"],
  [0x1000, "Microsoft UEFI CA 2023 → db"],
  [0x4000, "nur falls UEFI CA 2011 vorhanden"],
];

export function decodeAvailableUpdates(value: number): string[] {
  return AVAILABLE_UPDATE_BITS.filter(([bit]) => (value & bit) !== 0).map(([, label]) => label);
}

function certBadge(c: CertEntry): string {
  const kind = c.kind ?? (c.is_2023 ? "2023" : "");
  let badge: string;
  if (c.is_2023 || kind.endsWith("2023")) {
    badge = '<span class="badge badge-success">2023 Cert</span>';
  } else if (kind.endsWith("2011")) {
    badge = '<span class="badge badge-warning">2011 Cert</span>';
  } else {
    badge = '<span class="badge badge-neutral">Hersteller / Andere</span>';
  }
  if (c.is_expired) badge += ' <span class="badge badge-danger">abgelaufen</span>';
  return badge;
}

function renderCertList(container: HTMLElement, list: CertEntry[]): void {
  container.innerHTML = list
    .map(
      (c) => `
    <div style="padding:8px;border-bottom:1px solid var(--border);font-size:12px;">
      <div style="font-weight:600;color:var(--text-primary);">${escapeHtml(c.subject || "Unbekannt")}</div>
      <div style="color:var(--text-secondary);font-size:11px;">Gültig bis: ${escapeHtml(c.valid_until || "---")} | Thumbprint: ${escapeHtml(c.thumbprint?.substring(0, 16) || "---")}...</div>
      <div style="margin-top:4px;">${certBadge(c)}</div>
    </div>`
    )
    .join("");
}

export function renderKekCard(container: HTMLElement | null, kekList: CertEntry[]): void {
  if (!container) return;
  if (!kekList || kekList.length === 0) {
    container.innerHTML = '<div class="empty-state">Keine KEK-Einträge gefunden</div>';
    return;
  }
  renderCertList(container, kekList);
}

export function renderDbCard(container: HTMLElement | null, dbList: CertEntry[]): void {
  if (!container) return;
  if (!dbList || dbList.length === 0) {
    container.innerHTML = '<div class="empty-state">Keine DB-Einträge gefunden</div>';
    return;
  }
  renderCertList(container, dbList);
}

export function renderDbxCard(
  container: HTMLElement | null,
  count: number,
  pca2011Revoked?: boolean
): void {
  if (!container) return;
  const revocation =
    pca2011Revoked === undefined
      ? ""
      : `<div style="margin-top:8px;">${
          pca2011Revoked
            ? '<span class="badge badge-success">PCA 2011 gesperrt</span>'
            : '<span class="badge badge-neutral">PCA 2011 nicht gesperrt</span>'
        }</div>`;
  container.innerHTML = `
    <div style="padding:12px;font-size:13px;">
      <div style="font-size:24px;font-weight:700;color:var(--accent);">${Number(count) || 0}</div>
      <div style="color:var(--text-secondary);margin-top:4px;">Gesperrte Bootloader-Einträge in DBX</div>
      ${revocation}
    </div>`;
}

function yesNo(value: boolean | undefined): string {
  return value ? "Vorhanden" : "Fehlt";
}

function describeCapable(value: number | undefined): string {
  switch (value) {
    case 2:
      return "2 (bootet mit 2023 Boot Manager)";
    case 1:
      return "1 (CA in db, alter Boot Manager)";
    case 0:
      return "0 (CA fehlt)";
    default:
      return "nicht gesetzt";
  }
}

export function renderRegistryCard(container: HTMLElement | null, info: SecureBootInfo): void {
  if (!container) return;
  const au = info.available_updates || 0;
  const updatesHex = au.toString(16).toUpperCase();
  const bits = decodeAvailableUpdates(au);
  const error = info.uefi_ca_2023_error || 0;
  const rows = [
    `<div><b>AvailableUpdates:</b> <code>0x${updatesHex}</code>${
      bits.length
        ? ` <span style="color:var(--text-secondary);">(${escapeHtml(bits.join(", "))})</span>`
        : ""
    }</div>`,
    `<div><b>UEFI CA 2023 Status:</b> ${escapeHtml(formatUefiCa2023Status(info.uefi_ca_2023_status))}</div>`,
  ];
  if (error !== 0) {
    rows.push(
      `<div style="color:var(--error);"><b>UEFI CA 2023 Fehler:</b> 0x${error.toString(16).toUpperCase()} (Event ${escapeHtml(info.uefi_ca_2023_error_event ?? "?")})</div>`
    );
  }
  if (info.windows_uefi_ca_2023_capable !== undefined) {
    rows.push(
      `<div><b>WindowsUEFICA2023Capable:</b> ${describeCapable(info.windows_uefi_ca_2023_capable)}</div>`
    );
  }
  rows.push(`<div><b>2023 KEK:</b> ${yesNo(info.has_2023_kek)}</div>`);
  rows.push(`<div><b>2023 DB:</b> ${yesNo(info.has_2023_db)}</div>`);
  if (info.has_2011_uefi_ca) {
    rows.push(`<div><b>Microsoft UEFI CA 2023:</b> ${yesNo(info.has_2023_uefi_db)}</div>`);
    rows.push(`<div><b>Option ROM CA 2023:</b> ${yesNo(info.has_2023_option_rom_db)}</div>`);
  }
  if (info.pk_untrusted) {
    rows.push(
      '<div style="color:var(--error);"><b>Platform Key:</b> Test-Key (DO NOT TRUST)</div>'
    );
  }
  if (info.last_event_id) {
    rows.push(
      `<div><b>Letztes Event:</b> ${escapeHtml(info.last_event_id)} am ${escapeHtml(info.last_event_time || "?")}</div>`
    );
  }
  container.innerHTML = `
    <div style="padding:8px;font-size:12px;display:flex;flex-direction:column;gap:6px;">
      ${rows.join("\n      ")}
    </div>`;
}

export function renderFindings(
  container: HTMLElement | null,
  findings: string[] | undefined
): void {
  if (!container) return;
  if (!findings || findings.length === 0) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = `<ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;">${findings
    .map((f) => `<li>${escapeHtml(f)}</li>`)
    .join("")}</ul>`;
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
      <div><b>Laufwerk ${escapeHtml(k.drive)}</b></div>
      <div style="color:var(--text-secondary);font-size:11px;">ID: ${escapeHtml(k.key_id)}</div>
      <div style="color:var(--accent);font-size:14px;font-weight:700;margin-top:4px;">${escapeHtml(k.recovery_key)}</div>
    </div>`
    )
    .join("");
}
