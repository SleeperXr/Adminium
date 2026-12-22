/**
 * @file diagnostics.ts - Network Ping, Traceroute, nslookup, & DNS Security Diagnostics
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { LatencyGraph } from "../liveMonitor";

function refreshIcons() {
  createIcons({ icons });
}

export async function startPingDiagnostic(pingGraphInstance?: LatencyGraph | null): Promise<void> {
  const target = (document.getElementById("ping-target") as HTMLInputElement | null)?.value.trim();
  if (!target) return;

  const startBtn = document.getElementById("ping-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("ping-stop-btn") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = false;

  const logBody = document.getElementById("ping-output-text");
  if (logBody) logBody.innerHTML = `--- Starte Ping auf ${escapeHtml(target)} ---\n`;
  if (pingGraphInstance) pingGraphInstance.clear();

  const count =
    parseInt((document.getElementById("ping-count") as HTMLInputElement)?.value || "4", 10) || 4;
  const timeout =
    parseInt((document.getElementById("ping-timeout") as HTMLInputElement)?.value || "4000", 10) ||
    4000;
  const buffer =
    parseInt((document.getElementById("ping-buffer") as HTMLInputElement)?.value || "32", 10) || 32;
  const ttl = Math.min(
    255,
    Math.max(
      1,
      parseInt((document.getElementById("ping-ttl") as HTMLInputElement)?.value || "128", 10) || 128
    )
  );
  const isContinuous =
    (document.getElementById("ping-continuous") as HTMLInputElement)?.checked || false;
  const doResolve = (document.getElementById("ping-resolve") as HTMLInputElement)?.checked || false;

  const pingVer = (
    document.querySelector('input[name="ping-version"]:checked') as HTMLInputElement | null
  )?.value;
  const ipv4 = pingVer === "IPv4";
  const ipv6 = pingVer === "IPv6";

  try {
    await invoke("start_ping_tool", {
      params: {
        host: target,
        count: String(count),
        timeout: String(timeout),
        bufferSize: String(buffer),
        resolveNames: doResolve,
        continuous: isContinuous,
        ipv4,
        ipv6,
        ttl: String(ttl),
      },
    });
  } catch (err) {
    if (logBody) logBody.textContent += `Fehler beim Ausführen: ${err}\n`;
    resetPingButtons();
  }
}

export async function stopPingDiagnostic(): Promise<void> {
  try {
    await invoke("stop_ping_tool");
  } catch (err) {
    console.error("Stop ping error:", err);
  }
}

export function resetPingButtons(): void {
  const startBtn = document.getElementById("ping-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("ping-stop-btn") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
}

export async function startTracerouteDiagnostic(): Promise<void> {
  const target = (document.getElementById("trace-target") as HTMLInputElement | null)?.value.trim();
  if (!target) return;

  const startBtn = document.getElementById("trace-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("trace-stop-btn") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = false;

  const logBody = document.getElementById("trace-output-text");
  if (logBody)
    logBody.innerHTML = `--- Routenverfolgung zu ${escapeHtml(target)} wird gestartet (kann einige Minuten dauern) ---\n`;

  const hops = Math.min(
    255,
    Math.max(
      1,
      parseInt((document.getElementById("trace-hops") as HTMLInputElement)?.value || "30", 10) || 30
    )
  );
  const timeout =
    parseInt((document.getElementById("trace-timeout") as HTMLInputElement)?.value || "200", 10) ||
    200;
  const noResolve =
    (document.getElementById("trace-no-resolve") as HTMLInputElement)?.checked || false;

  const traceVer = (
    document.querySelector('input[name="trace-version"]:checked') as HTMLInputElement | null
  )?.value;
  const ipv4 = traceVer === "IPv4";
  const ipv6 = traceVer === "IPv6";

  try {
    await invoke("start_traceroute_tool", {
      params: {
        host: target,
        maxHops: String(hops),
        timeout: String(timeout),
        resolveNames: !noResolve,
        ipv4,
        ipv6,
      },
    });
  } catch (err) {
    if (logBody) logBody.textContent += `Fehler beim Ausführen: ${err}\n`;
    resetTraceButtons();
  }
}

export async function stopTracerouteDiagnostic(): Promise<void> {
  try {
    await invoke("stop_traceroute_tool");
  } catch (err) {
    console.error("Stop traceroute error:", err);
  }
}

export function resetTraceButtons(): void {
  const startBtn = document.getElementById("trace-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("trace-stop-btn") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
}

export async function startDnsLookupDiagnostic(): Promise<void> {
  const target = (document.getElementById("dns-target") as HTMLInputElement | null)?.value.trim();
  if (!target) return;

  const dnsServer =
    (document.getElementById("dns-server") as HTMLInputElement | null)?.value.trim() || null;
  const type = (document.getElementById("dns-type") as HTMLSelectElement | null)?.value || "A";
  const forceDoh =
    (document.getElementById("dns-force-doh") as HTMLInputElement | null)?.checked || false;

  const logBody = document.getElementById("dns-output-text");
  if (logBody) logBody.innerHTML = "nslookup läuft...\n";

  try {
    const res: any = await invoke("dns_lookup", {
      target,
      dnsServer,
      recordType: type,
      forceDoh,
    });
    if (logBody) logBody.textContent = res.raw_output || "Keine Rückmeldung.";
  } catch (err) {
    if (logBody) logBody.textContent = `Lookup fehlgeschlagen: ${err}`;
  }
}

export function resetDnsSecurityBadges(): void {
  ["spf", "dmarc", "dkim"].forEach((rec) => {
    const badge = document.getElementById(`dns-badge-${rec}`);
    if (badge) {
      badge.className = "status-badge info";
      badge.textContent = "Lade...";
    }
    const recordEl = document.getElementById(`dns-record-${rec}`);
    if (recordEl) recordEl.textContent = "Lade DNS TXT Record...";
    const warnEl = document.getElementById(`dns-warnings-${rec}`);
    if (warnEl) warnEl.innerHTML = "";
    const srvEl = document.getElementById(`dns-server-${rec}`);
    if (srvEl) srvEl.textContent = "";
  });
}

export function renderDnsSecurityRecord(rec: string, data: any): void {
  if (!data) return;

  const badge = document.getElementById(`dns-badge-${rec}`);
  const recordText = document.getElementById(`dns-record-${rec}`);
  const warningsDiv = document.getElementById(`dns-warnings-${rec}`);

  if (!data.valid) {
    if (badge) {
      badge.className = "status-badge danger";
      badge.textContent = "Inaktiv / Fehler";
    }
    if (recordText) recordText.textContent = data.error || "Kein Record gefunden.";
    return;
  }

  if (badge) {
    const hasWarnings = data.warnings && data.warnings.length > 0;
    badge.className = hasWarnings ? "status-badge warning" : "status-badge success";
    badge.textContent = hasWarnings ? "Warnung" : "Aktiv";
  }

  if (warningsDiv && data.warnings && data.warnings.length > 0) {
    warningsDiv.innerHTML = data.warnings
      .map(
        (w: string) => `
      <div class="dns-warning-item">
        <i data-lucide="alert-triangle" style="width:12px; height:12px;"></i>
        <span>${escapeHtml(w)}</span>
      </div>
    `
      )
      .join("");
  }
  if (recordText) recordText.textContent = data.record || "-";
}

export async function runDnsSecurityCheck(): Promise<void> {
  const domain =
    (document.getElementById("dns-sec-domain") as HTMLInputElement | null)?.value.trim() || "";
  const selector =
    (document.getElementById("dns-sec-selector") as HTMLInputElement | null)?.value.trim() || "";
  const dnsServer =
    (document.getElementById("dns-sec-server") as HTMLInputElement | null)?.value.trim() || null;
  const forceDoh =
    (document.getElementById("dns-sec-doh") as HTMLInputElement | null)?.checked || false;

  if (!domain) {
    alert("Bitte eine Domain (z.B. example.com) eingeben.");
    return;
  }

  const checkBtn = document.getElementById("dns-sec-check-btn") as HTMLButtonElement | null;
  if (checkBtn) {
    checkBtn.disabled = true;
    checkBtn.textContent = "Überprüfung läuft...";
  }

  resetDnsSecurityBadges();

  try {
    const report: any = await invoke("check_dns_security", {
      domain,
      dkimSelector: selector || null,
      dnsServer,
      forceDoh,
    });

    ["spf", "dmarc", "dkim"].forEach((rec) => {
      renderDnsSecurityRecord(rec, report[rec]);
    });
  } catch (err) {
    alert(`DNS-Sicherheitsprüfung fehlgeschlagen: ${err}`);
  } finally {
    if (checkBtn) {
      checkBtn.disabled = false;
      checkBtn.textContent = "Prüfen";
    }
    refreshIcons();
  }
}
