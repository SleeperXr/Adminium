/**
 * @file ipcListeners.ts - Network IPC Event Listeners & Generator Text Helpers
 */

import { listen } from "@tauri-apps/api/event";
import { LatencyGraph } from "../liveMonitor";
import { buildSpfRecord, buildDmarcRecord } from "./dnsUtils";
import {
  renderNetworkTable,
  scheduleNetworkTableRender,
  resetScannerButtons,
  getNetworkHostsMap,
} from "./subnetScanner";
import { resetPingButtons, resetTraceButtons } from "./diagnostics";

export { showStatusMsg } from "../../utils/status";

export function rebuildSpfGeneratorText(): void {
  const params: any = {
    a: (document.getElementById("gen-spf-a") as HTMLInputElement | null)?.checked || false,
    mx: (document.getElementById("gen-spf-mx") as HTMLInputElement | null)?.checked || false,
    ptr: (document.getElementById("gen-spf-ptr") as HTMLInputElement | null)?.checked || false,
    ip4: (document.getElementById("gen-spf-ip4") as HTMLInputElement | null)?.value || "",
    ip6: (document.getElementById("gen-spf-ip6") as HTMLInputElement | null)?.value || "",
    include: (document.getElementById("gen-spf-include") as HTMLInputElement | null)?.value || "",
    policy:
      (document.getElementById("gen-spf-policy") as HTMLSelectElement | null)?.value || "~all",
  };
  const record = buildSpfRecord(params);
  const resultInput = document.getElementById("gen-spf-result") as HTMLInputElement | null;
  if (resultInput) resultInput.value = record;
}

export function rebuildDmarcGeneratorText(): void {
  const params: any = {
    policy:
      (document.getElementById("gen-dmarc-policy") as HTMLSelectElement | null)?.value || "none",
    pct: (document.getElementById("gen-dmarc-pct") as HTMLInputElement | null)?.value || "100",
    rua: (document.getElementById("gen-dmarc-rua") as HTMLInputElement | null)?.value || "",
    ruf: (document.getElementById("gen-dmarc-ruf") as HTMLInputElement | null)?.value || "",
    sp: (document.getElementById("gen-dmarc-sp") as HTMLSelectElement | null)?.value || "",
  };
  const record = buildDmarcRecord(params);
  const resultInput = document.getElementById("gen-dmarc-result") as HTMLInputElement | null;
  if (resultInput) resultInput.value = record;
}

export function setupNetworkIpcListeners(pingGraphInstance: LatencyGraph | null): void {
  const hostsMap = getNetworkHostsMap();

  listen<any>("network-scan-started", (event) => {
    const status = document.getElementById("net-scan-status");
    if (status) {
      status.textContent = `Scan gestartet (${event.payload?.total || 0} IPs)...`;
    }
  });

  listen<any>("network-scan-progress", (event) => {
    const data = event.payload || {};
    const percent = data.percent ?? data.progress ?? 0;
    const fill = document.getElementById("net-progress-fill") as HTMLElement | null;
    if (fill) fill.style.width = `${Math.min(100, Math.max(0, percent * 100))}%`;
    const status = document.getElementById("net-scan-status");
    if (status) {
      status.textContent =
        data.status || `Scanned ${data.scanned || 0}/${data.total || 0} (${data.current_ip || ""})`;
    }
  });

  listen<any>("network-scan-host", (event) => {
    const host = event.payload;
    if (host && host.ip) {
      hostsMap.set(host.ip, host);
      scheduleNetworkTableRender();
    }
  });

  listen<any>("network-scan-finished", (event) => {
    try {
      const payload = event.payload;
      const hosts: any[] = Array.isArray(payload)
        ? payload
        : payload && Array.isArray(payload.hosts)
          ? payload.hosts
          : [];

      hosts.forEach((h: any) => {
        if (h && h.ip) {
          hostsMap.set(h.ip, h);
        }
      });
      renderNetworkTable();

      const fill = document.getElementById("net-progress-fill") as HTMLElement | null;
      if (fill) fill.style.width = "100%";

      const status = document.getElementById("net-scan-status");
      if (status) {
        if (payload && payload.aborted) {
          status.textContent = "Scan abgebrochen.";
        } else if (payload && payload.error) {
          status.textContent = `Scan Fehler: ${payload.error}`;
        } else {
          status.textContent = `Scan abgeschlossen (${hostsMap.size} Hosts online / in Tabelle).`;
        }
      }
    } catch (err) {
      console.error("Error handling network-scan-finished:", err);
    } finally {
      resetScannerButtons();
    }
  });

  listen<string>("network-scan-failed", (event) => {
    alert(`Scan fehlgeschlagen: ${event.payload}`);
    const status = document.getElementById("net-scan-status");
    if (status) {
      status.textContent = `Scan fehlgeschlagen: ${event.payload}`;
    }
    resetScannerButtons();
  });

  listen<string>("ping-line", (event) => {
    const line = event.payload;
    const consoleText = document.getElementById("ping-output-text");
    if (consoleText) {
      consoleText.textContent += `${line}\n`;
      consoleText.scrollTop = consoleText.scrollHeight;
    }

    const match = line.match(/(?:[Zz]eit|[Tt]ime)\s*(?:=|<=|<)\s*(\d+)ms/);
    if (match) {
      const ms = parseInt(match[1], 10);
      if (pingGraphInstance) pingGraphInstance.addSample(ms);
    } else if (
      line.toLowerCase().includes("zeitüberschreitung") ||
      line.toLowerCase().includes("timed out") ||
      line.toLowerCase().includes("timeout")
    ) {
      if (pingGraphInstance) pingGraphInstance.addSample(null);
    }
  });

  listen<any>("ping-finished", () => {
    resetPingButtons();
  });

  listen<string>("traceroute-line", (event) => {
    const line = event.payload;
    const consoleText = document.getElementById("trace-output-text");
    if (consoleText) {
      consoleText.textContent += `${line}\n`;
      consoleText.scrollTop = consoleText.scrollHeight;
    }
  });

  listen<any>("traceroute-finished", () => {
    resetTraceButtons();
  });
}
