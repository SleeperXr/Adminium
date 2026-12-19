/**
 * @file wanControls.ts - WAN Internet Speedtest Controller (Ookla, Belwü, Tele2)
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  updateGaugeProgress,
  updateQualityStats,
  resetGaugeUIBeforeStart,
  setTemporaryButtonFeedback,
} from "./gaugeUtils";

let isSpeedtestRunning = false;

export function resetSpeedtestUI(): void {
  isSpeedtestRunning = false;
  const startBtn = document.getElementById("speed-btn-start") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("speed-btn-stop") as HTMLButtonElement | null;
  const serverSelect = document.getElementById("speed-select-server") as HTMLSelectElement | null;
  const sizeSelect = document.getElementById("speed-select-size") as HTMLSelectElement | null;

  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
  if (serverSelect) serverSelect.disabled = false;
  if (sizeSelect) sizeSelect.disabled = false;

  const gaugeCard = document.querySelector(".speed-gauge-card");
  if (gaugeCard) gaugeCard.classList.remove("active");
}

export async function loadSpeedtestPublicIp(): Promise<void> {
  const ipTextEl = document.getElementById("speed-public-ip");
  if (ipTextEl) ipTextEl.textContent = "Public IP: Lade...";
  try {
    const ip = (await invoke("get_public_ip")) as string;
    if (ipTextEl) ipTextEl.textContent = `Public IP: ${ip}`;
  } catch {
    if (ipTextEl) ipTextEl.textContent = "Public IP: N/A";
  }
}

export async function checkSpeedtestServerStatus(): Promise<void> {
  const serverSelect = document.getElementById("speed-select-server") as HTMLSelectElement | null;
  const statusEl = document.getElementById("speed-server-status");
  if (!serverSelect || !statusEl) return;
  const srv = serverSelect.value;

  statusEl.innerHTML = `<span class="status-indicator-dot offline" style="background-color: var(--warning); box-shadow: 0 0 8px var(--warning);"></span> Prüfe...`;

  try {
    const online = (await invoke("check_speedtest_server_status", { serverKey: srv })) as boolean;
    if (online) {
      statusEl.innerHTML = `<span class="status-indicator-dot online"></span> ${srv}: Online`;
    } else {
      statusEl.innerHTML = `<span class="status-indicator-dot offline"></span> ${srv}: Offline`;
    }
  } catch {
    statusEl.innerHTML = `<span class="status-indicator-dot offline"></span> ${srv}: Fehler`;
  }
}

async function handleStartSpeedtest(
  startBtn: HTMLButtonElement,
  stopBtn: HTMLButtonElement | null,
  serverSelect: HTMLSelectElement | null,
  sizeSelect: HTMLSelectElement | null
): Promise<void> {
  if (isSpeedtestRunning) return;
  isSpeedtestRunning = true;
  startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = false;
  if (serverSelect) serverSelect.disabled = true;
  if (sizeSelect) sizeSelect.disabled = true;

  resetGaugeUIBeforeStart();

  const logConsole = document.getElementById("speed-log-output");
  if (logConsole) logConsole.innerHTML = "";

  const gaugeCard = document.querySelector(".speed-gauge-card");
  if (gaugeCard) gaugeCard.classList.add("active");

  const server = serverSelect ? serverSelect.value : "";
  const size = sizeSelect ? sizeSelect.value : "";

  try {
    await invoke("start_speedtest", { sizeLabel: size, serverKey: server });
  } catch (err: any) {
    if (logConsole) {
      logConsole.innerHTML += `<span style="color:var(--error);">Fehler beim Starten des Tests: ${err}</span><br>`;
    }
    resetSpeedtestUI();
  }
}

export function bindInternetSpeedtestControls(): void {
  const startBtn = document.getElementById("speed-btn-start") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("speed-btn-stop") as HTMLButtonElement | null;
  const serverSelect = document.getElementById("speed-select-server") as HTMLSelectElement | null;
  const sizeSelect = document.getElementById("speed-select-size") as HTMLSelectElement | null;
  const sizeGroup = document.getElementById("speed-size-group") as HTMLElement | null;

  if (serverSelect) {
    serverSelect.addEventListener("change", () => {
      if (sizeGroup) {
        sizeGroup.style.display = serverSelect.value === "Ookla Speedtest" ? "none" : "block";
      }
      checkSpeedtestServerStatus();
    });
  }

  if (startBtn) {
    startBtn.addEventListener("click", () => {
      handleStartSpeedtest(startBtn, stopBtn, serverSelect, sizeSelect);
    });
  }

  if (stopBtn) {
    stopBtn.addEventListener("click", async () => {
      try {
        await invoke("abort_speedtest");
      } catch (err) {
        console.error(err);
      }
    });
  }

  const copyLogBtn = document.getElementById("speed-btn-copy-log");
  if (copyLogBtn) {
    copyLogBtn.addEventListener("click", () => {
      const logConsole = document.getElementById("speed-log-output");
      const text = logConsole ? logConsole.innerText : "";
      navigator.clipboard.writeText(text);
      setTemporaryButtonFeedback(copyLogBtn, "Kopiert!");
    });
  }

  const copyWanIpBtn = document.getElementById("speed-btn-copy-ip");
  if (copyWanIpBtn) {
    copyWanIpBtn.addEventListener("click", () => {
      const text = document.getElementById("speed-public-ip")?.textContent || "";
      const ip = text.replace("Public IP: ", "").trim();
      if (ip && ip !== "Lade..." && ip !== "N/A") {
        navigator.clipboard.writeText(ip);
        setTemporaryButtonFeedback(copyWanIpBtn, "Kopiert!");
      }
    });
  }
}

function handleSpeedtestFinished(payload: any): void {
  const gaugeStatus = document.getElementById("speed-gauge-status");
  const gaugeVal = document.getElementById("speed-gauge-val");
  const gaugeUnit = document.getElementById("speed-gauge-unit");
  const progressFill = document.getElementById("speed-progress-fill") as HTMLElement | null;

  if (payload.aborted) {
    if (gaugeStatus) gaugeStatus.textContent = "Abgebrochen";
    if (gaugeVal) gaugeVal.textContent = "Abbruch";
    if (progressFill) progressFill.style.width = "0%";
  } else if (payload.error) {
    if (gaugeStatus) gaugeStatus.textContent = "Fehler";
    if (gaugeVal) gaugeVal.textContent = "Fehler";
  } else {
    if (gaugeStatus) gaugeStatus.textContent = "Fertig";
    if (gaugeVal) gaugeVal.textContent = payload.download.toFixed(1);
    if (gaugeUnit) gaugeUnit.textContent = "Download-Ergebnis";
    if (progressFill) progressFill.style.width = "100%";

    updateQualityStats(payload);
  }

  resetSpeedtestUI();
  loadSpeedtestPublicIp();
  checkSpeedtestServerStatus();
}

export function bindInternetSpeedtestEvents(): void {
  listen("speedtest-log", (event: any) => {
    const consoleEl = document.getElementById("speed-log-output");
    if (consoleEl) {
      consoleEl.innerHTML += `${event.payload}<br>`;
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
  });

  listen("speedtest-progress", (event: any) => {
    updateGaugeProgress(event.payload as any);
  });

  listen("speedtest-quality", (event: any) => {
    updateQualityStats(event.payload as any);
  });

  listen("speedtest-finished", (event: any) => {
    handleSpeedtestFinished(event.payload as any);
  });
}
