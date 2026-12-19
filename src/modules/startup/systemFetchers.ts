/**
 * @file systemFetchers.ts - Background Data Fetchers for System, Security, Network & Hardware
 */

import { invoke } from "@tauri-apps/api/core";
import { getCIDRSubnet } from "../../utils/formatters";
import { logPerf } from "./perfLogger";
import type { SystemInfoResponse, SecurityInfoResponse } from "../../types";

export async function fetchSystemInfo(
  onDataLoaded: (data: { systemInfo?: SystemInfoResponse }) => void
): Promise<void> {
  const tSys = performance.now();
  try {
    const info = await invoke<SystemInfoResponse>("get_system_info");
    onDataLoaded({ systemInfo: info });

    const ipEl = document.getElementById("status-ip");
    if (ipEl) ipEl.textContent = `📡 ${info.main_ip}`;
    const hostEl = document.getElementById("status-host");
    if (hostEl) hostEl.textContent = `🖥️ ${info.hostname}`;
    const serialEl = document.getElementById("status-serial");
    if (serialEl) serialEl.textContent = `🔢 ${info.bios_serial || "N/A"}`;
    const subnetEl = document.getElementById("status-subnet");
    if (subnetEl) {
      const activeAdapter = info.adapters?.find(
        (a) => a.ipv4 === info.main_ip || (a as any).ip === info.main_ip
      );
      const mask = activeAdapter?.netmask || "255.255.255.0";
      const subnetStr = getCIDRSubnet(info.main_ip, mask);
      subnetEl.textContent = `🕸️ ${subnetStr !== "N/A" ? subnetStr : info.main_ip ? info.main_ip + "/24" : "N/A"}`;
    }

    logPerf(
      "Dashboard Item: System Info (CPU/RAM/GPU/Disks/OS)",
      tSys,
      `Host: ${info.hostname}, IP: ${info.main_ip}, Disks: ${info.disks?.length || 0}`
    );
  } catch (err) {
    console.error("System info background load failed:", err);
  }
}

export async function fetchPublicIp(
  onDataLoaded: (data: { publicIp?: string }) => void
): Promise<void> {
  const tPubIp = performance.now();
  try {
    const ip = await invoke<string>("get_public_ip");
    onDataLoaded({ publicIp: ip });
    logPerf("Dashboard Item: Public IP", tPubIp, `IP: ${ip}`);
  } catch (err) {
    onDataLoaded({ publicIp: "N/A" });
    logPerf("Dashboard Item: Public IP (Failed)", tPubIp, `Error: ${err}`);
  }
}

export async function fetchSecurityInfo(
  onDataLoaded: (data: { securityInfo?: SecurityInfoResponse }) => void
): Promise<void> {
  const tSec = performance.now();
  try {
    const info = await invoke<SecurityInfoResponse>("get_security_info");
    onDataLoaded({ securityInfo: info });
    const activeAv =
      info.antivirus?.find((a: any) => a.status === "Aktiv")?.name || "Keines/Inaktiv";
    logPerf(
      "Dashboard Item: Security Info",
      tSec,
      `AV: ${activeAv}, Firewall: ${info.firewall}, TPM: ${info.tpm?.ready ? "Ready" : "Off"}`
    );
  } catch (err) {
    console.error("Security info load failed:", err);
  }
}

export async function fetchUsbAndPower(
  onDataLoaded: (data: { usbDevices?: any[] }) => void
): Promise<void> {
  const tUsb = performance.now();
  try {
    const devices = await invoke<any[]>("get_usb_devices");
    onDataLoaded({ usbDevices: devices });
    logPerf("Dashboard Item: USB Devices", tUsb, `Devices: ${devices?.length || 0}`);
  } catch (err) {
    console.error("USB devices query failed:", err);
  }

  const tPower = performance.now();
  try {
    const power = await invoke<any>("get_power_settings");
    const activePlan = power.plans?.find((p: any) => p.active)?.name || "Unbekannt";
    logPerf("Dashboard Item: Power Settings", tPower, `Plan: ${activePlan}`);
  } catch (err) {
    console.error("Power settings query failed:", err);
  }
}
