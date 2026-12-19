/**
 * @file reportBuilder.ts - Text Report Formatter for System & Security Information
 */

import type { SystemInfoResponse, SecurityInfoResponse } from "../../types";

function val(v: any, fallback = "N/A"): string {
  return v !== undefined && v !== null && v !== "" ? String(v) : fallback;
}

function buildSystemHardwareLines(sys: Partial<SystemInfoResponse>): string[] {
  const cpuPhysical = val(sys.physical_cores, "?");
  const cpuLogical = val(sys.logical_cores, "?");
  const ramAvailable = val(sys.ram_available);

  return [
    "--- BETRIEBSSYSTEM & HARDWARE ---",
    `Computername: ${val(sys.hostname)}`,
    `OS Name: ${val(sys.os_name)}`,
    `OS Version: ${val(sys.os_version)} (Build ${val(sys.os_build)})`,
    `BIOS Modus: ${val(sys.boot_mode)}`,
    `Seriennummer: ${val(sys.bios_serial)}`,
    `Domain: ${val(sys.domain)}`,
    `Benutzer: ${val(sys.username)}`,
    `Uptime: ${val(sys.uptime)}`,
    "",
    `CPU: ${val(sys.cpu_name)} (${cpuPhysical} Phys / ${cpuLogical} Log Kerne)`,
    `RAM Gesamt: ${val(sys.ram_total)} (Verfügbar: ${ramAvailable})`,
    `Netzwerk Haupt-IP: ${val(sys.main_ip)}`,
    `Gateway: ${val(sys.gateway)}`,
    `DNS: ${val(sys.dns_server)}`,
  ];
}

function buildSecurityLines(sec: Partial<SecurityInfoResponse>): string[] {
  const secureBootText = sec.secureboot ? "Aktiviert" : "Deaktiviert";

  return [
    "",
    "--- SICHERHEIT & COMPLIANCE ---",
    `Join Status: ${val(sec.entra)}`,
    `Firewall: ${val(sec.firewall)}`,
    `BitLocker: ${val(sec.bitlocker)}`,
    `TPM: ${val(sec.tpm?.status)}`,
    `Secure Boot: ${secureBootText}`,
    `BlackLotus Patch Status: ${val(sec.blacklotus)}`,
  ];
}

export function buildSystemReportText(
  sys: Partial<SystemInfoResponse> | null,
  sec?: Partial<SecurityInfoResponse> | null,
  nowFormatted?: string
): string {
  if (!sys) return "";

  const timeStr = nowFormatted || new Date().toLocaleString();
  const lines: string[] = [
    "=== ADMINIUM - SYSTEM REPORT ===",
    `Datum/Uhrzeit: ${timeStr}`,
    "",
    ...buildSystemHardwareLines(sys),
  ];

  if (sec) {
    lines.push(...buildSecurityLines(sec));
  }

  return lines.join("\n");
}
