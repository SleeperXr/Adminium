/**
 * @file adminCheck.ts - Windows Administrator Privilege Detection & Elevation Trigger
 */

import { invoke } from "@tauri-apps/api/core";
import { logPerf, refreshIcons } from "./perfLogger";

export async function checkAdminStatus(): Promise<void> {
  const tAdmin = performance.now();
  try {
    const isAdmin = await invoke<boolean>("is_admin");
    const adminEl = document.getElementById("status-admin");
    if (adminEl) {
      adminEl.textContent = isAdmin ? "System: Admin" : "System: Benutzer";
      adminEl.className = `status-text-item admin-status ${isAdmin ? "admin" : "user"}`;
      if (!isAdmin) {
        adminEl.style.cursor = "pointer";
        adminEl.title = "Klicken zum Neustart als Administrator";
        adminEl.onclick = () => {
          invoke("restart_as_admin").catch((err) => {
            console.error("Failed to restart as admin:", err);
            alert(`Fehler beim Admin-Neustart: ${err}`);
          });
        };
      }
    }
    const adminRestartBtn = document.getElementById("btn-admin-restart");
    if (adminRestartBtn) {
      adminRestartBtn.style.display = isAdmin ? "none" : "flex";
    }
    refreshIcons();
    logPerf(
      "Dashboard Item: Admin Status",
      tAdmin,
      isAdmin ? "Admin priviliges confirmed" : "User privileges (non-admin)"
    );
  } catch (err) {
    console.error("Admin check failed:", err);
  }
}
