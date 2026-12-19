// @vitest-environment jsdom
/**
 * @file adapterLiveStatus.test.ts - Unit tests for the manager's live status card
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { updateAdapterLiveStatus, withRefreshButton } from "./adapterLiveStatus";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("lucide", () => ({ createIcons: vi.fn(), icons: {} }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function status(name: string, ip: string) {
  return { name, status: "Up", dhcp_enabled: false, ip, netmask: "255.255.255.0" };
}

describe("updateAdapterLiveStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = `
      <div id="profile-adapter-live-status" class="hidden"></div>
      <input id="profile-ip" value="" />
      <input id="profile-mask" value="" />
      <input id="profile-gateway" value="" />
      <input id="profile-dns1" value="" />
    `;
  });

  it("ignores a late answer for the previously selected adapter", async () => {
    // Screenshot bug: dropdown "Home-LAN", card "Home-DockLAN".
    const dock = deferred<unknown>();
    const lan = deferred<unknown>();
    vi.mocked(invoke).mockReturnValueOnce(dock.promise).mockReturnValueOnce(lan.promise);

    const first = updateAdapterLiveStatus("Home-DockLAN");
    const second = updateAdapterLiveStatus("Home-LAN");

    lan.resolve(status("Home-LAN", "10.0.0.5"));
    await second;
    dock.resolve(status("Home-DockLAN", "192.168.1.9"));
    await first;

    const box = document.getElementById("profile-adapter-live-status")!;
    expect(box.textContent).toContain("Home-LAN");
    expect(box.textContent).not.toContain("Home-DockLAN");
    expect((document.getElementById("profile-ip") as HTMLInputElement).value).toBe("10.0.0.5");
  });

  it("ignores a late error for the previously selected adapter", async () => {
    const dock = deferred<unknown>();
    vi.mocked(invoke)
      .mockReturnValueOnce(dock.promise.then(() => Promise.reject("weg")))
      .mockResolvedValueOnce(status("Home-LAN", "10.0.0.5"));

    const first = updateAdapterLiveStatus("Home-DockLAN");
    await updateAdapterLiveStatus("Home-LAN");
    dock.resolve(null);
    await first;

    expect(document.getElementById("profile-adapter-live-status")!.textContent).not.toContain(
      "Fehler"
    );
  });

  it("stays hidden when the selection is cleared while a request is in flight", async () => {
    const pending = deferred<unknown>();
    vi.mocked(invoke).mockReturnValueOnce(pending.promise);

    const first = updateAdapterLiveStatus("Ethernet");
    await updateAdapterLiveStatus("");
    pending.resolve(status("Ethernet", "10.0.0.5"));
    await first;

    const box = document.getElementById("profile-adapter-live-status")!;
    expect(box.classList.contains("hidden")).toBe(true);
    expect(box.textContent).not.toContain("10.0.0.5");
  });

  it("leaves the form alone when autofill is off", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(status("Ethernet", "10.0.0.5"));
    (document.getElementById("profile-ip") as HTMLInputElement).value = "172.16.0.7";

    await updateAdapterLiveStatus("Ethernet", { autofill: false });

    expect((document.getElementById("profile-ip") as HTMLInputElement).value).toBe("172.16.0.7");
    expect(document.getElementById("profile-adapter-live-status")!.textContent).toContain(
      "10.0.0.5"
    );
  });
});

describe("withRefreshButton", () => {
  it("disables and spins the button while the task runs, and ignores a second click", async () => {
    const button = document.createElement("button");
    const task = deferred<void>();
    const run = vi.fn(() => task.promise);

    const first = withRefreshButton(button, run);
    expect(button.disabled).toBe(true);
    expect(button.classList.contains("is-refreshing")).toBe(true);

    await withRefreshButton(button, run);
    expect(run).toHaveBeenCalledTimes(1);

    task.resolve();
    await first;
    expect(button.disabled).toBe(false);
    expect(button.classList.contains("is-refreshing")).toBe(false);
  });

  it("re-enables the button when the task fails", async () => {
    const button = document.createElement("button");
    await expect(withRefreshButton(button, () => Promise.reject("x"))).rejects.toBe("x");
    expect(button.disabled).toBe(false);
  });
});
