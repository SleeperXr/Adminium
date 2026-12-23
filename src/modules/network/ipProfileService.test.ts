// @vitest-environment jsdom
/**
 * @file ipProfileService.test.ts - Unit tests for the shared IP profile logic
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));

import {
  applyProfile,
  buildProfile,
  describeProfile,
  isValidIpv4,
  isValidMask,
  loadProfileStore,
  parseProfileDescription,
  readExtraIpRows,
  resetProfileStoreCache,
  restoreInterface,
  validateProfile,
} from "./ipProfileService";

describe("ipProfileService", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetProfileStoreCache();
    localStorage.clear();
    document.body.innerHTML = "";
  });

  describe("validation", () => {
    it("accepts well-formed IPv4 addresses and rejects malformed ones", () => {
      expect(isValidIpv4("192.168.1.10")).toBe(true);
      expect(isValidIpv4("0.0.0.0")).toBe(true);
      expect(isValidIpv4("255.255.255.255")).toBe(true);
      expect(isValidIpv4("192.168.1")).toBe(false);
      expect(isValidIpv4("192.168.1.256")).toBe(false);
      expect(isValidIpv4("192.168.01.1")).toBe(false);
      expect(isValidIpv4("abc")).toBe(false);
    });

    it("accepts a mask as dotted notation or as a bare prefix", () => {
      expect(isValidMask("255.255.255.0")).toBe(true);
      expect(isValidMask("24")).toBe(true);
      expect(isValidMask("32")).toBe(true);
      expect(isValidMask("33")).toBe(false);
      expect(isValidMask("255.255.255.999")).toBe(false);
    });

    it("rejects non-contiguous masks like the backend does", () => {
      expect(isValidMask("255.0.255.0")).toBe(false);
      expect(isValidMask("255.255.255.1")).toBe(false);
      expect(isValidMask("255.255.254.0")).toBe(true);
      expect(isValidMask("255.255.255.255")).toBe(true);
      expect(isValidMask("0.0.0.0")).toBe(true);
    });

    it("passes a DHCP profile without requiring address fields", () => {
      expect(validateProfile(buildProfile({ dhcp: true }))).toBeNull();
    });

    it("rejects a static profile without IP or mask", () => {
      expect(validateProfile(buildProfile({ dhcp: false, mask: "255.255.255.0" }))).toContain(
        "IP-Adresse"
      );
      expect(validateProfile(buildProfile({ dhcp: false, ip: "192.168.1.5" }))).toContain(
        "Subnetzmaske"
      );
    });

    it("rejects a secondary IP that duplicates the primary", () => {
      const profile = buildProfile({
        dhcp: false,
        ip: "192.168.1.5",
        mask: "255.255.255.0",
        extraIps: [{ ip: "192.168.1.5", mask: "24" }],
      });
      expect(validateProfile(profile)).toContain("identisch");
    });

    it("rejects duplicate secondary IPs", () => {
      const profile = buildProfile({
        dhcp: false,
        ip: "192.168.1.5",
        mask: "255.255.255.0",
        extraIps: [
          { ip: "10.0.0.9", mask: "24" },
          { ip: "10.0.0.9", mask: "24" },
        ],
      });
      expect(validateProfile(profile)).toContain("doppelt");
    });

    it("rejects gateways that cannot route", () => {
      const withGateway = (gateway: string) =>
        validateProfile(
          buildProfile({ dhcp: false, ip: "192.168.1.5", mask: "255.255.255.0", gateway })
        );
      expect(withGateway("0.0.0.0")).toContain("Ungültiges Gateway: 0.0.0.0");
      expect(withGateway("255.255.255.255")).toContain("Ungültiges Gateway");
      expect(withGateway("192.168.1.5")).toContain("eigene IP-Adresse");
      expect(withGateway("192.168.2.1")).toContain("nicht im Subnetz von 192.168.1.5/24");
      expect(
        validateProfile(
          buildProfile({ dhcp: false, ip: "10.0.1.5", mask: "23", gateway: "10.0.0.1" })
        )
      ).toBeNull();
    });

    it("accepts a static profile carrying secondary IPs", () => {
      const profile = buildProfile({
        dhcp: false,
        ip: "192.168.1.5",
        mask: "255.255.255.0",
        gateway: "192.168.1.1",
        extraIps: [{ ip: "10.0.0.9", mask: "255.255.0.0" }],
      });
      expect(validateProfile(profile)).toBeNull();
      expect(profile.extra_ips).toHaveLength(1);
    });
  });

  describe("buildProfile", () => {
    it("clears address fields for DHCP so no stale values are sent", () => {
      const profile = buildProfile({
        dhcp: true,
        ip: "192.168.1.5",
        mask: "255.255.255.0",
        gateway: "192.168.1.1",
        extraIps: [{ ip: "10.0.0.9", mask: "24" }],
      });
      expect(profile.ip).toBe("");
      expect(profile.gateway).toBe("");
      expect(profile.extra_ips).toEqual([]);
    });

    it("drops empty secondary rows", () => {
      const profile = buildProfile({
        dhcp: false,
        ip: "192.168.1.5",
        mask: "24",
        extraIps: [
          { ip: "", mask: "24" },
          { ip: "10.0.0.9", mask: "24" },
        ],
      });
      expect(profile.extra_ips).toEqual([{ ip: "10.0.0.9", mask: "24" }]);
    });
  });

  describe("describeProfile", () => {
    it("labels DHCP and static profiles distinctly", () => {
      expect(describeProfile(buildProfile({ dhcp: true }))).toContain("DHCP");
      const label = describeProfile(
        buildProfile({ dhcp: false, ip: "192.168.1.5", mask: "255.255.255.0" })
      );
      expect(label).toContain("192.168.1.5");
      expect(label).toContain("Statisch");
    });

    it("keeps every value of a static profile", () => {
      const input = {
        dhcp: false,
        ip: "10.20.1.5",
        mask: "255.255.252.0",
        gateway: "10.20.0.1",
        dns1: "10.20.0.2",
        dns2: "1.1.1.1",
        extraIps: [
          { ip: "10.0.0.9", mask: "24" },
          { ip: "10.0.1.9", mask: "255.255.0.0" },
        ],
      };
      expect(parseProfileDescription(describeProfile(buildProfile(input)))).toEqual(input);

      const plain = { ...input, gateway: "", dns1: "", dns2: "", extraIps: [] };
      expect(parseProfileDescription(describeProfile(buildProfile(plain)))).toEqual(plain);
    });

    it("reads entries of older versions", () => {
      const entry = parseProfileDescription("10.0.0.5 / 255.255.252.0 +1 Alias-IP(s) (Statisch)");
      expect(entry).toMatchObject({ ip: "10.0.0.5", mask: "255.255.252.0", extraIps: [] });
      expect(entry?.gateway).toBeUndefined();
      expect(parseProfileDescription("DHCP (automatisch)")).toBeNull();
    });
  });

  describe("readExtraIpRows", () => {
    it("reads rows by data-role rather than input order", () => {
      document.body.innerHTML = `
        <div id="list">
          <div class="extra-ip-form-row">
            <input data-role="extra-ip" value="10.0.0.9" />
            <input data-role="extra-mask" value="255.255.0.0" />
          </div>
          <div class="extra-ip-form-row">
            <input data-role="extra-mask" value="24" />
            <input data-role="extra-ip" value="172.16.0.4" />
          </div>
          <div class="extra-ip-form-row">
            <input data-role="extra-ip" value="" />
            <input data-role="extra-mask" value="24" />
          </div>
        </div>`;

      expect(readExtraIpRows("list")).toEqual([
        { ip: "10.0.0.9", mask: "255.255.0.0" },
        { ip: "172.16.0.4", mask: "24" },
      ]);
    });

    it("returns an empty list when the container is absent", () => {
      expect(readExtraIpRows("does-not-exist")).toEqual([]);
    });
  });

  describe("applyProfile", () => {
    it("sends the profile including secondary IPs to apply_ip_profile", async () => {
      invokeMock.mockImplementation((cmd: string) => {
        if (cmd === "apply_ip_profile") return Promise.resolve("Profil erfolgreich angewandt.");
        if (cmd === "load_ip_profiles") return Promise.resolve({ favorites: [], history: [] });
        return Promise.resolve(undefined);
      });

      const profile = buildProfile({
        dhcp: false,
        ip: "192.168.1.50",
        mask: "255.255.255.0",
        extraIps: [{ ip: "10.0.0.9", mask: "24" }],
      });

      const message = await applyProfile("Ethernet", profile);

      expect(message).toBe("Profil erfolgreich angewandt.");
      const call = invokeMock.mock.calls.find((c) => c[0] === "apply_ip_profile");
      expect(call?.[1]).toMatchObject({ interface: "Ethernet" });
      expect(call?.[1].profile.extra_ips).toEqual([{ ip: "10.0.0.9", mask: "24" }]);
    });

    it("refuses to call the backend without an adapter", async () => {
      await expect(applyProfile("", buildProfile({ dhcp: true }))).rejects.toContain(
        "Netzwerkadapter"
      );
      expect(invokeMock).not.toHaveBeenCalledWith("apply_ip_profile", expect.anything());
    });

    it("refuses to call the backend with an invalid profile", async () => {
      const profile = buildProfile({ dhcp: false, ip: "999.1.1.1", mask: "255.255.255.0" });
      await expect(applyProfile("Ethernet", profile)).rejects.toContain("Ungültige IP-Adresse");
      expect(invokeMock).not.toHaveBeenCalledWith("apply_ip_profile", expect.anything());
    });

    it("records the applied profile in the history without duplicating it", async () => {
      const saved: any[] = [];
      invokeMock.mockImplementation((cmd: string, args: any) => {
        if (cmd === "apply_ip_profile") return Promise.resolve("ok");
        if (cmd === "load_ip_profiles") return Promise.resolve({ favorites: [], history: [] });
        if (cmd === "save_ip_profiles") {
          saved.push(structuredClone(args.data));
          return Promise.resolve(undefined);
        }
        return Promise.resolve(undefined);
      });

      const profile = buildProfile({ dhcp: false, ip: "192.168.1.50", mask: "255.255.255.0" });
      await applyProfile("Ethernet", profile);
      await applyProfile("Ethernet", profile);

      const last = saved[saved.length - 1];
      expect(last.history.filter((h: string) => h.includes("192.168.1.50"))).toHaveLength(1);
    });

    it("turns a structured backend error into the plain message the views display", async () => {
      invokeMock.mockImplementation((cmd: string) => {
        if (cmd === "apply_ip_profile") {
          return Promise.reject({
            kind: "AdminRequired",
            message: "Administratorrechte erforderlich",
          });
        }
        return Promise.resolve(undefined);
      });

      const profile = buildProfile({ dhcp: false, ip: "192.168.1.50", mask: "255.255.255.0" });
      await expect(applyProfile("Ethernet", profile)).rejects.toBe(
        "Administratorrechte erforderlich"
      );
    });
  });

  describe("restoreInterface", () => {
    it("calls restore_ip_interface for the selected adapter", async () => {
      invokeMock.mockResolvedValue("wiederhergestellt");
      await expect(restoreInterface("Ethernet")).resolves.toBe("wiederhergestellt");
      expect(invokeMock).toHaveBeenCalledWith("restore_ip_interface", { interface: "Ethernet" });
    });

    it("reports a missing saved state as plain text", async () => {
      invokeMock.mockRejectedValue({ kind: "NotFound", message: "Kein gespeicherter Zustand" });
      await expect(restoreInterface("Ethernet")).rejects.toBe("Kein gespeicherter Zustand");
    });

    it("refuses without an adapter", async () => {
      await expect(restoreInterface("")).rejects.toContain("Netzwerkadapter");
    });
  });

  describe("loadProfileStore", () => {
    it("migrates legacy localStorage entries into the backend store", async () => {
      // localStorage lives in the WebView profile and does not travel with the
      // portable exe, so anything found there moves to the backend store once.
      localStorage.setItem("ip_profile_favorites", JSON.stringify(["10.10.0.0/24"]));
      localStorage.setItem("ip_profile_history", JSON.stringify(["10.10.0.5 (Statisch)"]));

      let persisted: any = null;
      invokeMock.mockImplementation((cmd: string, args: any) => {
        if (cmd === "load_ip_profiles") return Promise.resolve({ favorites: [], history: [] });
        if (cmd === "save_ip_profiles") {
          persisted = args.data;
          return Promise.resolve(undefined);
        }
        return Promise.resolve(undefined);
      });

      const store = await loadProfileStore();

      expect(store.favorites).toContain("10.10.0.0/24");
      expect(persisted.favorites).toContain("10.10.0.0/24");
      expect(localStorage.getItem("ip_profile_favorites")).toBeNull();
    });

    it("falls back to local data when the backend store is unreachable", async () => {
      localStorage.setItem("ip_profile_favorites", JSON.stringify(["192.168.5.0/24"]));
      invokeMock.mockRejectedValue("no backend");

      const store = await loadProfileStore();
      expect(store.favorites).toContain("192.168.5.0/24");
    });
  });
});
