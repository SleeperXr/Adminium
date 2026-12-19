/**
 * @file appState.ts - Global Application State & System Refresh Manager
 *
 * Holds reactive singleton state for system info, security metrics, connected USB peripherals,
 * public WAN IP address, and handles system data force refreshes.
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { logPerf } from "./appStartup";
import { getCIDRSubnet } from "./utils/formatters";
import { setLiveMonitorSystemInfo } from "./modules/liveMonitor";
import { loadSystemView } from "./modules/systemView";
import { loadWidgetAdapters } from "./modules/toolsDrawer";
import { populateSubnetDropdown } from "./modules/network/subnetScanner";
import { loadDashboardView as loadDashboardViewModule } from "./modules/dashboardView";
import { getAppUpdateInfo, triggerAppUpdate } from "./modules/appUpdatesUI";
import { getPublicIp, setPublicIp } from "./modules/publicIp";
import type { SystemInfoResponse, SecurityInfoResponse } from "./types";

let systemInfo: SystemInfoResponse | any = null;
let securityInfo: SecurityInfoResponse | any = null;
let usbDevices: any[] = [];

function refreshIcons() {
  createIcons({ icons });
}

export function getSystemInfo(): any {
  return systemInfo;
}

export function setSystemInfo(info: any): void {
  systemInfo = info;
}

export function getSecurityInfo(): any {
  return securityInfo;
}

export function setSecurityInfo(info: any): void {
  securityInfo = info;
}

export function getUsbDevices(): any[] {
  return usbDevices;
}

export function setUsbDevices(devs: any[]): void {
  usbDevices = devs;
}

export function setPublicIpAddress(ip: string): void {
  setPublicIp(ip);
}

export function loadDashboardView(): void {
  loadDashboardViewModule(systemInfo, securityInfo, getPublicIp(), getAppUpdateInfo(), () =>
    triggerAppUpdate()
  );
}

export function resolveActiveSubnet(info: SystemInfoResponse): string {
  const activeAdapter = info.adapters?.find(
    (a) => a.ipv4 === info.main_ip || (a as any).ip === info.main_ip
  );
  const mask = activeAdapter?.netmask || "255.255.255.0";
  const subnetStr = getCIDRSubnet(info.main_ip, mask);
  return subnetStr !== "N/A" ? subnetStr : info.main_ip ? `${info.main_ip}/24` : "N/A";
}

export function updateSystemStatusBar(info: SystemInfoResponse): void {
  const ipEl = document.getElementById("status-ip");
  if (ipEl) ipEl.textContent = `📡 ${info.main_ip}`;
  const hostEl = document.getElementById("status-host");
  if (hostEl) hostEl.textContent = `🖥️ ${info.hostname}`;
  const serialEl = document.getElementById("status-serial");
  if (serialEl) serialEl.textContent = `🔢 ${info.bios_serial || "N/A"}`;
  const subnetEl = document.getElementById("status-subnet");
  if (subnetEl) {
    subnetEl.textContent = `🕸️ ${resolveActiveSubnet(info)}`;
  }
}

function notifySystemViews(info: SystemInfoResponse, force: boolean): void {
  systemInfo = info;
  loadSystemView(force);
  loadDashboardView();
  setLiveMonitorSystemInfo(info);
  loadWidgetAdapters();
  populateSubnetDropdown(() => systemInfo);
  updateSystemStatusBar(info);
}

export async function handleSystemRefresh(force = true): Promise<void> {
  const tSys = performance.now();
  const refreshBtn =
    document.getElementById("btn-system-refresh") || document.getElementById("btn-refresh-sys");
  if (refreshBtn) refreshBtn.classList.add("disabled", "opacity-75");

  try {
    const info = await invoke<SystemInfoResponse>("get_system_info", { force });
    notifySystemViews(info, force);
    logPerf("Dashboard Item: System Info (Force Refreshed)", tSys);
  } catch (err) {
    console.error("Failed to refresh system info:", err);
  } finally {
    if (refreshBtn) refreshBtn.classList.remove("disabled", "opacity-75");
    refreshIcons();
  }
}
