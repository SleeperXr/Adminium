// @vitest-environment jsdom
/**
 * @file subnetScanner.test.ts - Unit Tests for Subnet Scanner & Network Table
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  populateSubnetDropdown,
  SUBNET_RETRY_DELAYS_MS,
  startNetworkScan,
  stopNetworkScan,
  resetScannerButtons,
  clearScanCache,
  matchMacVendors,
  renderNetworkTable,
  getNetworkHostsMap,
  setupNetworkContextMenu,
} from "./subnetScanner";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd) => {
    if (cmd === "start_network_scan") return Promise.resolve({});
    if (cmd === "abort_network_scan") return Promise.resolve({});
    if (cmd === "clear_mac_cache") return Promise.resolve({});
    if (cmd === "refresh_mac_vendors") {
      return Promise.resolve({ "00:11:22:33:44:55": "Test Manufacturer" });
    }
    if (cmd === "interact_with_host") return Promise.resolve({});
    return Promise.resolve(null);
  }),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("network subnetScanner", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <select id="net-local-subnets"></select>
      <select id="profile-select-adapter"></select>
      <input id="net-target-subnet" value="" />
      <input type="checkbox" id="net-portscan-toggle" checked />
      <input id="net-ports-list" value="80, 443, 3389" />
      <button id="net-scan-start-btn"></button>
      <button id="net-scan-stop-btn" disabled></button>
      <button id="net-btn-clear-cache"><span>Cache leeren</span></button>
      <div id="net-scan-status"></div>
      <div id="net-progress-fill" style="width: 0%;"></div>
      <div id="status-text">Ready</div>
      <table>
        <tbody id="net-table-body"></tbody>
      </table>
      <div id="network-context-menu" class="hidden">
        <button id="net-ctx-http"><span>HTTP</span></button>
        <button id="net-ctx-https"><span>HTTPS</span></button>
        <button id="net-ctx-rdp"></button>
        <button id="net-ctx-ssh"></button>
        <button id="net-ctx-powershell"></button>
        <button id="net-ctx-share"></button>
        <button id="net-ctx-ping"></button>
        <button id="net-ctx-copy-ip"></button>
        <button id="net-ctx-copy-mac"><span>MAC Kopieren</span></button>
      </div>
    `;
    getNetworkHostsMap().clear();
    vi.clearAllMocks();
  });

  describe("populateSubnetDropdown", () => {
    it("populates select options based on system adapters and selects active subnet", () => {
      const mockSystemInfo = () => ({
        main_ip: "192.168.1.50",
        adapters: [
          { name: "LAN", ipv4: "192.168.1.50", netmask: "255.255.255.0" },
          { name: "VPN", ipv4: "10.0.0.5", netmask: "255.255.0.0" },
        ],
      });

      populateSubnetDropdown(mockSystemInfo);
      const subnetSelect = document.getElementById("net-local-subnets") as HTMLSelectElement;
      expect(subnetSelect.options.length).toBe(3); // placeholder + 2 adapters
      expect(subnetSelect.value).toBe("192.168.1.0/24");

      const targetInput = document.getElementById("net-target-subnet") as HTMLInputElement;
      expect(targetInput.value).toBe("192.168.1.0/24");
    });

    it("lists every address from the live snapshot, skipping APIPA and duplicates", async () => {
      vi.mocked(invoke).mockImplementationOnce(() =>
        Promise.resolve([
          {
            name: "LAN",
            ip: "192.168.1.50",
            netmask: "255.255.255.0",
            gateway: "192.168.1.1",
            addresses: [
              { ip: "192.168.1.50", prefix: 24, netmask: "255.255.255.0", skip_as_source: false },
              { ip: "192.168.1.51", prefix: 24, netmask: "255.255.255.0", skip_as_source: true },
              { ip: "10.20.0.1", prefix: 16, netmask: "255.255.0.0", skip_as_source: true },
            ],
          },
          {
            name: "Tailscale",
            ip: "169.254.83.107",
            netmask: "255.255.0.0",
            gateway: "",
            addresses: [
              { ip: "169.254.83.107", prefix: 16, netmask: "255.255.0.0", skip_as_source: false },
            ],
          },
        ] as any)
      );

      // No system info yet: the snapshot alone has to fill the list.
      populateSubnetDropdown(() => null);
      await flushPromises();

      const subnetSelect = document.getElementById("net-local-subnets") as HTMLSelectElement;
      const values = Array.from(subnetSelect.options).map((o) => o.value);
      expect(values).toEqual(["", "192.168.1.0/24", "10.20.0.0/16"]);
      expect(subnetSelect.value).toBe("192.168.1.0/24");
    });

    it("keeps the user's pick when the list refreshes", async () => {
      const info = () => ({
        main_ip: "192.168.1.50",
        adapters: [
          { name: "LAN", ipv4: "192.168.1.50", netmask: "255.255.255.0" },
          { name: "VPN", ipv4: "10.0.0.5", netmask: "255.255.0.0" },
        ],
      });
      populateSubnetDropdown(info);
      await flushPromises();
      const subnetSelect = document.getElementById("net-local-subnets") as HTMLSelectElement;
      subnetSelect.value = "10.0.0.0/16";

      populateSubnetDropdown(info);
      await flushPromises();
      expect(subnetSelect.value).toBe("10.0.0.0/16");
    });

    it("leaves the IP profile adapter list alone", () => {
      const profileSelect = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      profileSelect.innerHTML = '<option value="WLAN">WLAN</option>';
      populateSubnetDropdown(() => ({ main_ip: "", adapters: [] }));
      expect(profileSelect.options.length).toBe(1);
    });

    describe("cold start", () => {
      const lan = [
        {
          name: "LAN",
          ip: "192.168.1.50",
          netmask: "255.255.255.0",
          gateway: "192.168.1.1",
          addresses: [
            { ip: "192.168.1.50", prefix: 24, netmask: "255.255.255.0", skip_as_source: false },
          ],
        },
      ];
      const values = () =>
        Array.from((document.getElementById("net-local-subnets") as HTMLSelectElement).options).map(
          (o) => o.value
        );
      let saved: ((...args: any[]) => any) | undefined;

      beforeEach(() => {
        saved = vi.mocked(invoke).getMockImplementation();
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
        // Later tests in this file rely on the module-level invoke mock.
        if (saved) vi.mocked(invoke).mockImplementation(saved as any);
      });

      it("asks the snapshot again when the first attempt fails", async () => {
        vi.mocked(invoke)
          .mockImplementationOnce(() => Promise.reject(new Error("PowerShell not ready")))
          .mockImplementationOnce(() => Promise.resolve(lan as any));

        // No system info yet either: this is what left the list empty.
        populateSubnetDropdown(() => null);
        await vi.advanceTimersByTimeAsync(0);
        expect(values()).toEqual([""]);

        await vi.advanceTimersByTimeAsync(SUBNET_RETRY_DELAYS_MS[0]);
        expect(values()).toEqual(["", "192.168.1.0/24"]);
        const target = document.getElementById("net-target-subnet") as HTMLInputElement;
        expect(target.value).toBe("192.168.1.0/24");
      });

      it("picks up system info that arrives while the snapshot keeps failing", async () => {
        vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error("no adapters")));
        let info: any = null;

        populateSubnetDropdown(() => info);
        await vi.advanceTimersByTimeAsync(0);
        expect(values()).toEqual([""]);

        info = {
          main_ip: "10.0.0.5",
          adapters: [{ name: "VPN", ipv4: "10.0.0.5", netmask: "255.255.0.0" }],
        };
        await vi.advanceTimersByTimeAsync(SUBNET_RETRY_DELAYS_MS[0]);
        expect(values()).toEqual(["", "10.0.0.0/16"]);
      });

      it("stops retrying after the last delay", async () => {
        const calls = vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error("x")));
        calls.mockClear();

        populateSubnetDropdown(() => null);
        const total = SUBNET_RETRY_DELAYS_MS.reduce((sum, d) => sum + d, 0);
        await vi.advanceTimersByTimeAsync(total + 60_000);

        const snapshotCalls = calls.mock.calls.filter(([cmd]) => cmd === "get_network_snapshot");
        expect(snapshotCalls).toHaveLength(SUBNET_RETRY_DELAYS_MS.length + 1);
      });
    });
  });

  describe("renderNetworkTable", () => {
    it("renders empty state when no hosts scanned", () => {
      renderNetworkTable();
      const body = document.getElementById("net-table-body");
      expect(body?.innerHTML).toContain("Keine Hosts gefunden");
    });

    it("renders host rows with status badge, IP, hostname, MAC and ports", () => {
      const map = getNetworkHostsMap();
      map.set("192.168.1.1", {
        ip: "192.168.1.1",
        hostname: "router.local",
        mac: "00:11:22:33:44:55",
        vendor: "AVM GmbH",
        status: "Online",
        ports: ["80 (HTTP)", "443 (HTTPS)"],
      });

      renderNetworkTable();
      const body = document.getElementById("net-table-body");
      expect(body?.innerHTML).toContain("192.168.1.1");
      expect(body?.innerHTML).toContain("router.local");
      expect(body?.innerHTML).toContain("AVM GmbH");
      expect(body?.innerHTML).toContain("Online");
    });
  });

  describe("startNetworkScan & stopNetworkScan", () => {
    it("handles start and stop scan lifecycle", async () => {
      const targetInput = document.getElementById("net-target-subnet") as HTMLInputElement;
      targetInput.value = "192.168.1.0/24";

      await startNetworkScan();
      const startBtn = document.getElementById("net-scan-start-btn") as HTMLButtonElement;
      const stopBtn = document.getElementById("net-scan-stop-btn") as HTMLButtonElement;
      expect(startBtn.disabled).toBe(true);
      expect(stopBtn.disabled).toBe(false);

      await stopNetworkScan();
      expect(stopBtn.disabled).toBe(true);

      resetScannerButtons();
      expect(startBtn.disabled).toBe(false);
    });
  });

  describe("clearScanCache & matchMacVendors", () => {
    it("clears cache and map", async () => {
      const map = getNetworkHostsMap();
      map.set("192.168.1.1", { ip: "192.168.1.1", status: "Online" });

      await clearScanCache();
      expect(map.size).toBe(0);
    });

    it("updates MAC vendors when hosts have MACs", async () => {
      const map = getNetworkHostsMap();
      map.set("192.168.1.1", {
        ip: "192.168.1.1",
        mac: "00:11:22:33:44:55",
        vendor: "-",
        status: "Online",
      });

      await matchMacVendors();
      expect(map.get("192.168.1.1").vendor).toBe("Test Manufacturer");
    });
  });

  describe("setupNetworkContextMenu", () => {
    it("initializes contextmenu without throwing", () => {
      expect(() => setupNetworkContextMenu()).not.toThrow();
    });

    function openMenu(): HTMLElement {
      const body = document.getElementById("net-table-body")!;
      body.innerHTML =
        '<tr class="network-adapter-row" data-ip="192.168.1.10" data-mac="-"><td>x</td></tr>';
      body
        .querySelector("td")!
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })
        );
      const menu = document.getElementById("network-context-menu")!;
      expect(menu.classList.contains("hidden")).toBe(false);
      return menu;
    }

    it("closes after an entry was picked", () => {
      setupNetworkContextMenu();
      const menu = openMenu();
      document.getElementById("net-ctx-ping")!.click();
      expect(menu.classList.contains("hidden")).toBe(true);
    });

    it("asks for the SSH login instead of connecting as the Windows user", () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="ssh-connect-modal" class="hidden"><form id="ssh-connect-form">
           <input id="ssh-connect-host" /><input id="ssh-connect-user" />
           <input id="ssh-connect-port" /><p id="ssh-connect-error" hidden></p>
         </form></div>`
      );
      setupNetworkContextMenu();
      openMenu();
      document.getElementById("net-ctx-ssh")!.click();

      expect(document.getElementById("ssh-connect-modal")!.classList.contains("hidden")).toBe(
        false
      );
      expect((document.getElementById("ssh-connect-host") as HTMLInputElement).value).toBe(
        "192.168.1.10"
      );
      expect(invoke).not.toHaveBeenCalledWith("interact_with_host", expect.anything());
    });

    it("closes on a click outside and on Escape", () => {
      setupNetworkContextMenu();
      let menu = openMenu();
      document
        .getElementById("status-text")!
        .dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(menu.classList.contains("hidden")).toBe(true);

      menu = openMenu();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(menu.classList.contains("hidden")).toBe(true);
    });

    it("stays open while the pointer goes down inside the menu", () => {
      setupNetworkContextMenu();
      const menu = openMenu();
      document
        .getElementById("net-ctx-http")!
        .dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(menu.classList.contains("hidden")).toBe(false);
    });
  });
});
