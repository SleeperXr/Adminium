/**
 * @file scannerContextMenu.ts - Network Host Right-Click Context Menu Actions
 */

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { showStatusMsg } from "../../utils/status";
import { openSshDialog, setupSshDialog } from "./sshDialog";

let selectedNetworkIp = "";
let selectedNetworkMac = "";

export function hideNetworkContextMenu(): void {
  document.getElementById("network-context-menu")?.classList.add("hidden");
}

/**
 * Closes the menu the way a native one does: after picking an entry, on a
 * click or right-click anywhere else, on Escape, and when the page scrolls,
 * resizes or loses focus. Without these the menu only ever opened.
 */
function bindContextMenuDismissal(menu: HTMLElement): void {
  const hide = () => menu.classList.add("hidden");

  menu.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button")) hide();
  });

  // Capture phase, so handlers that stop propagation cannot keep it open.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.classList.contains("hidden") && !menu.contains(e.target as Node)) {
        hide();
      }
    },
    true
  );

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });

  document.addEventListener(
    "scroll",
    (e) => {
      if (!menu.contains(e.target as Node)) hide();
    },
    true
  );
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);
}

export function setupNetworkContextMenu(): void {
  const netContextMenu = document.getElementById("network-context-menu") as HTMLElement;
  const netTableBody = document.getElementById("net-table-body");
  if (netContextMenu) bindContextMenuDismissal(netContextMenu);

  netTableBody?.addEventListener("contextmenu", (e) => {
    const row = (e.target as HTMLElement).closest(".network-adapter-row");
    if (!row) return;
    e.preventDefault();

    selectedNetworkIp = row.getAttribute("data-ip") || "";
    selectedNetworkMac = row.getAttribute("data-mac") || "";

    const httpBtn = document.getElementById("net-ctx-http")!;
    if (httpBtn && httpBtn.querySelector("span")) {
      httpBtn.querySelector("span")!.textContent = `HTTP (${selectedNetworkIp})`;
    }
    const httpsBtn = document.getElementById("net-ctx-https")!;
    if (httpsBtn && httpsBtn.querySelector("span")) {
      httpsBtn.querySelector("span")!.textContent = `HTTPS (${selectedNetworkIp})`;
    }

    const copyMacBtn = document.getElementById("net-ctx-copy-mac") as HTMLElement;
    if (copyMacBtn) {
      if (
        selectedNetworkMac &&
        selectedNetworkMac !== "-" &&
        selectedNetworkMac !== "N/A (Geroutet)"
      ) {
        copyMacBtn.style.display = "flex";
        if (copyMacBtn.querySelector("span")) {
          copyMacBtn.querySelector("span")!.textContent = `MAC Kopieren (${selectedNetworkMac})`;
        }
      } else {
        copyMacBtn.style.display = "none";
      }
    }

    if (netContextMenu) {
      netContextMenu.classList.remove("hidden");

      const menuWidth = netContextMenu.offsetWidth || 240;
      const menuHeight = netContextMenu.offsetHeight || 320;
      let x = (e as MouseEvent).clientX;
      let y = (e as MouseEvent).clientY;
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;

      if (x + menuWidth > windowWidth) x = windowWidth - menuWidth - 10;
      if (y + menuHeight > windowHeight) y = windowHeight - menuHeight - 10;
      if (x < 0) x = 10;
      if (y < 0) y = 10;

      netContextMenu.style.left = `${x}px`;
      netContextMenu.style.top = `${y}px`;
    }
  });

  document.getElementById("net-ctx-http")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      openUrl(`http://${selectedNetworkIp}`).catch(() =>
        window.open(`http://${selectedNetworkIp}`)
      );
    }
  });

  document.getElementById("net-ctx-https")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      openUrl(`https://${selectedNetworkIp}`).catch(() =>
        window.open(`https://${selectedNetworkIp}`)
      );
    }
  });

  document.getElementById("net-ctx-rdp")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      invoke("interact_with_host", { ip: selectedNetworkIp, action: "rdp" }).catch((err) =>
        console.error(err)
      );
    }
  });

  setupSshDialog();
  document.getElementById("net-ctx-ssh")?.addEventListener("click", () => {
    // Asks for the login first: without one ssh.exe uses the Windows account name.
    if (selectedNetworkIp) openSshDialog(selectedNetworkIp);
  });

  document.getElementById("net-ctx-powershell")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      invoke("interact_with_host", { ip: selectedNetworkIp, action: "powershell" }).catch((err) =>
        console.error(err)
      );
    }
  });

  document.getElementById("net-ctx-share")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      invoke("interact_with_host", { ip: selectedNetworkIp, action: "share" }).catch((err) =>
        console.error(err)
      );
    }
  });

  document.getElementById("net-ctx-ping")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      invoke("interact_with_host", { ip: selectedNetworkIp, action: "ping" }).catch((err) =>
        console.error(err)
      );
    }
  });

  document.getElementById("net-ctx-copy-ip")?.addEventListener("click", () => {
    if (selectedNetworkIp) {
      navigator.clipboard.writeText(selectedNetworkIp);
      showStatusMsg(`IP kopiert: ${selectedNetworkIp}`);
    }
  });

  document.getElementById("net-ctx-copy-mac")?.addEventListener("click", () => {
    if (selectedNetworkMac) {
      navigator.clipboard.writeText(selectedNetworkMac);
      showStatusMsg(`MAC kopiert: ${selectedNetworkMac}`);
    }
  });
}
