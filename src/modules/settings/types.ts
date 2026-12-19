/**
 * @file types.ts - App Settings Shared Types
 */

export interface AppSettings {
  SCROLL_SPEED: number | string;
  UI_SCALE: number | string;
  REFRESH_RATE: number | string;
  HEAVY_REFRESH: number | string;
  HUB_ENABLED: boolean;
  AUTOSTART_ENABLED: boolean;
  CUSTOM_SHORTCUTS: string[];
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  SCROLL_SPEED: 4,
  UI_SCALE: 100,
  REFRESH_RATE: 3000,
  HEAVY_REFRESH: 60,
  HUB_ENABLED: true,
  AUTOSTART_ENABLED: false,
  CUSTOM_SHORTCUTS: ["taskmgr", "services", "devmgmt", "eventvwr", "ncpa", "powershell"],
};
