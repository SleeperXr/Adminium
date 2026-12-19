/**
 * @file appUpdatesUI.ts - In-App Application Update Download & Installation Controller
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppUpdateInfo } from "../types";
import { showStatusMsg } from "../utils/status";

let appUpdateInfo: AppUpdateInfo | null = null;
let isDownloadingAppUpdate = false;
let appUpdateProgressListener: any = null;

export function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec === 0) return "0 B/s";
  const k = 1024;
  const sizes = ["B/s", "KB/s", "MB/s", "GB/s"];
  const i = Math.floor(Math.log(bytesPerSec) / Math.log(k));
  return `${parseFloat((bytesPerSec / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function getAppUpdateInfo(): AppUpdateInfo | null {
  return appUpdateInfo;
}

export async function checkForAppUpdatesSilent(onUpdateFound?: () => void): Promise<void> {
  try {
    appUpdateInfo = await invoke<AppUpdateInfo>("check_app_update");
    if (appUpdateInfo && appUpdateInfo.update_available) {
      if (onUpdateFound) onUpdateFound();
      showStatusMsg(`Software-Update v${appUpdateInfo.latest_version} verfügbar!`);
    }
  } catch (err) {
    console.error("Silent update check failed:", err);
  }
}

export async function triggerAppUpdate(): Promise<void> {
  if (!appUpdateInfo) return;

  const modal = document.getElementById("app-update-modal")!;
  const closeBtn = document.getElementById("app-update-modal-close")!;
  const newVerSpan = document.getElementById("app-update-modal-new-version")!;
  const changelogText = document.getElementById("app-update-changelog-text")!;
  const startDownloadBtn = document.getElementById("btn-start-app-download")!;

  const statusSection = document.getElementById("app-update-status-section")!;
  const progressSection = document.getElementById("app-update-progress-section")!;
  const choiceSection = document.getElementById("app-update-choice-section")!;

  statusSection.classList.remove("hidden");
  progressSection.classList.add("hidden");
  choiceSection.classList.add("hidden");
  closeBtn.style.display = "inline-flex";

  newVerSpan.textContent = `v${appUpdateInfo.latest_version}`;
  changelogText.textContent = appUpdateInfo.changelog || "Kein Changelog verfügbar.";

  modal.classList.remove("hidden");

  startDownloadBtn.onclick = async () => {
    await startAppDownload();
  };

  closeBtn.onclick = () => {
    if (!isDownloadingAppUpdate) {
      modal.classList.add("hidden");
    }
  };
}

export function setAppUpdateInfo(info: AppUpdateInfo | null): void {
  appUpdateInfo = info;
}

export function resetDownloadProgressUi(
  statusSection: HTMLElement,
  progressSection: HTMLElement,
  choiceSection: HTMLElement,
  progressText: HTMLElement,
  progressBar: HTMLElement,
  progressSpeed: HTMLElement
): void {
  statusSection.classList.add("hidden");
  progressSection.classList.remove("hidden");
  choiceSection.classList.add("hidden");

  progressText.textContent = "Verbindung wird hergestellt...";
  progressBar.style.width = "0%";
  progressBar.style.backgroundColor = "var(--accent)";
  progressSpeed.textContent = "0% (0.00 MB / 0.00 MB)";
}

export function bindUpdateChoiceButtons(oldExePath: string): void {
  const choiceABtn = document.getElementById("btn-app-update-choice-a");
  const choiceBBtn = document.getElementById("btn-app-update-choice-b");

  if (choiceABtn) {
    choiceABtn.onclick = async () => {
      try {
        await invoke("finalize_app_update", {
          oldExePath,
          launchNew: true,
          terminateOld: true,
        });
      } catch (err) {
        alert(`Fehler beim Finalisieren: ${err}`);
      }
    };
  }

  if (choiceBBtn) {
    choiceBBtn.onclick = async () => {
      try {
        await invoke("finalize_app_update", {
          oldExePath,
          launchNew: true,
          terminateOld: false,
        });
        document.getElementById("app-update-modal")?.classList.add("hidden");
      } catch (err) {
        alert(`Fehler beim Finalisieren: ${err}`);
      }
    };
  }
}

export function handleDownloadErrorUi(
  err: unknown,
  progressText: HTMLElement,
  progressBar: HTMLElement,
  closeBtn: HTMLElement
): void {
  progressText.textContent = `Fehler: ${err}`;
  progressBar.style.backgroundColor = "var(--error)";
  closeBtn.style.display = "inline-flex";
}

export async function startAppDownload(): Promise<void> {
  if (!appUpdateInfo) return;
  isDownloadingAppUpdate = true;

  const closeBtn = document.getElementById("app-update-modal-close")!;
  closeBtn.style.display = "none";

  const statusSection = document.getElementById("app-update-status-section")!;
  const progressSection = document.getElementById("app-update-progress-section")!;
  const choiceSection = document.getElementById("app-update-choice-section")!;
  const progressText = document.getElementById("app-update-progress-text")!;
  const progressBar = document.getElementById("app-update-progress-bar")!;
  const progressSpeed = document.getElementById("app-update-progress-speed")!;

  resetDownloadProgressUi(
    statusSection,
    progressSection,
    choiceSection,
    progressText,
    progressBar,
    progressSpeed
  );

  let lastTime = performance.now();
  let lastBytes = 0;

  if (appUpdateProgressListener) {
    appUpdateProgressListener();
  }

  appUpdateProgressListener = await listen<any>("app-update-progress", (event) => {
    const payload = event.payload;
    const now = performance.now();
    const dt = (now - lastTime) / 1000.0;

    let speedStr = "";
    if (dt >= 0.5) {
      const bytesDiff = payload.downloaded_bytes - lastBytes;
      const speed = bytesDiff / dt;
      speedStr = ` | Speed: ${formatSpeed(speed)}`;
      lastTime = now;
      lastBytes = payload.downloaded_bytes;
    }

    const downloadedMb = (payload.downloaded_bytes / (1024 * 1024)).toFixed(2);
    const totalMb = (payload.total_bytes / (1024 * 1024)).toFixed(2);
    const percentStr = payload.percent.toFixed(1);

    progressBar.style.width = `${payload.percent}%`;
    progressSpeed.textContent = `${percentStr}% (${downloadedMb} MB / ${totalMb} MB)${speedStr}`;
    progressText.textContent = `Lade Version ${appUpdateInfo!.latest_version} herunter...`;
  });

  try {
    const oldExePath = await invoke<string>("start_app_update", {
      filename: appUpdateInfo.filename,
      sha256: appUpdateInfo.sha256,
    });

    isDownloadingAppUpdate = false;
    if (appUpdateProgressListener) {
      appUpdateProgressListener();
      appUpdateProgressListener = null;
    }

    progressSection.classList.add("hidden");
    choiceSection.classList.remove("hidden");

    bindUpdateChoiceButtons(oldExePath);
  } catch (err) {
    isDownloadingAppUpdate = false;
    if (appUpdateProgressListener) {
      appUpdateProgressListener();
      appUpdateProgressListener = null;
    }
    handleDownloadErrorUi(err, progressText, progressBar, closeBtn);
  }
}
