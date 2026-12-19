// @vitest-environment jsdom
/**
 * @file adapterProfileActions.test.ts - Unit tests for the drawer's apply/restore
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

import { handleWidgetApplyProfile, handleWidgetRestoreProfile } from "./adapterProfileActions";
import { resetProfileStoreCache } from "../network/ipProfileService";

/** Commands the widget used to call; none of them exist in the backend. */
const PHANTOM_COMMANDS = [
  "set_adapter_static_ip",
  "set_adapter_dhcp",
  "restore_adapter_original_state",
];

function buildWidgetDom(dhcp: boolean): void {
  document.body.innerHTML = `
    <select id="widget-select-adapter">
      <option value="Ethernet" selected>Ethernet</option>
    </select>
    <input type="checkbox" id="widget-dhcp-toggle" ${dhcp ? "checked" : ""} />
    <input id="widget-ip" value="192.168.1.60" />
    <input id="widget-mask" value="255.255.255.0" />
    <input id="widget-gateway" value="192.168.1.1" />
    <input id="widget-dns1" value="1.1.1.1" />
    <input id="widget-dns2" value="" />
    <div id="status-text"></div>
  `;
}

describe("adapterProfileActions (drawer widget)", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "load_ip_profiles") return Promise.resolve({ favorites: [], history: [] });
      if (cmd === "apply_ip_profile") return Promise.resolve("Profil erfolgreich angewandt.");
      if (cmd === "restore_ip_interface") return Promise.resolve("wiederhergestellt");
      return Promise.resolve(undefined);
    });
    resetProfileStoreCache();
    localStorage.clear();
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  it("applies a static profile through apply_ip_profile", async () => {
    buildWidgetDom(false);
    await handleWidgetApplyProfile();

    const call = invokeMock.mock.calls.find((c) => c[0] === "apply_ip_profile");
    expect(call).toBeDefined();
    expect(call?.[1]).toMatchObject({ interface: "Ethernet" });
    expect(call?.[1].profile.ip).toBe("192.168.1.60");
    expect(call?.[1].profile.dhcp).toBe(false);
  });

  it("applies DHCP through the same command", async () => {
    buildWidgetDom(true);
    await handleWidgetApplyProfile();

    const call = invokeMock.mock.calls.find((c) => c[0] === "apply_ip_profile");
    expect(call?.[1].profile.dhcp).toBe(true);
  });

  it("restores through restore_ip_interface", async () => {
    buildWidgetDom(false);
    await handleWidgetRestoreProfile();
    expect(invokeMock).toHaveBeenCalledWith("restore_ip_interface", { interface: "Ethernet" });
  });

  it("no longer calls any command that does not exist in the backend", async () => {
    buildWidgetDom(false);
    await handleWidgetApplyProfile();
    await handleWidgetRestoreProfile();

    const called = invokeMock.mock.calls.map((c) => c[0]);
    for (const phantom of PHANTOM_COMMANDS) {
      expect(called).not.toContain(phantom);
    }
  });

  it("reports a validation failure instead of reaching the backend", async () => {
    buildWidgetDom(false);
    (document.getElementById("widget-ip") as HTMLInputElement).value = "999.1.1.1";

    await handleWidgetApplyProfile();

    expect(invokeMock.mock.calls.map((c) => c[0])).not.toContain("apply_ip_profile");
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("Ungültige IP-Adresse"));
  });

  it("rejects an empty adapter selection", async () => {
    buildWidgetDom(false);
    (document.getElementById("widget-select-adapter") as HTMLSelectElement).innerHTML =
      '<option value="" selected></option>';

    await handleWidgetApplyProfile();

    expect(invokeMock.mock.calls.map((c) => c[0])).not.toContain("apply_ip_profile");
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining("Netzwerkadapter"));
  });
});
