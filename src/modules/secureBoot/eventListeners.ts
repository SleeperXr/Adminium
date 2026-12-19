/**
 * @file eventListeners.ts - DOM Event Listeners for Secure Boot Module
 */

import {
  restartAsAdmin,
  runTriggerUpdate,
  runApply2023,
  runApplyDbx,
  runEspScan,
  runApplyRevocations,
  showBitLockerModal,
  hideBitLockerModal,
} from "./actions";

export function setupSecureBootEventListeners(onRefresh: () => void): void {
  // Refresh
  document.getElementById("secureboot-btn-refresh")?.addEventListener("click", onRefresh);

  // Admin restart
  document
    .getElementById("secureboot-btn-restart-admin")
    ?.addEventListener("click", restartAsAdmin);

  // Action Buttons
  document
    .getElementById("secureboot-btn-trigger-update")
    ?.addEventListener("click", runTriggerUpdate);
  document.getElementById("secureboot-btn-apply-2023")?.addEventListener("click", runApply2023);
  document.getElementById("secureboot-btn-apply-dbx")?.addEventListener("click", runApplyDbx);
  document.getElementById("secureboot-btn-esp-scan")?.addEventListener("click", runEspScan);

  // BitLocker
  document
    .getElementById("secureboot-btn-show-bitlocker-keys")
    ?.addEventListener("click", showBitLockerModal);
  document
    .getElementById("secureboot-bitlocker-modal-close")
    ?.addEventListener("click", hideBitLockerModal);
  document.getElementById("secureboot-btn-confirm-bitlocker")?.addEventListener("click", () => {
    const banner = document.getElementById("secureboot-bitlocker-warning");
    if (banner) banner.classList.add("hidden");
  });

  // Expert Mode Toggle & Revocations
  const expertToggle = document.getElementById("secureboot-expert-toggle");
  const expertBody = document.getElementById("secureboot-expert-body");
  const expertChevron = document.getElementById("secureboot-expert-chevron");
  if (expertToggle && expertBody) {
    expertToggle.addEventListener("click", () => {
      const isHidden = expertBody.classList.toggle("hidden");
      if (expertChevron) {
        expertChevron.style.transform = isHidden ? "rotate(0deg)" : "rotate(180deg)";
      }
    });
  }

  const expertConfirm = document.getElementById(
    "secureboot-expert-confirm"
  ) as HTMLInputElement | null;
  const btnRevocations = document.getElementById(
    "secureboot-btn-revocations"
  ) as HTMLButtonElement | null;
  if (expertConfirm && btnRevocations) {
    expertConfirm.addEventListener("change", () => {
      btnRevocations.disabled = !expertConfirm.checked;
    });
  }

  if (btnRevocations) {
    btnRevocations.addEventListener("click", runApplyRevocations);
  }
}
