/**
 * @file types.ts - App Settings Shared Types
 */

export interface AppSettings {
  SCROLL_SPEED: number | string;
  UI_SCALE: number | string;
  REFRESH_RATE: number | string;
  HUB_ENABLED: boolean;
  CUSTOM_SHORTCUTS: string[];
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  SCROLL_SPEED: 4,
  UI_SCALE: 100,
  REFRESH_RATE: 3000,
  HUB_ENABLED: true,
  CUSTOM_SHORTCUTS: ["taskmgr", "services", "devmgmt", "eventvwr", "ncpa", "powershell"],
};
