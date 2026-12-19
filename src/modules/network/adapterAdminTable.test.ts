// @vitest-environment jsdom
/**
 * @file adapterAdminTable.test.ts - Unit tests for the network adapter management table and actions
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  resetAdapterAdminState,
  getSelectedAdapter,
  setSelectedAdapter,
  updateAdapterActionButtons,
  executeToggleAdapter,
  executeRenameAdapter,
  executeCopyMac,
  executeSetPowerManagement,
  renderAdapterTableRows,
  loadManagedAdapters,
} from "./adapterAdminTable";
import type { ManagedNetworkAdapter } from "./adapterAdmin";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

describe("adaptersTable Module", () => {
  const mockAdapters: ManagedNetworkAdapter[] = [
    {
      name: "Ethernet 1",
      description: "Intel Gigabit Adapter",
      mac: "00:1A:2B:3C:4D:5E",
      ip: "192.168.1.100",
      status: "Up",
      speed: "1 Gbps",
    },
    {
      name: "Wi-Fi",
      description: "Intel Wireless-AC",
      mac: "AA:BB:CC:DD:EE:FF",
      ip: "10.0.0.50",
      status: "Down",
      speed: "300 Mbps",
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockResolvedValue(true as any);
    window.alert = vi.fn();
    resetAdapterAdminState();

    document.body.innerHTML = `
      <div id="net-adapters-status-text"></div>
      <button id="net-adapters-enable"></button>
      <button id="net-adapters-disable"></button>
      <button id="net-adapters-rename"></button>
      <button id="net-adapters-copymac"></button>
      <input id="net-adapters-power-check" type="checkbox" />
      <table>
        <tbody id="net-adapters-tbody"></tbody>
      </table>
    `;
  });

  describe("Adapter selection and state", () => {
    it("manages selected adapter state and resets cleanly", () => {
      expect(getSelectedAdapter()).toBeNull();
      setSelectedAdapter(mockAdapters[0]);
      expect(getSelectedAdapter()).toEqual(mockAdapters[0]);

      resetAdapterAdminState();
      expect(getSelectedAdapter()).toBeNull();
    });

    it("updates action buttons state based on adapter selection", () => {
      const enableBtn = document.getElementById("net-adapters-enable") as HTMLButtonElement;
      const disableBtn = document.getElementById("net-adapters-disable") as HTMLButtonElement;
      const renameBtn = document.getElementById("net-adapters-rename") as HTMLButtonElement;
      const copyMacBtn = document.getElementById("net-adapters-copymac") as HTMLButtonElement;

      updateAdapterActionButtons(null);
      expect(enableBtn.disabled).toBe(true);
      expect(disableBtn.disabled).toBe(true);
      expect(renameBtn.disabled).toBe(true);
      expect(copyMacBtn.disabled).toBe(true);

      updateAdapterActionButtons(mockAdapters[0]);
      expect(enableBtn.disabled).toBe(false);
      expect(disableBtn.disabled).toBe(false);
      expect(renameBtn.disabled).toBe(false);
      expect(copyMacBtn.disabled).toBe(false);
    });
  });

  describe("executeToggleAdapter", () => {
    it("calls toggle_network_adapter IPC with enable=true", async () => {
      const status = document.getElementById("net-adapters-status-text");
      vi.mocked(invoke).mockResolvedValueOnce(undefined);
      vi.mocked(invoke).mockResolvedValueOnce(mockAdapters as any);

      await executeToggleAdapter("Ethernet 1", true, status);

      expect(invoke).toHaveBeenCalledWith("toggle_network_adapter", {
        name: "Ethernet 1",
        enable: true,
      });
      expect(status?.textContent).toBe("2 Adapter geladen");
    });

    it("handles error during toggle", async () => {
      const status = document.getElementById("net-adapters-status-text");
      vi.mocked(invoke).mockRejectedValueOnce(new Error("Access Denied"));

      await executeToggleAdapter("Ethernet 1", false, status);

      expect(status?.textContent).toContain("Fehler beim Deaktivieren");
      expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("Access Denied"));
    });

    it("handles structured AppError rejection without rendering [object Object]", async () => {
      const status = document.getElementById("net-adapters-status-text");
      vi.mocked(invoke).mockRejectedValueOnce({
        kind: "AdminRequired",
        message: "Administratorrechte sind erforderlich.",
      });

      await executeToggleAdapter("Ethernet 1", true, status);

      expect(status?.textContent).toContain("Administratorrechte sind erforderlich.");
      expect(status?.textContent).not.toContain("[object Object]");
      expect(window.alert).toHaveBeenCalledWith(
        expect.stringContaining("Administratorrechte sind erforderlich.")
      );
      expect(window.alert).not.toHaveBeenCalledWith(expect.stringContaining("[object Object]"));
    });
  });

  describe("executeRenameAdapter", () => {
    it("calls rename_network_adapter IPC", async () => {
      const status = document.getElementById("net-adapters-status-text");
      vi.mocked(invoke).mockResolvedValueOnce(undefined);
      vi.mocked(invoke).mockResolvedValueOnce(mockAdapters as any);

      await executeRenameAdapter("Ethernet 1", "LAN-Primary", status);

      expect(invoke).toHaveBeenCalledWith("rename_network_adapter", {
        oldName: "Ethernet 1",
        newName: "LAN-Primary",
      });
      expect(status?.textContent).toBe("2 Adapter geladen");
    });
  });

  describe("executeCopyMac", () => {
    it("writes valid MAC address to clipboard", async () => {
      const status = document.getElementById("net-adapters-status-text");
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });

      await executeCopyMac("00:11:22:33:44:55", status);

      expect(writeText).toHaveBeenCalledWith("00:11:22:33:44:55");
      expect(status?.textContent).toContain("in Zwischenablage kopiert");
    });

    it("displays message when MAC address is missing", async () => {
      const status = document.getElementById("net-adapters-status-text");
      await executeCopyMac("---", status);
      expect(status?.textContent).toBe("Keine MAC-Adresse vorhanden.");
    });
  });

  describe("executeSetPowerManagement", () => {
    it("calls set_adapter_power_management IPC", async () => {
      const status = document.getElementById("net-adapters-status-text");
      const check = document.getElementById("net-adapters-power-check") as HTMLInputElement;
      vi.mocked(invoke).mockResolvedValueOnce(undefined);

      await executeSetPowerManagement("Ethernet 1", true, check, status);

      expect(invoke).toHaveBeenCalledWith("set_adapter_power_management", {
        name: "Ethernet 1",
        allow: true,
      });
      expect(status?.textContent).toContain('Energie sparen für "Ethernet 1" aktiviert');
    });
  });

  describe("renderAdapterTableRows and loadManagedAdapters", () => {
    it("renders rows and handles row selection", async () => {
      vi.mocked(invoke).mockResolvedValueOnce(mockAdapters);
      vi.mocked(invoke).mockResolvedValueOnce(true); // power management

      await loadManagedAdapters();

      const tbody = document.getElementById("net-adapters-tbody")!;
      const rows = tbody.querySelectorAll<HTMLTableRowElement>(".adapter-row");
      expect(rows.length).toBe(2);

      // Select first row
      rows[0].click();
      expect(rows[0].classList.contains("selected")).toBe(true);
      expect(getSelectedAdapter()?.name).toBe("Ethernet 1");
    });

    it("renders rows and handles clicks using renderAdapterTableRows", () => {
      const tbody = document.createElement("tbody");
      renderAdapterTableRows(tbody, mockAdapters);
      const rows = tbody.querySelectorAll<HTMLTableRowElement>(".adapter-row");
      expect(rows.length).toBe(2);
      rows[0].click();
    });

    it("handles empty adapter list gracefully", async () => {
      vi.mocked(invoke).mockResolvedValueOnce([]);

      await loadManagedAdapters();

      const tbody = document.getElementById("net-adapters-tbody")!;
      expect(tbody.textContent).toContain("Keine Netzwerkadapter gefunden");
    });

    it("handles error during loadManagedAdapters", async () => {
      vi.mocked(invoke).mockRejectedValueOnce(new Error("WMI Failure"));

      await loadManagedAdapters();

      const tbody = document.getElementById("net-adapters-tbody")!;
      expect(tbody.textContent).toContain("Fehler beim Laden");
    });

    it("handles structured AppError during loadManagedAdapters without [object Object]", async () => {
      vi.mocked(invoke).mockRejectedValueOnce({
        kind: "Command",
        message: "PowerShell-Befehl fehlgeschlagen",
      });

      await loadManagedAdapters();

      const tbody = document.getElementById("net-adapters-tbody")!;
      expect(tbody.textContent).toContain("PowerShell-Befehl fehlgeschlagen");
      expect(tbody.textContent).not.toContain("[object Object]");
    });
  });
});
