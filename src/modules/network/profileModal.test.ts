// @vitest-environment jsdom
/**
 * @file profileModal.test.ts - Unit tests for profile modal admin state and adapter population
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { updateAdminUiState, populateAdapterSelect, refreshProfileAdapters } from "./profileModal";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));
vi.mock("lucide", () => ({ createIcons: vi.fn(), icons: {} }));

describe("profileModal Module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `
      <div id="profile-admin-warning" class="hidden"></div>
      <button id="profile-apply-btn"></button>
      <button id="profile-restore-btn"></button>
      <select id="profile-select-adapter"></select>
    `;
  });

  describe("updateAdminUiState", () => {
    it("disables buttons and shows warning banner when not admin", () => {
      updateAdminUiState(false);

      const warning = document.getElementById("profile-admin-warning");
      const applyBtn = document.getElementById("profile-apply-btn") as HTMLButtonElement;
      const restoreBtn = document.getElementById("profile-restore-btn") as HTMLButtonElement;

      expect(warning?.classList.contains("hidden")).toBe(false);
      expect(applyBtn.disabled).toBe(true);
      expect(restoreBtn.disabled).toBe(true);
      expect(applyBtn.style.opacity).toBe("0.5");
    });

    it("enables buttons and hides warning banner when admin", () => {
      updateAdminUiState(true);

      const warning = document.getElementById("profile-admin-warning");
      const applyBtn = document.getElementById("profile-apply-btn") as HTMLButtonElement;
      const restoreBtn = document.getElementById("profile-restore-btn") as HTMLButtonElement;

      expect(warning?.classList.contains("hidden")).toBe(true);
      expect(applyBtn.disabled).toBe(false);
      expect(restoreBtn.disabled).toBe(false);
      expect(applyBtn.style.opacity).toBe("1");
    });
  });

  describe("populateAdapterSelect", () => {
    it("populates select options from backend adapters", async () => {
      vi.mocked(invoke).mockResolvedValueOnce([{ name: "Ethernet 1" }, { Name: "Wi-Fi" }]);

      await populateAdapterSelect();

      const select = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      expect(select.children.length).toBe(3); // placeholder + 2 options
      expect(select.options[1].value).toBe("Ethernet 1");
      expect(select.options[2].value).toBe("Wi-Fi");
    });

    it("falls back to systemInfoGetter on invoke failure", async () => {
      vi.mocked(invoke).mockRejectedValueOnce(new Error("IPC failed"));

      const fallbackGetter = () => ({
        adapters: [{ name: "Fallback Adapter" }],
      });

      await populateAdapterSelect(fallbackGetter);

      const select = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      expect(select.children.length).toBe(2);
      expect(select.options[1].value).toBe("Fallback Adapter");
    });

    it("keeps the selected adapter when the view is filled again", async () => {
      vi.mocked(invoke).mockResolvedValue([{ name: "Home-DockLAN" }, { name: "Home-LAN" }]);
      await populateAdapterSelect();
      const select = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      select.value = "Home-LAN";

      await populateAdapterSelect();

      expect(select.value).toBe("Home-LAN");
    });

    it("drops the choice when the adapter is gone", async () => {
      vi.mocked(invoke).mockResolvedValueOnce([{ name: "USB-LAN" }, { name: "Home-LAN" }]);
      await populateAdapterSelect();
      const select = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      select.value = "USB-LAN";

      vi.mocked(invoke).mockResolvedValueOnce([{ name: "Home-LAN" }]);
      await populateAdapterSelect();

      expect(select.value).toBe("");
    });

    it("lists every adapter once when two fills overlap", async () => {
      // The drawer opens the view via switchTab and initializes it again.
      vi.mocked(invoke).mockResolvedValue([{ name: "Ethernet 1" }, { name: "Wi-Fi" }]);

      await Promise.all([populateAdapterSelect(), populateAdapterSelect()]);

      const select = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      expect(select.options.length).toBe(3);
    });

    it("bypasses the backend cache only when asked", async () => {
      vi.mocked(invoke).mockResolvedValue([]);
      await populateAdapterSelect();
      await populateAdapterSelect(undefined, true);

      expect(invoke).toHaveBeenNthCalledWith(1, "get_network_snapshot", { forceRefresh: false });
      expect(invoke).toHaveBeenNthCalledWith(2, "get_network_snapshot", { forceRefresh: true });
    });
  });

  describe("refreshProfileAdapters", () => {
    it("re-reads the adapters, keeps the choice and redraws the status", async () => {
      document.body.innerHTML += `
        <button id="profile-refresh-btn"></button>
        <div id="profile-adapter-live-status" class="hidden"></div>
      `;
      vi.mocked(invoke).mockImplementation((cmd: string) =>
        Promise.resolve(
          cmd === "get_network_snapshot"
            ? [{ name: "Home-DockLAN" }, { name: "Home-LAN" }]
            : { name: "Home-LAN", status: "Up", ip: "10.0.0.5" }
        )
      );
      await populateAdapterSelect();
      const select = document.getElementById("profile-select-adapter") as HTMLSelectElement;
      select.value = "Home-LAN";

      await refreshProfileAdapters();

      expect(invoke).toHaveBeenCalledWith("get_network_snapshot", { forceRefresh: true });
      expect(invoke).toHaveBeenCalledWith("get_adapter_live_status", { interface: "Home-LAN" });
      expect(select.value).toBe("Home-LAN");
      const box = document.getElementById("profile-adapter-live-status")!;
      expect(box.classList.contains("hidden")).toBe(false);
      expect(box.textContent).toContain("10.0.0.5");
      expect((document.getElementById("profile-refresh-btn") as HTMLButtonElement).disabled).toBe(
        false
      );
    });
  });
});
