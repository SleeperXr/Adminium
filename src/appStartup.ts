/**
 * @file appStartup.ts - Application Startup Orchestration Facade & Re-exports
 */

import { checkAdminStatus } from "./modules/startup/adminCheck";
import {
  fetchSystemInfo,
  fetchPublicIp,
  fetchSecurityInfo,
  fetchUsbAndPower,
} from "./modules/startup/systemFetchers";
import { loadWidgetAdapters } from "./modules/toolsDrawer";
import type { SystemInfoResponse, SecurityInfoResponse } from "./types";

export { logPerf, showStatusMsg, refreshIcons } from "./modules/startup/perfLogger";
export { checkAdminStatus } from "./modules/startup/adminCheck";
export {
  fetchSystemInfo,
  fetchPublicIp,
  fetchSecurityInfo,
  fetchUsbAndPower,
} from "./modules/startup/systemFetchers";

export async function loadAppStartupData(
  onDataLoaded: (data: {
    systemInfo?: SystemInfoResponse;
    securityInfo?: SecurityInfoResponse;
    publicIp?: string;
    usbDevices?: any[];
  }) => void,
  startVitalStatsPolling: () => void
): Promise<void> {
  onDataLoaded({});
  startVitalStatsPolling();

  checkAdminStatus();
  // The adapter list has its own ~0.8 s snapshot query. It used to start only
  // once the ~3-5 s system info had arrived, so the IP profile adapters
  // appeared after ~6 s although nothing in them depends on the system info.
  loadWidgetAdapters();
  fetchSystemInfo(onDataLoaded);
  fetchPublicIp(onDataLoaded);

  setTimeout(() => {
    fetchSecurityInfo(onDataLoaded);
  }, 1000);

  setTimeout(() => {
    fetchUsbAndPower(onDataLoaded);
  }, 2500);
}
