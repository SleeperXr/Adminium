/**
 * @file eventBindings.ts - Event Listener Bindings for Network Diagnostics & Scanner Controls
 */

import { LatencyGraph } from "../liveMonitor";
import { openIpProfileManager, ensureIpProfileListenersInitialized } from "./profileManager";
import {
  startNetworkScan,
  stopNetworkScan,
  clearScanCache,
  matchMacVendors,
} from "./subnetScanner";
import {
  startPingDiagnostic,
  stopPingDiagnostic,
  startTracerouteDiagnostic,
  stopTracerouteDiagnostic,
  startDnsLookupDiagnostic,
  runDnsSecurityCheck,
} from "./diagnostics";
import { showStatusMsg, rebuildSpfGeneratorText, rebuildDmarcGeneratorText } from "./ipcListeners";
import { bindWinMtrControls } from "./winmtr";
import { bindSmbTesterControls } from "./smbTester";
import { bindPrinterGuideControls } from "./printerSmbGuide";

export function setupSubTabSwitching(): void {
  const tabButtons = document.querySelectorAll("#network-view .sub-tab-btn");
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetPane = (btn as HTMLElement).dataset.subtab;

      const panes = document.querySelectorAll("#network-view .sub-pane");
      panes.forEach((pane) => pane.classList.add("hidden"));

      const activePane = document.getElementById(`net-pane-${targetPane}`);
      if (activePane) activePane.classList.remove("hidden");
    });
  });

  const diagButtons = document.querySelectorAll(".diag-tab-btn");
  diagButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      diagButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetPane = (btn as HTMLElement).dataset.diagtab;

      const panes = document.querySelectorAll(".diag-pane");
      panes.forEach((pane) => pane.classList.add("hidden"));

      const activePane = document.getElementById(`diag-pane-${targetPane}`);
      if (activePane) activePane.classList.remove("hidden");
    });
  });

  const genButtons = document.querySelectorAll(".gen-tab-btn");
  genButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      genButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetPane = (btn as HTMLElement).dataset.gentab;

      const panes = document.querySelectorAll(".gen-pane");
      panes.forEach((pane) => pane.classList.add("hidden"));

      const activePane = document.getElementById(`gen-pane-${targetPane}`);
      if (activePane) activePane.classList.remove("hidden");
    });
  });
}

export function bindNetworkScannerControls(systemInfoGetter?: () => any): void {
  const subnetSelect = document.getElementById("net-local-subnets") as HTMLSelectElement | null;
  subnetSelect?.addEventListener("change", () => {
    const val = subnetSelect.value;
    if (val) {
      const input = document.getElementById("net-target-subnet") as HTMLInputElement | null;
      if (input) input.value = val;
    }
  });

  document.getElementById("net-scan-start-btn")?.addEventListener("click", startNetworkScan);
  document.getElementById("net-scan-stop-btn")?.addEventListener("click", stopNetworkScan);
  document.getElementById("net-btn-vendor-match")?.addEventListener("click", matchMacVendors);
  document.getElementById("net-btn-clear-cache")?.addEventListener("click", clearScanCache);
  document
    .getElementById("net-btn-profiles")
    ?.addEventListener("click", () => openIpProfileManager(systemInfoGetter));

  ensureIpProfileListenersInitialized();
}

/** Scroll, threshold and spike controls above the ping graph. */
export function bindPingGraphControls(graph: LatencyGraph): void {
  const PAN_POINTS = 5;
  const onClick = (id: string, action: () => void) =>
    document.getElementById(id)?.addEventListener("click", action);

  onClick("ping-graph-pan-left", () => graph.pan(-PAN_POINTS));
  onClick("ping-graph-pan-right", () => graph.pan(PAN_POINTS));
  onClick("ping-graph-pan-reset", () => graph.scrollToLatest());
  onClick("ping-spike-prev", () => graph.jumpToSpike("prev"));
  onClick("ping-spike-next", () => graph.jumpToSpike("next"));

  const input = document.getElementById("ping-threshold-input") as HTMLInputElement | null;
  const readThreshold = (): number | null => {
    const value = Number(input?.value);
    return value > 0 ? value : null;
  };
  graph.onSpikesChanged = (count) => {
    for (const id of ["ping-spike-prev", "ping-spike-next"]) {
      const button = document.getElementById(id) as HTMLButtonElement | null;
      if (button) button.disabled = count === 0;
    }
    const label = document.getElementById("ping-spike-count");
    if (label) {
      label.textContent =
        readThreshold() === null ? "" : `${count} ${count === 1 ? "Spitze" : "Spitzen"}`;
    }
  };
  input?.addEventListener("input", () => graph.setThreshold(readThreshold()));
}

export function bindDiagnosticsControls(): LatencyGraph {
  const pingGraph = new LatencyGraph("ping-latency-canvas");
  bindPingGraphControls(pingGraph);

  document
    .getElementById("ping-start-btn")
    ?.addEventListener("click", () => startPingDiagnostic(pingGraph));
  document.getElementById("ping-stop-btn")?.addEventListener("click", stopPingDiagnostic);
  document.getElementById("trace-start-btn")?.addEventListener("click", startTracerouteDiagnostic);
  document.getElementById("trace-stop-btn")?.addEventListener("click", stopTracerouteDiagnostic);
  document.getElementById("dns-start-btn")?.addEventListener("click", startDnsLookupDiagnostic);

  document.getElementById("ping-copy-output")?.addEventListener("click", () => {
    const text = document.getElementById("ping-output-text")?.textContent || "";
    navigator.clipboard.writeText(text);
    showStatusMsg("Ping-Ausgabe in Zwischenablage kopiert!");
  });
  document.getElementById("trace-copy-output")?.addEventListener("click", () => {
    const text = document.getElementById("trace-output-text")?.textContent || "";
    navigator.clipboard.writeText(text);
    showStatusMsg("Traceroute-Ausgabe kopiert!");
  });
  document.getElementById("dns-copy-output")?.addEventListener("click", () => {
    const text = document.getElementById("dns-output-text")?.textContent || "";
    navigator.clipboard.writeText(text);
    showStatusMsg("nslookup-Ausgabe kopiert!");
  });

  return pingGraph;
}

export function bindDnsSecurityControls(): void {
  document.getElementById("dns-sec-check-btn")?.addEventListener("click", runDnsSecurityCheck);

  const spfGenInputs = [
    "gen-spf-a",
    "gen-spf-mx",
    "gen-spf-ptr",
    "gen-spf-ip4",
    "gen-spf-ip6",
    "gen-spf-include",
    "gen-spf-policy",
  ];
  spfGenInputs.forEach((id) => {
    document.getElementById(id)?.addEventListener("input", rebuildSpfGeneratorText);
    document.getElementById(id)?.addEventListener("change", rebuildSpfGeneratorText);
  });
  document.getElementById("gen-spf-copy")?.addEventListener("click", () => {
    const val = (document.getElementById("gen-spf-result") as HTMLInputElement).value;
    navigator.clipboard.writeText(val);
    showStatusMsg("SPF Record kopiert!");
  });

  const dmarcGenInputs = [
    "gen-dmarc-policy",
    "gen-dmarc-pct",
    "gen-dmarc-rua",
    "gen-dmarc-ruf",
    "gen-dmarc-sp",
  ];
  dmarcGenInputs.forEach((id) => {
    document.getElementById(id)?.addEventListener("input", rebuildDmarcGeneratorText);
    document.getElementById(id)?.addEventListener("change", rebuildDmarcGeneratorText);
  });
  document.getElementById("gen-dmarc-copy")?.addEventListener("click", () => {
    const val = (document.getElementById("gen-dmarc-result") as HTMLInputElement).value;
    navigator.clipboard.writeText(val);
    showStatusMsg("DMARC Record kopiert!");
  });
}

export { bindWinMtrControls, bindSmbTesterControls, bindPrinterGuideControls };
