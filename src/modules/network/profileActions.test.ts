// @vitest-environment jsdom
/**
 * @file profileActions.test.ts - Unit tests for the IP Profile Manager controls
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const applyProfileMock = vi.fn((_iface: string, _profile: unknown) => Promise.resolve("ok"));
const restoreInterfaceMock = vi.fn((_iface: string) => Promise.resolve("restored"));
const updateLiveStatusMock = vi.fn((_name: string) => Promise.resolve());

vi.mock("./ipProfileService", async () => {
  const actual = await vi.importActual<typeof import("./ipProfileService")>("./ipProfileService");
  return {
    ...actual,
    applyProfile: (iface: string, profile: unknown) => applyProfileMock(iface, profile),
    restoreInterface: (iface: string) => restoreInterfaceMock(iface),
  };
});

vi.mock("./adapterLiveStatus", () => ({
  updateAdapterLiveStatus: (name: string) => updateLiveStatusMock(name),
}));

vi.mock("lucide", () => ({ createIcons: vi.fn(), icons: {} }));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

import {
  addExtraIpRow,
  bindProfileManagerActions,
  handleApplyProfile,
  handleRestoreProfile,
  resetProfileManagerActionsBinding,
} from "./profileActions";

function buildManagerDom(): void {
  document.body.innerHTML = `
    <select id="profile-select-adapter">
      <option value="">Schnittstelle wählen...</option>
      <option value="Ethernet" selected>Ethernet</option>
    </select>
    <input type="radio" name="profile-mode" value="dhcp" />
    <input type="radio" name="profile-mode" value="static" checked />
    <input id="profile-ip" value="192.168.1.50" />
    <input id="profile-mask" value="255.255.255.0" />
    <input id="profile-gateway" value="192.168.1.1" />
    <input id="profile-dns1" value="192.168.1.1" />
    <input id="profile-dns2" value="" />
    <div id="profile-extra-ips-list"></div>
    <button id="profile-btn-add-extra-ip"></button>
    <button id="profile-apply-btn">Profil anwenden</button>
    <button id="profile-restore-btn">Wiederherstellen</button>
    <div id="status-text"></div>
  `;
}

describe("profileActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetProfileManagerActionsBinding();
    buildManagerDom();
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  describe("extra IP rows", () => {
    it("adds a row carrying tagged IP and mask inputs", () => {
      const row = addExtraIpRow();
      expect(row).not.toBeNull();
      expect(row?.querySelector('input[data-role="extra-ip"]')).not.toBeNull();
      expect(row?.querySelector('input[data-role="extra-mask"]')).not.toBeNull();
    });

    it("emits no inline handler, so the tightened CSP keeps holding", () => {
      addExtraIpRow();
      const html = document.getElementById("profile-extra-ips-list")?.innerHTML || "";
      expect(html).not.toMatch(/\son[a-z]+=/);
    });

    it("adds a row when the add button is pressed", () => {
      bindProfileManagerActions();
      (document.getElementById("profile-btn-add-extra-ip") as HTMLButtonElement).click();
      expect(document.querySelectorAll(".extra-ip-form-row")).toHaveLength(1);
    });

    it("removes a row through the delegated handler", () => {
      bindProfileManagerActions();
      addExtraIpRow();
      addExtraIpRow();
      expect(document.querySelectorAll(".extra-ip-form-row")).toHaveLength(2);

      const removeBtn = document.querySelector<HTMLButtonElement>('[data-role="extra-remove"]')!;
      removeBtn.click();
      expect(document.querySelectorAll(".extra-ip-form-row")).toHaveLength(1);
    });
  });

  describe("apply", () => {
    it("sends every field including secondary IPs", async () => {
      const row = addExtraIpRow()!;
      row.querySelector<HTMLInputElement>('input[data-role="extra-ip"]')!.value = "10.0.0.9";
      row.querySelector<HTMLInputElement>('input[data-role="extra-mask"]')!.value = "255.255.0.0";

      await handleApplyProfile();

      expect(applyProfileMock).toHaveBeenCalledTimes(1);
      const [iface, profile] = applyProfileMock.mock.calls[0] as [string, any];
      expect(iface).toBe("Ethernet");
      expect(profile.ip).toBe("192.168.1.50");
      expect(profile.gateway).toBe("192.168.1.1");
      expect(profile.extra_ips).toEqual([{ ip: "10.0.0.9", mask: "255.255.0.0" }]);
    });

    it("sends a DHCP profile when that mode is selected", async () => {
      document.querySelector<HTMLInputElement>('input[value="static"]')!.checked = false;
      document.querySelector<HTMLInputElement>('input[value="dhcp"]')!.checked = true;

      await handleApplyProfile();

      const [, profile] = applyProfileMock.mock.calls[0] as [string, any];
      expect(profile.dhcp).toBe(true);
      expect(profile.ip).toBe("");
    });

    it("refreshes the live status after a successful apply", async () => {
      await handleApplyProfile();
      expect(updateLiveStatusMock).toHaveBeenCalledWith("Ethernet");
    });

    it("re-enables the button and reports the error when applying fails", async () => {
      applyProfileMock.mockRejectedValueOnce("Adapter nicht gefunden");

      await handleApplyProfile();

      const button = document.getElementById("profile-apply-btn") as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(button.textContent).toBe("Profil anwenden");
      expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("Adapter nicht gefunden"));
    });

    it("opens a log section and logs a validation error without calling the backend", async () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        "<div data-profile-log><div data-profile-log-lines></div></div>"
      );
      (document.getElementById("profile-gateway") as HTMLInputElement).value = "10.9.9.1";

      await handleApplyProfile();

      expect(applyProfileMock).not.toHaveBeenCalled();
      expect(document.querySelector(".profile-log-header")?.textContent).toContain(
        "Profil anwenden auf 'Ethernet'"
      );
      expect(document.querySelector(".log-error")?.textContent).toContain("nicht im Subnetz");
      const button = document.getElementById("profile-apply-btn") as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });
  });

  describe("restore", () => {
    it("restores the selected adapter and refreshes the status", async () => {
      await handleRestoreProfile();
      expect(restoreInterfaceMock).toHaveBeenCalledWith("Ethernet");
      expect(updateLiveStatusMock).toHaveBeenCalledWith("Ethernet");
    });
  });

  describe("binding", () => {
    it("wires the apply button, which previously had no handler at all", async () => {
      bindProfileManagerActions();
      (document.getElementById("profile-apply-btn") as HTMLButtonElement).click();
      await vi.waitFor(() => expect(applyProfileMock).toHaveBeenCalled());
    });

    it("binds only once even if called repeatedly", async () => {
      bindProfileManagerActions();
      bindProfileManagerActions();
      (document.getElementById("profile-apply-btn") as HTMLButtonElement).click();
      await vi.waitFor(() => expect(applyProfileMock).toHaveBeenCalledTimes(1));
    });
  });
});
