/**
 * @file scannerExecution.ts - Subnet Scan Execution, Dropdown Population & Cache Management
 */

import { invoke } from "@tauri-apps/api/core";
import { getCIDRSubnet } from "../../utils/formatters";
import { parsePortList } from "./scanUtils";
import { getNetworkHostsMap, renderNetworkTable } from "./scannerTable";
import { showStatusMsg } from "../../utils/status";
import type { AdapterSnapshot } from "../../bindings/AdapterSnapshot";

interface SubnetOption {
  cidr: string;
  adapter: string;
  /** True when this network carries the machine's main IP. */
  active: boolean;
}

function toSubnetOption(
  ip: string,
  mask: string,
  adapter: string,
  mainIp: string
): SubnetOption | null {
  // APIPA means DHCP failed; offering 169.254.0.0/16 would start a 65k sweep.
  if (!ip || ip.startsWith("169.254.")) return null;
  const cidr = getCIDRSubnet(ip, mask);
  if (!cidr || cidr === "N/A") return null;
  return { cidr, adapter, active: ip === mainIp };
}

/** Fallback source: the cached system info (one IPv4 per adapter). */
export function collectSubnetsFromSystemInfo(systemInfo: any): SubnetOption[] {
  const mainIp = systemInfo?.main_ip || "";
  const adapters: any[] = Array.isArray(systemInfo?.adapters) ? systemInfo.adapters : [];
  return adapters
    .map((a) => toSubnetOption(a.ipv4, a.netmask, a.name, mainIp))
    .filter((o): o is SubnetOption => o !== null);
}

/**
 * Preferred source: the live adapter snapshot. It lists every IPv4 address of
 * every adapter with its own prefix, whereas the system info keeps one address
 * per adapter and is cached for 60 s, so a VPN, a second address or a network
 * that came up after start-up was missing from the list.
 */
export function collectSubnetsFromSnapshot(
  adapters: AdapterSnapshot[],
  mainIp: string
): SubnetOption[] {
  const options: SubnetOption[] = [];
  let gatewayCidr = "";
  for (const adapter of adapters) {
    const addresses = adapter.addresses?.length
      ? adapter.addresses
      : [{ ip: adapter.ip, netmask: adapter.netmask }];
    for (const addr of addresses) {
      const opt = toSubnetOption(addr.ip, addr.netmask, adapter.name, mainIp);
      if (!opt) continue;
      if (!gatewayCidr && adapter.gateway) gatewayCidr = opt.cidr;
      options.push(opt);
    }
  }
  // Before the system info has arrived there is no main IP yet; the network
  // with the default gateway is the one the user means in that case.
  if (!options.some((o) => o.active) && gatewayCidr) {
    for (const o of options) o.active = o.cidr === gatewayCidr;
  }
  return options;
}

function renderSubnetOptions(select: HTMLSelectElement, options: SubnetOption[]): void {
  const previous = select.value;
  select.innerHTML = '<option value="">Lokale Netze...</option>';

  const seen = new Set<string>();
  let activeSubnet = "";
  for (const option of options) {
    if (option.active && !activeSubnet) activeSubnet = option.cidr;
    if (seen.has(option.cidr)) continue;
    seen.add(option.cidr);
    const opt = document.createElement("option");
    opt.value = option.cidr;
    opt.textContent = `${option.cidr} (${option.adapter})`;
    select.appendChild(opt);
  }

  // A refresh must not throw away what the user picked.
  if (previous && seen.has(previous)) {
    select.value = previous;
  } else if (activeSubnet) {
    select.value = activeSubnet;
  }

  if (activeSubnet) {
    const input = document.getElementById("net-target-subnet") as HTMLInputElement | null;
    if (input && !input.value.trim()) {
      input.value = activeSubnet;
    }
  }
}

let subnetRefreshSeq = 0;

/**
 * Pauses before asking the adapter snapshot again. Right after a cold start
 * the first snapshot can fail while the system info is still loading too; the
 * dropdown then stayed empty until the user reopened the tab.
 */
export const SUBNET_RETRY_DELAYS_MS = [1500, 4000, 10000];

export function populateSubnetDropdown(systemInfoGetter?: () => any): void {
  const select = document.getElementById("net-local-subnets") as HTMLSelectElement | null;
  if (!select) return;

  const readSystemInfo = () => (systemInfoGetter ? systemInfoGetter() : null);
  renderSubnetOptions(select, collectSubnetsFromSystemInfo(readSystemInfo()));

  // System refresh and opening the view can overlap; only the newest call
  // may rewrite the list or keep retrying.
  const seq = ++subnetRefreshSeq;
  const hasNetworks = () => select.options.length > 1;

  const retry = (attempt: number) => {
    const delay = SUBNET_RETRY_DELAYS_MS[attempt];
    if (delay === undefined || seq !== subnetRefreshSeq) return;
    setTimeout(() => {
      if (seq !== subnetRefreshSeq) return;
      // The system info may have arrived in the meantime.
      if (!hasNetworks()) {
        renderSubnetOptions(select, collectSubnetsFromSystemInfo(readSystemInfo()));
      }
      loadSnapshot(attempt + 1);
    }, delay);
  };

  const loadSnapshot = (attempt: number) => {
    invoke<AdapterSnapshot[]>("get_network_snapshot")
      .then((adapters) => {
        if (seq !== subnetRefreshSeq) return;
        const fromSnapshot = Array.isArray(adapters)
          ? collectSubnetsFromSnapshot(adapters, readSystemInfo()?.main_ip || "")
          : [];
        if (fromSnapshot.length > 0) {
          renderSubnetOptions(select, fromSnapshot);
        } else if (!hasNetworks()) {
          retry(attempt);
        }
      })
      .catch(() => {
        // Whatever the system info offered stays; ask again only if that was nothing.
        if (!hasNetworks()) retry(attempt);
      });
  };

  loadSnapshot(0);
}

export function resetScannerButtons(): void {
  const startBtn = document.getElementById("net-scan-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("net-scan-stop-btn") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
}

export async function startNetworkScan(): Promise<void> {
  const subnetInput = document.getElementById("net-target-subnet") as HTMLInputElement | null;
  const subnet = subnetInput ? subnetInput.value.trim() : "";
  if (!subnet) {
    alert("Bitte ein Subnetz oder eine IP-Adresse eingeben.");
    return;
  }

  const portscanToggle = document.getElementById("net-portscan-toggle") as HTMLInputElement | null;
  const portscanEnabled = portscanToggle ? portscanToggle.checked : false;
  const portsInput =
    (document.getElementById("net-ports-list") as HTMLInputElement | null)?.value.trim() || "";
  const portList = parsePortList(portsInput);

  const startBtn = document.getElementById("net-scan-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("net-scan-stop-btn") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = false;

  const statusEl = document.getElementById("net-scan-status");
  if (statusEl) statusEl.textContent = "Scan initialisiert...";

  const fill = document.getElementById("net-progress-fill") as HTMLElement | null;
  if (fill) fill.style.width = "0%";

  const networkHostsMap = getNetworkHostsMap();
  for (const [ip, host] of networkHostsMap.entries()) {
    networkHostsMap.set(ip, { ...host, status: "Offline" });
  }
  renderNetworkTable();

  try {
    await invoke("start_network_scan", {
      target: subnet,
      scanPorts: portscanEnabled,
      customPorts: portList.join(","),
    });
  } catch (err) {
    console.error("Scanner failed to start:", err);
    alert(`Fehler beim Starten des Scanners: ${err}`);
    resetScannerButtons();
  }
}

export async function stopNetworkScan(): Promise<void> {
  const stopBtn = document.getElementById("net-scan-stop-btn") as HTMLButtonElement | null;
  if (stopBtn) stopBtn.disabled = true;

  const statusEl = document.getElementById("net-scan-status");
  if (statusEl) statusEl.textContent = "Abbruch angefordert...";

  try {
    await invoke("abort_network_scan");
  } catch (err) {
    console.error("Abort scan failed:", err);
  }
}

export async function clearScanCache(): Promise<void> {
  const btn = document.getElementById("net-btn-clear-cache") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    const span = btn.querySelector("span");
    if (span) span.textContent = "Leere Cache...";
  }

  const networkHostsMap = getNetworkHostsMap();
  try {
    await invoke("clear_mac_cache");
    networkHostsMap.clear();
    renderNetworkTable();

    const statusEl = document.getElementById("net-scan-status");
    if (statusEl) statusEl.textContent = "Cache und Scan-Ergebnisse erfolgreich geleert.";
    showStatusMsg("Cache und Scan-Ergebnisse erfolgreich geleert.");
  } catch (err) {
    console.error("Failed to clear MAC cache:", err);
    alert(`Fehler beim Leeren des Caches: ${err}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      const span = btn.querySelector("span");
      if (span) span.textContent = "Cache leeren";
    }
  }
}

export async function matchMacVendors(): Promise<void> {
  const networkHostsMap = getNetworkHostsMap();
  if (networkHostsMap.size === 0) {
    showStatusMsg("Kein Scan-Ergebnis vorhanden. Bitte zuerst einen Scan starten.");
    return;
  }

  const macs: string[] = [];
  for (const host of networkHostsMap.values()) {
    if (host.mac && host.mac !== "-" && !host.mac.toUpperCase().includes("N/A")) {
      macs.push(host.mac);
    }
  }

  if (macs.length === 0) {
    showStatusMsg("Keine MAC-Adressen im Scan-Ergebnis gefunden.");
    return;
  }

  const statusEl = document.getElementById("net-scan-status");
  if (statusEl)
    statusEl.textContent = `Hersteller-Abgleich für ${macs.length} MAC(s) läuft... (API-Abfrage)`;
  showStatusMsg("Hersteller werden über macvendors.com abgefragt...");

  try {
    const vendorMap = await invoke<Record<string, string>>("refresh_mac_vendors", { macs });

    let updatedCount = 0;
    for (const [mac, vendor] of Object.entries(vendorMap)) {
      if (!vendor) continue;
      for (const [ip, host] of networkHostsMap.entries()) {
        if (host.mac === mac && host.vendor !== vendor) {
          networkHostsMap.set(ip, { ...host, vendor });
          updatedCount++;
        }
      }
    }

    renderNetworkTable();
    if (statusEl)
      statusEl.textContent = `Hersteller-Abgleich abgeschlossen. ${updatedCount} Einträge aktualisiert.`;
    showStatusMsg(`✓ ${updatedCount} Hersteller aktualisiert.`);
  } catch (err) {
    const msg = `Hersteller-Abgleich fehlgeschlagen: ${err}`;
    if (statusEl) statusEl.textContent = msg;
    showStatusMsg(msg);
  }
}
