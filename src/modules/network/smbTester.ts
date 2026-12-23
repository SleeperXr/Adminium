/**
 * @file smbTester.ts - SMB Share Connection & Permission Testing Controller
 */

import { escapeHtml } from "../../utils/html";
import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../../utils/errors";

import type { SmbTestResult } from "../../bindings/SmbTestResult";

export type { SmbTestResult };

let activeSmbRunId = 0;

function getSmbBadgeState(
  res: SmbTestResult,
  isGuestFallback: boolean
): { className: string; text: string } {
  if (res.success) {
    return { className: "status-badge success", text: "Erfolgreich" };
  }
  if (isGuestFallback) {
    return { className: "status-badge warning", text: "Gastzugriff (User unbekannt)" };
  }
  if (res.auth_success && res.read_success && !res.write_success) {
    return { className: "status-badge warning", text: "Nur Leserecht" };
  }
  return { className: "status-badge danger", text: "Fehlgeschlagen" };
}

function formatAuthStatusHtml(res: SmbTestResult, isGuestFallback: boolean): string {
  if (res.auth_success) {
    return `<span style="color:#34d399;">✓ Authentifiziert</span>`;
  }
  if (isGuestFallback) {
    return `<span style="color:#fbbf24;">⚠ Auf Gast umgeleitet (User existiert nicht)</span>`;
  }
  return `<span style="color:#f87171;">✗ Abgewiesen ${res.error_code ? `(${escapeHtml(res.error_code)})` : ""}</span>`;
}

function formatReadStatusHtml(res: SmbTestResult, isGuestFallback: boolean): string {
  if (res.read_success && isGuestFallback) {
    return `<span style="color:#34d399;">✓ Lesen möglich (als Gast)</span>`;
  }
  if (res.read_success) {
    return `<span style="color:#34d399;">✓ Lesen möglich</span>`;
  }
  return `<span style="color:#f87171;">✗ Nicht lesbar</span>`;
}

function formatWriteStatusHtml(res: SmbTestResult, isGuestFallback: boolean): string {
  if (res.write_success && isGuestFallback) {
    return `<span style="color:#34d399;">✓ Schreibtest möglich (als Gast)</span>`;
  }
  if (res.write_success) {
    return `<span style="color:#34d399;">✓ Schreibtest erfolgreich</span>`;
  }
  return `<span style="color:#f87171;">✗ Schreibzugriff verweigert</span>`;
}

function renderSmbTroubleshooting(troubleshooting: string[] | undefined): void {
  const troubleContainer = document.getElementById("smb-res-trouble-card");
  const troubleList = document.getElementById("smb-res-trouble-list");
  if (!troubleContainer || !troubleList) return;

  if (troubleshooting && troubleshooting.length > 0) {
    troubleContainer.classList.remove("hidden");
    troubleList.innerHTML = troubleshooting
      .map((tip) => `<li style="margin-bottom: 4px;">${escapeHtml(tip)}</li>`)
      .join("");
  } else {
    troubleContainer.classList.add("hidden");
    troubleList.innerHTML = "";
  }
}

export function renderSmbResult(res: SmbTestResult): void {
  const resultCard = document.getElementById("smb-result-container");
  if (resultCard) resultCard.classList.remove("hidden");

  const badge = document.getElementById("smb-res-badge");
  const isGuestFallback = res.error_code?.includes("GUEST_FALLBACK") || false;

  if (badge) {
    const badgeState = getSmbBadgeState(res, isGuestFallback);
    badge.className = badgeState.className;
    badge.textContent = badgeState.text;
  }

  const msgEl = document.getElementById("smb-res-message");
  if (msgEl) {
    msgEl.textContent = res.message;
  }

  const p445El = document.getElementById("smb-res-port445");
  if (p445El) {
    p445El.innerHTML = res.port_445_open
      ? `<span style="color:#34d399;">✓ Offen (${res.port_445_latency_ms || 1} ms)</span>`
      : `<span style="color:#f87171;">✗ Nicht erreichbar / blockiert</span>`;
  }

  const p139El = document.getElementById("smb-res-port139");
  if (p139El) {
    p139El.innerHTML = res.port_139_open
      ? `<span style="color:#34d399;">✓ Offen</span>`
      : `<span style="color:var(--text-secondary);">Geschlossen (optional)</span>`;
  }

  const authEl = document.getElementById("smb-res-auth");
  if (authEl) {
    authEl.innerHTML = formatAuthStatusHtml(res, isGuestFallback);
  }

  const readEl = document.getElementById("smb-res-read");
  if (readEl) {
    readEl.innerHTML = formatReadStatusHtml(res, isGuestFallback);
  }

  const writeEl = document.getElementById("smb-res-write");
  if (writeEl) {
    writeEl.innerHTML = formatWriteStatusHtml(res, isGuestFallback);
  }

  renderSmbTroubleshooting(res.troubleshooting);
}

export function cancelSmbDiagnostic(): void {
  activeSmbRunId++;

  const btn = document.getElementById("smb-btn-test") as HTMLButtonElement | null;
  const cancelBtn = document.getElementById("smb-btn-cancel") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="play"></i><span>Freigabe testen</span>`;
  }
  if (cancelBtn) {
    cancelBtn.classList.add("hidden");
  }

  const badge = document.getElementById("smb-res-badge");
  if (badge) {
    badge.className = "status-badge warning";
    badge.textContent = "Abgebrochen";
  }
  const msgEl = document.getElementById("smb-res-message");
  if (msgEl) {
    msgEl.textContent = "SMB-Verbindungstest wurde vom Benutzer abgebrochen.";
  }
  (window as unknown as { lucide?: { createIcons: () => void } }).lucide?.createIcons?.();
}

function renderSmbPendingState(uncPath: string): void {
  const resultCard = document.getElementById("smb-result-container");
  if (resultCard) resultCard.classList.remove("hidden");

  const badge = document.getElementById("smb-res-badge");
  if (badge) {
    badge.className = "status-badge info";
    badge.textContent = "Test läuft...";
  }

  const msgEl = document.getElementById("smb-res-message");
  if (msgEl) {
    msgEl.textContent = `Verbindung zu '${uncPath}' wird geprüft...`;
  }

  const pendingHtml = `<span style="color:var(--text-secondary);">⏳ Prüfe...</span>`;
  const pendingIds = [
    "smb-res-port445",
    "smb-res-port139",
    "smb-res-auth",
    "smb-res-read",
    "smb-res-write",
  ];
  for (const id of pendingIds) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = pendingHtml;
  }

  const troubleContainer = document.getElementById("smb-res-trouble-card");
  if (troubleContainer) troubleContainer.classList.add("hidden");
}

export async function runSmbDiagnostic(): Promise<void> {
  const uncInput = document.getElementById("smb-input-unc") as HTMLInputElement | null;
  const uncPath = uncInput?.value.trim() || "";

  if (!uncPath) {
    alert("Bitte einen SMB/UNC-Pfad eingeben (z.B. \\\\192.168.1.100\\Scans).");
    return;
  }

  const user =
    (document.getElementById("smb-input-user") as HTMLInputElement | null)?.value.trim() || null;
  const pass =
    (document.getElementById("smb-input-pass") as HTMLInputElement | null)?.value || null;
  const dom =
    (document.getElementById("smb-input-domain") as HTMLInputElement | null)?.value.trim() || null;

  const currentRunId = ++activeSmbRunId;

  const btn = document.getElementById("smb-btn-test") as HTMLButtonElement | null;
  const cancelBtn = document.getElementById("smb-btn-cancel") as HTMLButtonElement | null;

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span>⏳ Teste SMB...</span>`;
  }
  if (cancelBtn) {
    cancelBtn.classList.remove("hidden");
  }

  renderSmbPendingState(uncPath);

  try {
    const res = await invoke<SmbTestResult>("test_network_smb_share", {
      params: {
        uncPath,
        username: user,
        password: pass,
        domain: dom,
      },
    });

    if (currentRunId !== activeSmbRunId) {
      // Discard cancelled test
      return;
    }

    renderSmbResult(res);
  } catch (err) {
    if (currentRunId === activeSmbRunId) {
      alert(`Fehler beim SMB-Verbindungstest:\n${errorMessage(err)}`);
    }
  } finally {
    if (currentRunId === activeSmbRunId) {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `<i data-lucide="play"></i><span>Freigabe testen</span>`;
      }
      if (cancelBtn) {
        cancelBtn.classList.add("hidden");
      }
      (window as unknown as { lucide?: { createIcons: () => void } }).lucide?.createIcons?.();
    }
  }
}

export function bindSmbTesterControls(): void {
  document.getElementById("smb-btn-test")?.addEventListener("click", runSmbDiagnostic);
  document.getElementById("smb-btn-cancel")?.addEventListener("click", cancelSmbDiagnostic);

  // Quick preset buttons (e.g. localhost scan or fill sample)
  document.getElementById("smb-btn-preset-example")?.addEventListener("click", () => {
    const unc = document.getElementById("smb-input-unc") as HTMLInputElement | null;
    const user = document.getElementById("smb-input-user") as HTMLInputElement | null;
    if (unc) unc.value = "\\\\192.168.1.100\\Scans\\Buchhaltung";
    if (user) user.value = "scanuser";
  });
}
