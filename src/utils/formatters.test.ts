import { describe, it, expect } from "vitest";
import {
  formatBytes,
  getSizeClass,
  formatModified,
  getCIDRSubnet,
  formatUefiCa2023Status,
  sortNodes,
  filterSoftware,
  ScanNode,
  SoftwareInfo,
} from "./formatters";

describe("formatters utils", () => {
  describe("formatBytes", () => {
    it("formats 0 and negative bytes as 0 B", () => {
      expect(formatBytes(0)).toBe("0 B");
      expect(formatBytes(-50)).toBe("0 B");
    });

    it("formats various unit scales correctly", () => {
      expect(formatBytes(512)).toBe("512.0 B");
      expect(formatBytes(1024)).toBe("1.0 KB");
      expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
      expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
      expect(formatBytes(2 * 1024 ** 4)).toBe("2.0 TB");
    });
  });

  describe("getSizeClass", () => {
    it("assigns appropriate size class based on byte threshold", () => {
      expect(getSizeClass(15 * 1024 ** 3)).toBe("size-giant");
      expect(getSizeClass(2 * 1024 ** 3)).toBe("size-big");
      expect(getSizeClass(200 * 1024 ** 2)).toBe("size-medium");
      expect(getSizeClass(1024)).toBe("");
    });
  });

  describe("formatModified", () => {
    it("returns empty string for invalid timestamp", () => {
      expect(formatModified(0)).toBe("");
      expect(formatModified(-1)).toBe("");
    });

    it("formats unix timestamp to locale string", () => {
      const formatted = formatModified(1700000000);
      expect(formatted).toBeTruthy();
      expect(formatted).toContain("2023");
    });
  });

  describe("getCIDRSubnet", () => {
    it("handles invalid or loopback addresses", () => {
      expect(getCIDRSubnet("127.0.0.1", "255.0.0.0")).toBe("N/A");
      expect(getCIDRSubnet("N/A", "255.255.255.0")).toBe("N/A");
      expect(getCIDRSubnet("", "")).toBe("N/A");
      expect(getCIDRSubnet("invalid", "255.255.255.0")).toBe("N/A");
    });

    it("calculates subnet and prefix length accurately", () => {
      expect(getCIDRSubnet("192.168.1.150", "255.255.255.0")).toBe("192.168.1.0/24");
      expect(getCIDRSubnet("10.50.120.45", "255.255.0.0")).toBe("10.50.0.0/16");
      expect(getCIDRSubnet("172.16.5.20", "255.255.255.128")).toBe("172.16.5.0/25");
    });
  });

  describe("formatUefiCa2023Status", () => {
    it("returns Unbekannt when empty", () => {
      expect(formatUefiCa2023Status()).toBe("Unbekannt");
      expect(formatUefiCa2023Status("")).toBe("Unbekannt");
    });

    it("formats known status codes to German labels", () => {
      expect(formatUefiCa2023Status("notstarted")).toBe("Inaktiv (NotStarted)");
      expect(formatUefiCa2023Status("0")).toBe("Inaktiv (NotStarted)");
      expect(formatUefiCa2023Status("inprogress")).toBe("Ausstehend (InProgress)");
      expect(formatUefiCa2023Status("1")).toBe("Ausstehend (InProgress)");
      expect(formatUefiCa2023Status("updated")).toBe("Aktualisiert (Updated)");
      expect(formatUefiCa2023Status("2")).toBe("Aktualisiert (Updated)");
      expect(formatUefiCa2023Status("failed")).toBe("Fehlgeschlagen (Failed)");
      expect(formatUefiCa2023Status("CustomStatus")).toBe("CustomStatus");
    });
  });

  describe("sortNodes", () => {
    const nodes: ScanNode[] = [
      { name: "Beta", size: 500, item_count: 10 } as ScanNode,
      { name: "Alpha", size: 1000, item_count: 2 } as ScanNode,
      { name: "Gamma", size: 200, item_count: 50 } as ScanNode,
    ];

    it("sorts by name ascending and descending", () => {
      const asc = sortNodes(nodes, "name", true);
      expect(asc.map((n) => n.name)).toEqual(["Alpha", "Beta", "Gamma"]);

      const desc = sortNodes(nodes, "name", false);
      expect(desc.map((n) => n.name)).toEqual(["Gamma", "Beta", "Alpha"]);
    });

    it("sorts by size ascending and descending", () => {
      const asc = sortNodes(nodes, "size", true);
      expect(asc.map((n) => n.size)).toEqual([200, 500, 1000]);

      const desc = sortNodes(nodes, "size", false);
      expect(desc.map((n) => n.size)).toEqual([1000, 500, 200]);
    });

    it("sorts by item count", () => {
      const asc = sortNodes(nodes, "items", true);
      expect(asc.map((n) => n.item_count)).toEqual([2, 10, 50]);
    });
  });

  describe("filterSoftware", () => {
    const softwareList: SoftwareInfo[] = [
      { name: "Google Chrome", publisher: "Google LLC", version: "120.0" } as SoftwareInfo,
      { name: "Mozilla Firefox", publisher: "Mozilla", version: "121.0" } as SoftwareInfo,
      {
        name: "Microsoft Edge",
        publisher: "Microsoft Corporation",
        version: "120.0",
      } as SoftwareInfo,
    ];

    it("returns full list if query is empty", () => {
      expect(filterSoftware(softwareList, "")).toEqual(softwareList);
      expect(filterSoftware(softwareList, "   ")).toEqual(softwareList);
    });

    it("filters by name, publisher, or version case-insensitively", () => {
      expect(filterSoftware(softwareList, "chrome").length).toBe(1);
      expect(filterSoftware(softwareList, "mozilla").length).toBe(1);
      expect(filterSoftware(softwareList, "120.0").length).toBe(2);
      expect(filterSoftware(softwareList, "nonexistent").length).toBe(0);
    });
  });
});
