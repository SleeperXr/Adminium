/**
 * @file winmtr.ts - WinMTR Multi-Hop Traceroute & Ping Diagnostic Controller
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";

export interface MtrHopState {
  hop: number;
  host: string;
  ip: string;
  loss_pct: number;
  sent: number;
  recv: number;
  best_ms: number;
  avrg_ms: number;
  worst_ms: number;
  last_ms: number;
}

let activeHops: MtrHopState[] = [];
let isWinMtrRunning = false;
let unlistenUpdate: UnlistenFn | null = null;
let unlistenFinished: UnlistenFn | null = null;
let unlistenError: UnlistenFn | null = null;

export function getActiveHops(): MtrHopState[] {
  return [...activeHops];
}

export function setActiveHopsForTest(hops: MtrHopState[]): void {
  activeHops = [...hops];
}

export function isMtrRunning(): boolean {
  return isWinMtrRunning;
}

export function formatLossBadge(lossPct: number): string {
  const rounded = Math.round(lossPct * 10) / 10;
  if (rounded === 0) {
    return `<span class="badge-mtr badge-mtr-good">0%</span>`;
  } else if (rounded <= 5) {
    return `<span class="badge-mtr badge-mtr-warn">${rounded}%</span>`;
  } else {
    return `<span class="badge-mtr badge-mtr-danger">${rounded}%</span>`;
  }
}

export function formatMtrAsciiExport(hops: MtrHopState[], target: string): string {
  const dateStr = new Date().toLocaleString("de-DE");
  const lines: string[] = [];
  lines.push(
    "|------------------------------------------------------------------------------------------|"
  );
  lines.push(`| WinMTR Statistics for: ${target.padEnd(46)} Date: ${dateStr.padEnd(16)} |`);
  lines.push(
    "|------------------------------------------------|------|------|------|------|------|------|"
  );
  lines.push(
    "| Hostname / IP                                 | Loss%| Sent | Recv | Best | Avrg | Wrst | Last |"
  );
  lines.push(
    "|------------------------------------------------|------|------|------|------|------|------|"
  );

  for (const h of hops) {
    const hostDisplay = h.host && h.host !== h.ip ? `${h.host} (${h.ip})` : h.ip || "???";
    const hostTrunc = hostDisplay.length > 46 ? hostDisplay.substring(0, 43) + "..." : hostDisplay;
    const lossStr = `${Math.round(h.loss_pct)}%`.padStart(4);
    const sentStr = String(h.sent).padStart(5);
    const recvStr = String(h.recv).padStart(5);
    const bestStr = `${Math.round(h.best_ms)}ms`.padStart(5);
    const avrgStr = `${Math.round(h.avrg_ms)}ms`.padStart(5);
    const worstStr = `${Math.round(h.worst_ms)}ms`.padStart(5);
    const lastStr = `${Math.round(h.last_ms)}ms`.padStart(5);

    lines.push(
      `| ${h.hop.toString().padStart(2)} ${hostTrunc.padEnd(44)} | ${lossStr} | ${sentStr} | ${recvStr} | ${bestStr} | ${avrgStr} | ${worstStr} | ${lastStr} |`
    );
  }

  lines.push(
    "|________________________________________________|______|______|______|______|______|______|"
  );
  return lines.join("\n");
}

export function formatMtrCsvExport(hops: MtrHopState[]): string {
  const lines = ["Hop;Hostname;IP;LossPct;Sent;Recv;BestMs;AvrgMs;WorstMs;LastMs"];
  for (const h of hops) {
    lines.push(
      `${h.hop};"${h.host.replace(/"/g, '""')}";${h.ip};${h.loss_pct.toFixed(1)};${h.sent};${h.recv};${h.best_ms.toFixed(1)};${h.avrg_ms.toFixed(1)};${h.worst_ms.toFixed(1)};${h.last_ms.toFixed(1)}`
    );
  }
  return lines.join("\n");
}

export function renderWinMtrTable(hops: MtrHopState[]): void {
  const tbody = document.getElementById("winmtr-table-body");
  if (!tbody) return;

  if (!hops || hops.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state"><p>Keine Hop-Daten vorhanden. Ziel eingeben und Start drücken.</p></td></tr>`;
    return;
  }

  // Remove empty-state if present
  const emptyEl = tbody.querySelector(".empty-state");
  if (emptyEl) {
    tbody.innerHTML = "";
  }

  hops.forEach((h) => {
    const bestText = h.recv > 0 ? `${h.best_ms.toFixed(1)} ms` : "-";
    const avrgText = h.recv > 0 ? `${h.avrg_ms.toFixed(1)} ms` : "-";
    const worstText = h.recv > 0 ? `${h.worst_ms.toFixed(1)} ms` : "-";
    const lastText = h.recv > 0 ? `${h.last_ms.toFixed(1)} ms` : "-";

    const hostDisplay = h.host || h.ip || "???";
    const ipDisplay = h.ip && h.ip !== "???" ? h.ip : "-";

    let row = document.getElementById(`mtr-row-${h.hop}`);
    if (!row) {
      row = document.createElement("tr");
      row.id = `mtr-row-${h.hop}`;
      row.innerHTML = `
        <td style="font-weight:700; width: 45px; text-align: center;">${h.hop}</td>
        <td class="font-mono" style="width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" id="mtr-host-${h.hop}" title="${escapeHtml(hostDisplay)}">
          <strong>${escapeHtml(hostDisplay)}</strong>
        </td>
        <td class="font-mono" style="width: 125px;" id="mtr-ip-${h.hop}">${escapeHtml(ipDisplay)}</td>
        <td style="width: 70px; text-align: right;" id="mtr-loss-${h.hop}">${formatLossBadge(h.loss_pct)}</td>
        <td style="width: 55px; text-align: right;" id="mtr-sent-${h.hop}">${h.sent}</td>
        <td style="width: 55px; text-align: right;" id="mtr-recv-${h.hop}">${h.recv}</td>
        <td style="width: 65px; text-align: right; color: var(--text-secondary);" id="mtr-best-${h.hop}">${bestText}</td>
        <td style="width: 65px; text-align: right; font-weight: 600;" id="mtr-avrg-${h.hop}">${avrgText}</td>
        <td style="width: 65px; text-align: right; color: var(--text-secondary);" id="mtr-worst-${h.hop}">${worstText}</td>
        <td style="width: 65px; text-align: right; color: var(--accent); font-weight: 700;" id="mtr-last-${h.hop}">${lastText}</td>
      `;
      tbody.appendChild(row);
    } else {
      const hostEl = document.getElementById(`mtr-host-${h.hop}`);
      if (hostEl && hostEl.title !== hostDisplay) {
        hostEl.title = hostDisplay;
        hostEl.innerHTML = `<strong>${escapeHtml(hostDisplay)}</strong>`;
      }
      const ipEl = document.getElementById(`mtr-ip-${h.hop}`);
      if (ipEl && ipEl.textContent !== ipDisplay) {
        ipEl.textContent = ipDisplay;
      }
      const lossEl = document.getElementById(`mtr-loss-${h.hop}`);
      if (lossEl) {
        lossEl.innerHTML = formatLossBadge(h.loss_pct);
      }
      const sentEl = document.getElementById(`mtr-sent-${h.hop}`);
      if (sentEl) sentEl.textContent = String(h.sent);
      const recvEl = document.getElementById(`mtr-recv-${h.hop}`);
      if (recvEl) recvEl.textContent = String(h.recv);
      const bestEl = document.getElementById(`mtr-best-${h.hop}`);
      if (bestEl) bestEl.textContent = bestText;
      const avrgEl = document.getElementById(`mtr-avrg-${h.hop}`);
      if (avrgEl) avrgEl.textContent = avrgText;
      const worstEl = document.getElementById(`mtr-worst-${h.hop}`);
      if (worstEl) worstEl.textContent = worstText;
      const lastEl = document.getElementById(`mtr-last-${h.hop}`);
      if (lastEl) lastEl.textContent = lastText;
    }
  });

  // Remove rows beyond current hop count
  const allRows = tbody.querySelectorAll("tr[id^='mtr-row-']");
  allRows.forEach((r) => {
    const hopNum = parseInt(r.id.replace("mtr-row-", ""), 10);
    if (hopNum > hops.length) {
      r.remove();
    }
  });
}

export async function startWinMtr(): Promise<void> {
  const targetInput = document.getElementById("winmtr-target") as HTMLInputElement | null;
  const target = targetInput?.value.trim() || "";
  if (!target) {
    alert("Bitte eine Zieladresse oder Domain eingeben (z.B. google.com oder 1.1.1.1).");
    return;
  }

  const interval = parseInt(
    (document.getElementById("winmtr-interval") as HTMLInputElement | null)?.value || "1000",
    10
  );
  const maxHops = parseInt(
    (document.getElementById("winmtr-max-hops") as HTMLInputElement | null)?.value || "30",
    10
  );
  const resolveNames =
    (document.getElementById("winmtr-resolve-dns") as HTMLInputElement | null)?.checked ?? true;

  const startBtn = document.getElementById("winmtr-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("winmtr-stop-btn") as HTMLButtonElement | null;
  const statusSpan = document.getElementById("winmtr-status-text");

  if (startBtn) startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = false;
  if (statusSpan) statusSpan.textContent = `WinMTR läuft zu ${target}...`;

  isWinMtrRunning = true;
  activeHops = [];
  renderWinMtrTable([]);

  try {
    await invoke("start_winmtr", {
      params: {
        host: target,
        intervalMs: interval,
        maxHops,
        resolveNames,
      },
    });
  } catch (err) {
    if (statusSpan) statusSpan.textContent = `Fehler beim Starten: ${err}`;
    alert(`WinMTR Fehler: ${err}`);
    resetWinMtrButtons();
  }
}

export async function stopWinMtr(): Promise<void> {
  try {
    await invoke("stop_winmtr");
  } catch (err) {
    console.error("Stop WinMTR error:", err);
  } finally {
    resetWinMtrButtons();
  }
}

export async function resetWinMtr(): Promise<void> {
  try {
    await invoke("reset_winmtr");
  } catch (err) {
    console.error("Reset WinMTR error:", err);
  } finally {
    activeHops = [];
    renderWinMtrTable([]);
    resetWinMtrButtons();
    const statusSpan = document.getElementById("winmtr-status-text");
    if (statusSpan) statusSpan.textContent = "Bereit.";
  }
}

export function resetWinMtrButtons(): void {
  isWinMtrRunning = false;
  const startBtn = document.getElementById("winmtr-start-btn") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("winmtr-stop-btn") as HTMLButtonElement | null;
  const statusSpan = document.getElementById("winmtr-status-text");

  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
  if (statusSpan && statusSpan.textContent?.includes("läuft")) {
    statusSpan.textContent = "Angehalten.";
  }
}

export function copyWinMtrToClipboard(): void {
  const target =
    (document.getElementById("winmtr-target") as HTMLInputElement | null)?.value || "Ziel";
  const ascii = formatMtrAsciiExport(activeHops, target);
  navigator.clipboard.writeText(ascii);
  const statusSpan = document.getElementById("winmtr-status-text");
  if (statusSpan) {
    const old = statusSpan.textContent;
    statusSpan.textContent = "✓ WinMTR-Statistik als Text kopiert!";
    setTimeout(() => {
      if (statusSpan) statusSpan.textContent = old;
    }, 2500);
  }
}

export function exportWinMtrCsv(): void {
  const csv = formatMtrCsvExport(activeHops);
  const target =
    (document.getElementById("winmtr-target") as HTMLInputElement | null)?.value || "target";
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `winmtr_${target.replace(/[^a-zA-Z0-9]/g, "_")}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function setupWinMtrIpc(): Promise<void> {
  if (unlistenUpdate) unlistenUpdate();
  if (unlistenFinished) unlistenFinished();
  if (unlistenError) unlistenError();

  unlistenUpdate = await listen<MtrHopState[]>("winmtr-update", (event) => {
    activeHops = event.payload;
    renderWinMtrTable(activeHops);
  });

  unlistenFinished = await listen("winmtr-finished", () => {
    resetWinMtrButtons();
  });

  unlistenError = await listen<string>("winmtr-error", (event) => {
    resetWinMtrButtons();
    const statusSpan = document.getElementById("winmtr-status-text");
    if (statusSpan) statusSpan.textContent = `Fehler: ${event.payload}`;
    alert(`WinMTR Fehler: ${event.payload}`);
  });
}

export function setupWinMtrInfoPopover(): void {
  const wrapper = document.querySelector(".winmtr-info-wrapper");
  const btn = document.getElementById("winmtr-info-btn");
  const popover = document.getElementById("winmtr-info-popover");
  if (!wrapper || !btn || !popover) return;

  let isPinned = false;

  const show = () => {
    popover.classList.remove("hidden");
  };
  const hide = () => {
    if (!isPinned) popover.classList.add("hidden");
  };

  wrapper.addEventListener("mouseenter", show);
  wrapper.addEventListener("mouseleave", hide);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    isPinned = !isPinned;
    if (isPinned) {
      show();
    } else {
      hide();
    }
  });

  document.addEventListener("click", (e) => {
    if (isPinned && !wrapper.contains(e.target as Node)) {
      isPinned = false;
      popover.classList.add("hidden");
    }
  });
}

export function bindWinMtrControls(): void {
  document.getElementById("winmtr-start-btn")?.addEventListener("click", startWinMtr);
  document.getElementById("winmtr-stop-btn")?.addEventListener("click", stopWinMtr);
  document.getElementById("winmtr-reset-btn")?.addEventListener("click", resetWinMtr);
  document.getElementById("winmtr-copy-btn")?.addEventListener("click", copyWinMtrToClipboard);
  document.getElementById("winmtr-csv-btn")?.addEventListener("click", exportWinMtrCsv);

  setupWinMtrInfoPopover();
  setupWinMtrIpc().catch((e) => console.error("WinMTR IPC error:", e));
}
