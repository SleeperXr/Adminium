import { describe, it, expect } from "vitest";
import {
  cleanId,
  pushSample,
  formatSpeed,
  findMatchingLiveAdapter,
  LiveAdapter,
} from "./deviceMatching";

describe("deviceMatching", () => {
  describe("cleanId", () => {
    it("sanitizes special characters into underscores", () => {
      expect(cleanId("Ethernet 2 (vEthernet)")).toBe("Ethernet_2__vEthernet_");
      expect(cleanId("C:\\Disk:1")).toBe("C__Disk_1");
      expect(cleanId("")).toBe("");
    });
  });

  describe("pushSample", () => {
    it("appends values and limits array to maxSamples", () => {
      const arr = [1, 2, 3];
      pushSample(arr, 4, 4);
      expect(arr).toEqual([1, 2, 3, 4]);

      pushSample(arr, 5, 4);
      expect(arr).toEqual([2, 3, 4, 5]);
    });
  });

  describe("formatSpeed", () => {
    it("formats zero and negative speeds", () => {
      expect(formatSpeed(0)).toBe("0.0 KB/s");
      expect(formatSpeed(-100)).toBe("0.0 KB/s");
    });

    it("formats bytes per second", () => {
      expect(formatSpeed(500)).toBe("500 B/s");
    });

    it("formats KB/s, MB/s, and GB/s", () => {
      expect(formatSpeed(2048)).toBe("2.0 KB/s");
      expect(formatSpeed(5 * 1024 * 1024)).toBe("5.0 MB/s");
      expect(formatSpeed(2.5 * 1024 * 1024 * 1024)).toBe("2.5 GB/s");
    });
  });

  describe("findMatchingLiveAdapter", () => {
    const liveAdapters: LiveAdapter[] = [
      { name: "Intel(R) Ethernet Connection I219-V", alias: "Ethernet", is_active: true },
      { name: "Intel(R) Wi-Fi 6 AX200 160MHz", alias: "Wi-Fi", is_active: false },
      { name: "Tailscale Tunnel", alias: "Tailscale", is_active: false },
    ];

    it("returns null when live data has no adapters", () => {
      expect(findMatchingLiveAdapter("Ethernet", null, null)).toBeNull();
      expect(findMatchingLiveAdapter("Ethernet", { adapters: [] }, null)).toBeNull();
    });

    it("matches 'active' to the active adapter", () => {
      const match = findMatchingLiveAdapter("active", { adapters: liveAdapters }, null);
      expect(match?.alias).toBe("Ethernet");
    });

    it("matches by direct alias or name case-insensitively", () => {
      const match = findMatchingLiveAdapter("wi-fi", { adapters: liveAdapters }, null);
      expect(match?.name).toBe("Intel(R) Wi-Fi 6 AX200 160MHz");
    });

    it("matches via sysInfo description", () => {
      const sysInfo = {
        adapters: [
          {
            name: "WLAN-Karte",
            description: "Intel(R) Wi-Fi 6 AX200 160MHz",
            ipv4: "192.168.1.50",
          },
        ],
      };
      const match = findMatchingLiveAdapter("WLAN-Karte", { adapters: liveAdapters }, sysInfo);
      expect(match?.alias).toBe("Wi-Fi");
    });

    it("matches Tailscale keyword adapter", () => {
      const sysInfo = {
        adapters: [{ name: "Tailscale VPN", description: "Tailscale adapter" }],
      };
      const match = findMatchingLiveAdapter("Tailscale VPN", { adapters: liveAdapters }, sysInfo);
      expect(match?.alias).toBe("Tailscale");
    });

    it("falls back to active adapter if no match is found", () => {
      const match = findMatchingLiveAdapter("UnknownAdapter", { adapters: liveAdapters }, null);
      expect(match?.alias).toBe("Ethernet");
    });
  });
});
