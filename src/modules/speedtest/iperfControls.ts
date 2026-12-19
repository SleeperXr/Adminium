/**
 * @file iperfControls.ts - Local iPerf2 / iPerf3 Network Diagnostics Controller
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { IperfParams } from "./types";
import { setTemporaryButtonFeedback } from "./gaugeUtils";

let isIperfRunning = false;

export function extractIperfParams(doc: Document = document): IperfParams {
  const mode =
    (doc.querySelector('input[name="iperf-mode"]:checked') as HTMLInputElement | null)?.value ||
    "client";
  const version = (doc.getElementById("iperf-version") as HTMLSelectElement | null)?.value || "3";
  const host = (doc.getElementById("iperf-host") as HTMLInputElement | null)?.value || "";
  const port = (doc.getElementById("iperf-port") as HTMLInputElement | null)?.value || "5201";
  const protocol =
    (doc.querySelector('input[name="iperf-proto"]:checked') as HTMLInputElement | null)?.value ||
    "TCP";
  const duration = (doc.getElementById("iperf-duration") as HTMLInputElement | null)?.value || "10";
  const parallel = (doc.getElementById("iperf-parallel") as HTMLInputElement | null)?.value || "1";
  const buffer = (doc.getElementById("iperf-buffer") as HTMLSelectElement | null)?.value || "128K";
  const bandwidth =
    (doc.getElementById("iperf-bandwidth") as HTMLInputElement | null)?.value || "0";

  const reverse =
    (doc.getElementById("iperf-reverse") as HTMLInputElement | null)?.checked || false;
  const bidir =
    version === "3" &&
    ((doc.getElementById("iperf-bidir") as HTMLInputElement | null)?.checked || false);
  const jsonOut =
    version === "3" &&
    ((doc.getElementById("iperf-json") as HTMLInputElement | null)?.checked || false);
  const omit =
    version === "3"
      ? (doc.getElementById("iperf-omit") as HTMLInputElement | null)?.value || "0"
      : "0";

  return {
    mode,
    version,
    host,
    port,
    protocol,
    duration,
    parallel,
    buffer,
    bandwidth,
    reverse,
    bidir,
    jsonOut,
    omit,
  };
}

export function updateIperfVersionUI(version: string, doc: Document = document): void {
  const isV3 = version === "3";
  const bidirEl = doc.getElementById("iperf-bidir")?.closest("label") as HTMLElement | null;
  const jsonEl = doc.getElementById("iperf-json")?.closest("label") as HTMLElement | null;
  const omitEl = doc.getElementById("iperf-omit")?.closest(".control-group") as HTMLElement | null;
  if (bidirEl) bidirEl.style.display = isV3 ? "" : "none";
  if (jsonEl) jsonEl.style.display = isV3 ? "" : "none";
  if (omitEl) omitEl.style.display = isV3 ? "" : "none";
}

export async function checkIperfInstalled(): Promise<void> {
  try {
    const iperfVersion =
      (document.getElementById("iperf-version") as HTMLSelectElement | null)?.value || "3";
    const installed = await invoke<boolean>("check_iperf_installed", { version: iperfVersion });
    const banner = document.getElementById("iperf-missing-banner");
    if (!banner) return;

    if (installed) {
      banner.classList.add("hidden");
      return;
    }

    banner.classList.remove("hidden");
    const bannerText = document.getElementById("iperf-missing-text");
    const bannerLink = document.getElementById("iperf-missing-link") as HTMLAnchorElement | null;
    if (bannerText) {
      bannerText.textContent = `iperf${iperfVersion}.exe fehlt im tools/ Verzeichnis. Bitte laden Sie iPerf${iperfVersion} herunter und legen Sie es in den tools/ Ordner.`;
    }
    if (bannerLink) {
      bannerLink.textContent = `iPerf${iperfVersion} herunterladen`;
      bannerLink.href =
        iperfVersion === "2"
          ? "https://sourceforge.net/projects/iperf2/"
          : "https://iperf.fr/iperf-download.php";
    }
  } catch (err) {
    console.error("Fehler beim Prüfen der iPerf-Installation:", err);
  }
}

export function resetIperfUI(): void {
  isIperfRunning = false;
  const startBtn = document.getElementById("iperf-btn-start") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("iperf-btn-stop") as HTMLButtonElement | null;
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
}

async function handleStartIperf(
  iperfStartBtn: HTMLButtonElement,
  iperfStopBtn: HTMLButtonElement | null
): Promise<void> {
  if (isIperfRunning) return;
  isIperfRunning = true;
  iperfStartBtn.disabled = true;
  if (iperfStopBtn) iperfStopBtn.disabled = false;

  const consoleEl = document.getElementById("iperf-log-output");
  if (consoleEl) consoleEl.innerHTML = "";

  const params = extractIperfParams();

  if (params.mode === "client" && !params.host) {
    if (consoleEl) {
      consoleEl.innerHTML = `<span style="color:var(--error);">Fehler: Bitte eine Ziel-IP eingeben.</span><br>`;
    }
    resetIperfUI();
    return;
  }

  if (consoleEl) {
    consoleEl.innerHTML = `--- Starte iPerf${params.version} ${params.mode === "client" ? "Client zu " + params.host : "Server"} auf Port ${params.port} ---<br><br>`;
  }

  try {
    await invoke("start_iperf", { params });
  } catch (err: any) {
    if (consoleEl) {
      consoleEl.innerHTML += `<span style="color:var(--error);">Start fehlgeschlagen: ${err}</span><br>`;
    }
    resetIperfUI();
  }
}

export function bindIperfSpeedtestControls(): void {
  const iperfStartBtn = document.getElementById("iperf-btn-start") as HTMLButtonElement | null;
  const iperfStopBtn = document.getElementById("iperf-btn-stop") as HTMLButtonElement | null;
  const iperfModeInputs = document.querySelectorAll('input[name="iperf-mode"]');
  const iperfHostGroup = document.getElementById("iperf-host-group") as HTMLElement | null;

  iperfModeInputs.forEach((input) => {
    input.addEventListener("change", () => {
      const mode = (
        document.querySelector('input[name="iperf-mode"]:checked') as HTMLInputElement | null
      )?.value;
      if (iperfHostGroup) {
        iperfHostGroup.classList.toggle("hidden", mode === "server");
      }
    });
  });

  const iperfVersionSelect = document.getElementById("iperf-version") as HTMLSelectElement | null;
  if (iperfVersionSelect) {
    iperfVersionSelect.addEventListener("change", () => {
      checkIperfInstalled();
      updateIperfVersionUI(iperfVersionSelect.value);
    });
  }

  if (iperfStartBtn) {
    iperfStartBtn.addEventListener("click", () => {
      handleStartIperf(iperfStartBtn, iperfStopBtn);
    });
  }

  if (iperfStopBtn) {
    iperfStopBtn.addEventListener("click", async () => {
      try {
        await invoke("stop_iperf");
      } catch (err) {
        console.error(err);
      }
    });
  }

  const copyIperfBtn = document.getElementById("iperf-btn-copy-log");
  if (copyIperfBtn) {
    copyIperfBtn.addEventListener("click", () => {
      const consoleEl = document.getElementById("iperf-log-output");
      const text = consoleEl ? consoleEl.innerText : "";
      navigator.clipboard.writeText(text);
      setTemporaryButtonFeedback(copyIperfBtn, "Kopiert!");
    });
  }

  listen("iperf-line", (event: any) => {
    const consoleEl = document.getElementById("iperf-log-output");
    if (consoleEl) {
      consoleEl.innerHTML += `${event.payload}<br>`;
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
  });

  listen("iperf-finished", () => {
    const consoleEl = document.getElementById("iperf-log-output");
    if (consoleEl) {
      consoleEl.innerHTML += `<br>--- iPerf beendet ---<br>`;
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
    resetIperfUI();
  });
}
