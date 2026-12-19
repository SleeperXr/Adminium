// @vitest-environment jsdom
/**
 * @file adapterWidget.test.ts - Unit Tests for Tools Drawer Adapter Widget
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { resetProfileStoreCache } from "../network/ipProfileService";
import {
  renderDrawerAdapters,
  loadWidgetFavorites,
  setupAdapterWidgetListeners,
  renderAdapterLiveProperties,
  handleWidgetApplyProfile,
  handleWidgetRestoreProfile,
  updateWidgetStatusBox,
} from "./adapterWidget";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd) => {
    if (cmd === "get_network_snapshot") {
      return Promise.resolve([
        { name: "Ethernet 1", status: "Aktiv" },
        { name: "Wi-Fi", status: "Inaktiv" },
      ]);
    }
    if (cmd === "is_admin") return Promise.resolve(true);
    if (cmd === "get_adapter_live_status") {
      return Promise.resolve({
        name: "Ethernet 1",
        status: "Up",
        dhcp_enabled: true,
        ip: "192.168.1.50",
        netmask: "255.255.255.0",
        gateway: "192.168.1.1",
        dns_servers: ["1.1.1.1"],
        speed: "1 Gbps",
      });
    }
    if (cmd === "apply_ip_profile") return Promise.resolve("Profil erfolgreich angewandt.");
    if (cmd === "restore_ip_interface") return Promise.resolve("wiederhergestellt");
    if (cmd === "load_ip_profiles") return Promise.resolve({ favorites: [], history: [] });
    return Promise.resolve(null);
  }),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

describe("toolsDrawer adapterWidget", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <select id="widget-select-adapter">
        <option value="">Wähle Schnittstelle...</option>
        <option value="Ethernet 1">Ethernet 1</option>
      </select>
      <div id="widget-favorites-list"></div>
      <input type="checkbox" id="widget-dhcp-toggle" checked />
      <div id="widget-static-fields" class="hidden">
        <input id="widget-ip" value="192.168.1.200" />
        <input id="widget-mask" value="255.255.255.0" />
        <input id="widget-gateway" value="192.168.1.1" />
        <input id="widget-dns1" value="8.8.8.8" />
        <input id="widget-dns2" value="8.8.4.4" />
      </div>
      <div id="widget-adapter-live-status"></div>
      <button id="widget-profile-apply"></button>
      <button id="widget-profile-restore"></button>
    `;
    localStorage.clear();
    vi.clearAllMocks();
  });

  describe("renderDrawerAdapters", () => {
    it("populates select options and auto-selects active adapter", async () => {
      await renderDrawerAdapters();
      const select = document.getElementById("widget-select-adapter") as HTMLSelectElement;
      expect(select.options.length).toBe(3); // placeholder + 2 adapters
      expect(select.value).toBe("Ethernet 1");
    });
  });

  describe("loadWidgetFavorites", () => {
    beforeEach(() => {
      resetProfileStoreCache();
      localStorage.clear();
    });

    it("renders empty message when no favorites saved", async () => {
      await loadWidgetFavorites();
      const list = document.getElementById("widget-favorites-list");
      expect(list?.innerHTML).toContain("Keine Favoriten");
    });

    it("shows the shared IP-Profile favourites and fills inputs on apply", async () => {
      // Same store as the IP-Profile tab (config/ip_profiles.json), not a
      // widget-only localStorage key that nothing ever wrote.
      vi.mocked(invoke).mockImplementationOnce((cmd: string) =>
        Promise.resolve(
          cmd === "load_ip_profiles" ? { favorites: ["10.0.0.0/16"], history: [] } : null
        )
      );

      await loadWidgetFavorites();
      const list = document.getElementById("widget-favorites-list");
      expect(list?.innerHTML).toContain("10.0.0.0/16");

      (list?.querySelector(".apply-widget-fav-btn") as HTMLButtonElement).click();

      expect((document.getElementById("widget-ip") as HTMLInputElement).value).toBe("10.0.0.50");
      expect((document.getElementById("widget-mask") as HTMLInputElement).value).toBe("16");
      expect((document.getElementById("widget-gateway") as HTMLInputElement).value).toBe(
        "10.0.0.1"
      );
    });
  });

  describe("renderAdapterLiveProperties", () => {
    it("generates property grid markup with badges and values", () => {
      const status = {
        name: "Ethernet 1",
        status: "Up",
        dhcp_enabled: false,
        ip: "192.168.1.10",
        netmask: "255.255.255.0",
        speed: "1 Gbps",
      };
      const html = renderAdapterLiveProperties(status, "Ethernet 1");
      expect(html).toContain("Ethernet 1");
      expect(html).toContain("🟢 Aktiv");
      expect(html).toContain("Statisch");
      expect(html).toContain("192.168.1.10");
    });
  });

  describe("setupAdapterWidgetListeners", () => {
    it("binds DHCP toggle change and adapter live status fetch", async () => {
      setupAdapterWidgetListeners();
      const select = document.getElementById("widget-select-adapter") as HTMLSelectElement;
      select.value = "Ethernet 1";
      select.dispatchEvent(new Event("change"));

      await new Promise((r) => setTimeout(r, 50));

      const statusBox = document.getElementById("widget-adapter-live-status");
      expect(statusBox?.innerHTML).toContain("Ethernet 1");
    });
  });

  describe("updateWidgetStatusBox", () => {
    it("ignores a late answer for the previously selected adapter", async () => {
      let resolveDock!: (value: unknown) => void;
      vi.mocked(invoke)
        .mockReturnValueOnce(new Promise((r) => (resolveDock = r)))
        .mockResolvedValueOnce({ name: "Home-LAN", status: "Up", ip: "10.0.0.5" });
      const statusBox = document.getElementById("widget-adapter-live-status")!;

      const first = updateWidgetStatusBox("Home-DockLAN", statusBox);
      await updateWidgetStatusBox("Home-LAN", statusBox);
      resolveDock({ name: "Home-DockLAN", status: "Up", ip: "192.168.1.9" });
      await first;

      expect(statusBox.textContent).toContain("Home-LAN");
      expect(statusBox.textContent).not.toContain("Home-DockLAN");
    });
  });

  describe("refresh button", () => {
    it("re-reads the adapters without cache, keeps the choice and redraws the status", async () => {
      document.body.insertAdjacentHTML("beforeend", '<button id="widget-refresh-btn"></button>');
      setupAdapterWidgetListeners();
      const select = document.getElementById("widget-select-adapter") as HTMLSelectElement;
      select.value = "Ethernet 1";

      (document.getElementById("widget-refresh-btn") as HTMLButtonElement).click();

      await vi.waitFor(() =>
        expect(document.getElementById("widget-adapter-live-status")?.textContent).toContain(
          "192.168.1.50"
        )
      );
      expect(invoke).toHaveBeenCalledWith("get_network_snapshot", { forceRefresh: true });
      expect(select.value).toBe("Ethernet 1");
      await vi.waitFor(() =>
        expect((document.getElementById("widget-refresh-btn") as HTMLButtonElement).disabled).toBe(
          false
        )
      );
    });
  });

  describe("Profile Actions", () => {
    it("logs a validation error and never calls the backend", async () => {
      window.alert = vi.fn();
      document.body.insertAdjacentHTML(
        "beforeend",
        "<div data-profile-log><div data-profile-log-lines></div></div>"
      );
      const select = document.getElementById("widget-select-adapter") as HTMLSelectElement;
      select.value = "Ethernet 1";
      (document.getElementById("widget-dhcp-toggle") as HTMLInputElement).checked = false;
      (document.getElementById("widget-ip") as HTMLInputElement).value = "999.1.1.1";

      await handleWidgetApplyProfile();

      expect(invoke).not.toHaveBeenCalledWith("apply_ip_profile", expect.anything());
      expect(document.querySelector(".log-error")?.textContent).toContain(
        "Ungültige IP-Adresse: 999.1.1.1"
      );
      expect(window.alert).toHaveBeenCalled();
    });

    it("applies and restores without alerting on success", async () => {
      // Success now reports through the status bar like the rest of the app;
      // an alert would mean the operation failed.
      window.alert = vi.fn();
      const select = document.getElementById("widget-select-adapter") as HTMLSelectElement;
      select.value = "Ethernet 1";

      await handleWidgetApplyProfile();
      await handleWidgetRestoreProfile();

      expect(window.alert).not.toHaveBeenCalled();
    });
  });
});
