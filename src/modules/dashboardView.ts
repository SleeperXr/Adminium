/**
 * @file dashboardView.ts - Main Dashboard View & Security Health Status Module
 */

import { createIcons, icons } from "lucide";

function refreshIcons() {
  createIcons({ icons });
}

export function renderDashboardProfiles(publicIpAddress: string): void {
  const publicIpEl = document.getElementById("db-public-ip-val");
  if (publicIpEl && (!publicIpEl.textContent || publicIpEl.textContent.trim() === "")) {
    publicIpEl.textContent = publicIpAddress || "N/A";
  }
}

export function loadDashboardView(
  systemInfo: any,
  securityInfo: any,
  publicIpAddress: string,
  appUpdateInfo: any,
  triggerAppUpdate: () => void
): void {
  if (!systemInfo && !securityInfo) return;

  renderUptimeBadge(systemInfo);
  renderHealthBanner(securityInfo, appUpdateInfo, triggerAppUpdate);
  renderNetworkTelemetry(systemInfo, publicIpAddress);
  renderDiskTelemetry(systemInfo);
  renderSecurityBadges(securityInfo);

  refreshIcons();
}

function renderUptimeBadge(systemInfo: any): void {
  if (!systemInfo) return;
  const uptimeEl = document.getElementById("dashboard-uptime-badge");
  if (uptimeEl) uptimeEl.textContent = `Uptime: ${systemInfo.uptime || "--"}`;
}

function renderHealthBanner(
  securityInfo: any,
  appUpdateInfo: any,
  triggerAppUpdate: () => void
): void {
  if (!securityInfo) return;

  const banner = document.getElementById("dashboard-health-banner");
  const iconEl = document.getElementById("dashboard-health-icon");
  const titleEl = document.getElementById("dashboard-health-title");
  const descEl = document.getElementById("dashboard-health-desc");
  if (!banner || !iconEl || !titleEl || !descEl) return;

  const { issues, issueList } = evaluateSecurityIssues(securityInfo);

  if (appUpdateInfo?.update_available) {
    banner.className = "card health-banner warning";
    iconEl.textContent = "🔔";
    titleEl.textContent = `SYSTEM STATUS: UPDATE VERFÜGBAR (v${appUpdateInfo.latest_version})`;
    descEl.textContent = `Eine neue Version des Admin Tools ist verfügbar. Klicken Sie auf "Update installieren" zum Herunterladen.`;

    ensureUpdateBtn(banner, triggerAppUpdate);
    return;
  }

  const updateBtn = document.getElementById("btn-run-app-update");
  if (updateBtn) updateBtn.style.display = "none";

  if (issues === 0) {
    banner.className = "card health-banner healthy";
    iconEl.textContent = "🛡️";
    titleEl.textContent = "SYSTEM STATUS: SICHER";
    descEl.textContent =
      "Alle Sicherheitsprüfungen sind im grünen Bereich. Keine sofortige Action erforderlich.";
  } else {
    banner.className = "card health-banner warning";
    iconEl.textContent = "⚠️";
    titleEl.textContent = `SYSTEM STATUS: ${issues} WARNUNG(EN)`;
    descEl.textContent = `Gefährdete Merkmale: ${issueList.join(", ")}. Bitte überprüfen.`;
  }
}

function evaluateSecurityIssues(securityInfo: any): { issues: number; issueList: string[] } {
  let issues = 0;
  const issueList: string[] = [];

  const hasActiveAv = securityInfo.antivirus?.some((av: any) => av.status === "Aktiv");
  if (!hasActiveAv) {
    issues++;
    issueList.push("Antivirus inaktiv/fehlt");
  }
  if (securityInfo.firewall !== "Aktiv") {
    issues++;
    issueList.push("Firewall deaktiviert");
  }
  if (!securityInfo.bitlocker?.includes("Geschützt")) {
    issues++;
    issueList.push(
      securityInfo.bitlocker?.includes("Admin")
        ? "Verschlüsselung unbekannt (Admin benötigt)"
        : "Verschlüsselung aus"
    );
  }
  if (!securityInfo.tpm?.ready) {
    issues++;
    issueList.push("TPM inaktiv/fehlt");
  }
  if (!securityInfo.secureboot) {
    issues++;
    issueList.push("Secure Boot aus");
  }
  if (securityInfo.blacklotus?.includes("Ungepatcht")) {
    issues++;
    issueList.push("UEFI anfällig");
  }

  return { issues, issueList };
}

function ensureUpdateBtn(banner: HTMLElement, triggerAppUpdate: () => void): void {
  let updateBtn = document.getElementById("btn-run-app-update") as HTMLButtonElement | null;
  if (!updateBtn) {
    updateBtn = document.createElement("button");
    updateBtn.id = "btn-run-app-update";
    updateBtn.className = "btn btn-accent btn-sm";
    updateBtn.style.cssText =
      "margin-left:15px; padding:6px 12px; font-size:12px; border-radius:6px; border:none; cursor:pointer; font-weight:600;";
    updateBtn.textContent = "Update installieren";
    updateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      triggerAppUpdate();
    });

    const healthRight = banner.querySelector(".health-right");
    if (healthRight) {
      const arrow = healthRight.querySelector(".health-go-arrow");
      if (arrow) {
        healthRight.insertBefore(updateBtn, arrow);
      } else {
        healthRight.appendChild(updateBtn);
      }
    }
  }
  updateBtn.style.display = "inline-flex";
}

function renderNetworkTelemetry(systemInfo: any, publicIpAddress: string): void {
  if (!systemInfo) return;

  const pubIpVal = document.getElementById("db-public-ip-val");
  if (pubIpVal) pubIpVal.textContent = publicIpAddress || "LADE...";

  const localIpVal = document.getElementById("db-local-ip-val");
  if (localIpVal) localIpVal.textContent = systemInfo.main_ip || "--";

  const gwVal = document.getElementById("db-gateway-val");
  if (gwVal) gwVal.textContent = systemInfo.gateway || "--";

  const dnsVal = document.getElementById("db-dns-val");
  if (dnsVal) dnsVal.textContent = systemInfo.dns_server || "--";

  renderDashboardProfiles(publicIpAddress);
}

function renderDiskTelemetry(systemInfo: any): void {
  if (!systemInfo || !Array.isArray(systemInfo.disks)) return;

  const diskC = systemInfo.disks.find((d: any) => d.drive === "C:") || systemInfo.disks[0];
  if (!diskC) return;

  const diskCValEl = document.getElementById("db-disk-c-val");
  const diskCBarEl = document.getElementById("db-disk-c-bar");
  if (diskCValEl) {
    diskCValEl.innerHTML = `${diskC.percent}<span class="stat-card-unit">%</span>`;
  }
  if (diskCBarEl) {
    let diskColor = "var(--success)";
    if (diskC.percent > 85) diskColor = "var(--error)";
    else if (diskC.percent > 70) diskColor = "var(--warning)";
    diskCBarEl.style.width = `${diskC.percent}%`;
    diskCBarEl.style.backgroundColor = diskColor;
  }
}

function renderSecurityBadges(securityInfo: any): void {
  if (!securityInfo) return;

  const avEl = document.getElementById("db-sec-av");
  if (avEl) {
    const hasAv = securityInfo.antivirus?.some((a: any) => a.status === "Aktiv");
    avEl.className = hasAv ? "status-badge success" : "status-badge warning";
    avEl.textContent = hasAv ? "Aktiv" : "Inaktiv";
  }

  const fwEl = document.getElementById("db-sec-fw");
  if (fwEl) {
    const hasFw = securityInfo.firewall === "Aktiv";
    fwEl.className = hasFw ? "status-badge success" : "status-badge danger";
    fwEl.textContent = securityInfo.firewall;
  }

  const blEl = document.getElementById("db-sec-bl");
  if (blEl) {
    if (securityInfo.bitlocker?.includes("Admin")) {
      blEl.className = "status-badge danger";
      blEl.textContent = "Admin-Rechte erforderlich";
    } else {
      const isBlProtected = securityInfo.bitlocker?.includes("Geschützt");
      blEl.className = isBlProtected ? "status-badge success" : "status-badge warning";
      blEl.textContent = isBlProtected ? "Geschützt" : "Ungeschützt";
    }
  }

  const tpmEl = document.getElementById("db-sec-tpm");
  if (tpmEl) {
    tpmEl.className = securityInfo.tpm?.ready ? "status-badge success" : "status-badge danger";
    tpmEl.textContent = securityInfo.tpm?.ready ? "Bereit" : "Inaktiv";
  }

  const sbEl = document.getElementById("db-sec-sb");
  if (sbEl) {
    sbEl.className = securityInfo.secureboot ? "status-badge success" : "status-badge danger";
    sbEl.textContent = securityInfo.secureboot ? "Aktiv" : "Aus";
  }
}
