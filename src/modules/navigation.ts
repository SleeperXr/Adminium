/**
 * @file navigation.ts - Sidebar Navigation & View Routing Module
 */

export const NAV_TAB_TITLES: Record<string, string> = {
  dashboard: "Dashboard",
  system: "System-Info",
  network: "Netzwerk",
  ipprofile: "IP-Profile",
  unifi: "UniFi-Geräte",
  speedtest: "Speedtest",
  software: "Software & Programme",
  updates: "Windows Updates",
  disk_analyzer: "Speicher-Analyse",
  remote: "Fernzugriff",
  secureboot: "UEFI Zertifikate",
  optimizer: "System-Bereinigung",
  maintenance: "Wartung & Tools",
  tools: "Toolbox",
  links: "Nützliche Links",
  settings: "Einstellungen",
};

export function resolveTabTitle(tab: string): string {
  return NAV_TAB_TITLES[tab] || tab;
}

export function switchTab(tabName: string): void {
  const btn = document.querySelector(
    `.nav-item[data-tab="${tabName}"]`
  ) as HTMLButtonElement | null;
  if (btn) btn.click();
}

export function navigateToTab(tabName: string, subtabName?: string): void {
  switchTab(tabName);
  if (!subtabName) return;

  setTimeout(() => {
    const subBtn = document.querySelector(
      `#${tabName}-view .sub-tab-btn[data-subtab="${subtabName}"], #${tabName}-view .sub-tab-btn[data-tab="${subtabName}"]`
    ) as HTMLButtonElement | null;
    if (subBtn) {
      subBtn.click();
    } else {
      const alt = document.querySelector(
        `.sub-tab-btn[data-subtab="${subtabName}"]`
      ) as HTMLButtonElement | null;
      if (alt) alt.click();
    }
  }, 50);
}
