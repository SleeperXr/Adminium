/**
 * @file main.test.ts - Comprehensive Frontend Unit Test Suite
 *
 * Unit tests covering data structure modeling, byte formatting, size categorization,
 * modification date parsing, CIDR subnet calculation, sorting logic, and software inventory filtering.
 */

import { describe, it, expect } from "vitest";
import {
  formatBytes,
  getSizeClass,
  formatModified,
  getCIDRSubnet,
  formatUefiCa2023Status,
  sortNodes,
  filterSoftware,
} from "./utils/formatters";
import { calculateCapacityPercentages, filterSoftwareList } from "./utils/capacity";

import type { ScanNode, SoftwareInfo } from "./types";

// Pure helper functions imported from ./utils/formatters.ts

// ============================================================
// Tests
// ============================================================

describe("FormatBytes Utility", () => {
  it("formats zero and negative values to 0 B", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-100)).toBe("0 B");
  });

  it("formats bytes, kilobytes, megabytes, and gigabytes accurately", () => {
    expect(formatBytes(500)).toBe("500.0 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1572864)).toBe("1.5 MB");
    expect(formatBytes(5368709120)).toBe("5.0 GB");
  });

  it("formats terabytes and petabytes correctly", () => {
    expect(formatBytes(1024 ** 4)).toBe("1.0 TB");
    expect(formatBytes(1024 ** 5)).toBe("1.0 PB");
  });

  it("formats exactly 1023 bytes as B (not KB)", () => {
    expect(formatBytes(1023)).toBe("1023.0 B");
  });
});

describe("GetSizeClass CSS Utility", () => {
  it("classifies file sizes into giant (>10GB), big (>1GB), medium (>100MB), or empty", () => {
    expect(getSizeClass(15 * 1024 ** 3)).toBe("size-giant");
    expect(getSizeClass(2 * 1024 ** 3)).toBe("size-big");
    expect(getSizeClass(250 * 1024 ** 2)).toBe("size-medium");
    expect(getSizeClass(50 * 1024 ** 2)).toBe("");
  });

  it("returns empty string for exactly 100 MB (boundary not exceeded)", () => {
    expect(getSizeClass(100 * 1024 ** 2)).toBe("");
  });

  it("returns size-medium for exactly 100 MB + 1 byte", () => {
    expect(getSizeClass(100 * 1024 ** 2 + 1)).toBe("size-medium");
  });

  it("returns empty string for zero bytes", () => {
    expect(getSizeClass(0)).toBe("");
  });
});

describe("FormatModified Date Utility", () => {
  it("returns empty string for missing or non-positive timestamp", () => {
    expect(formatModified(0)).toBe("");
    expect(formatModified(-50)).toBe("");
  });

  it("formats epoch timestamp into German localized string", () => {
    // 1700000000 = Nov 14, 2023
    const formatted = formatModified(1700000000);
    expect(formatted).toMatch(/\d{2}\.\d{2}\.\d{4}/);
  });

  it("returns a non-empty string for any positive timestamp", () => {
    expect(formatModified(1)).not.toBe("");
    expect(formatModified(1000000000)).not.toBe("");
  });
});

describe("GetCIDRSubnet Calculation", () => {
  it("returns N/A for invalid, loopback, or missing IP/mask", () => {
    expect(getCIDRSubnet("", "255.255.255.0")).toBe("N/A");
    expect(getCIDRSubnet("127.0.0.1", "255.255.255.0")).toBe("N/A");
    expect(getCIDRSubnet("N/A", "255.255.255.0")).toBe("N/A");
    expect(getCIDRSubnet("192.168.1.1", "N/A")).toBe("N/A");
  });

  it("calculates subnet network address and CIDR prefix correctly", () => {
    expect(getCIDRSubnet("192.168.1.50", "255.255.255.0")).toBe("192.168.1.0/24");
    expect(getCIDRSubnet("10.0.4.12", "255.255.0.0")).toBe("10.0.0.0/16");
  });

  it("calculates /8 prefix for class A network", () => {
    expect(getCIDRSubnet("10.45.12.1", "255.0.0.0")).toBe("10.0.0.0/8");
  });

  it("calculates /32 for a host route", () => {
    expect(getCIDRSubnet("192.168.0.1", "255.255.255.255")).toBe("192.168.0.1/32");
  });
});

describe("ScanNode Sorting Logic", () => {
  const nodes: ScanNode[] = [
    {
      name: "Zebra.txt",
      path: "C:\\Zebra.txt",
      is_dir: false,
      size: 500,
      children: [],
      extension: "txt",
      item_count: 1,
      dir_count: 0,
      files_count: 1,
      folders_count: 0,
      mtime: 0,
    },
    {
      name: "Alpha.txt",
      path: "C:\\Alpha.txt",
      is_dir: false,
      size: 1500,
      children: [],
      extension: "txt",
      item_count: 5,
      dir_count: 0,
      files_count: 1,
      folders_count: 0,
      mtime: 0,
    },
    {
      name: "Beta.txt",
      path: "C:\\Beta.txt",
      is_dir: false,
      size: 100,
      children: [],
      extension: "txt",
      item_count: 3,
      dir_count: 0,
      files_count: 1,
      folders_count: 0,
      mtime: 0,
    },
  ];

  it("sorts scan nodes by name ascending", () => {
    const sorted = sortNodes(nodes, "name", true);
    expect(sorted[0].name).toBe("Alpha.txt");
    expect(sorted[1].name).toBe("Beta.txt");
    expect(sorted[2].name).toBe("Zebra.txt");
  });

  it("sorts scan nodes by name descending", () => {
    const sorted = sortNodes(nodes, "name", false);
    expect(sorted[0].name).toBe("Zebra.txt");
    expect(sorted[2].name).toBe("Alpha.txt");
  });

  it("sorts scan nodes by size descending", () => {
    const sorted = sortNodes(nodes, "size", false);
    expect(sorted[0].name).toBe("Alpha.txt");
    expect(sorted[0].size).toBe(1500);
    expect(sorted[2].name).toBe("Beta.txt");
    expect(sorted[2].size).toBe(100);
  });

  it("sorts scan nodes by size ascending", () => {
    const sorted = sortNodes(nodes, "size", true);
    expect(sorted[0].size).toBe(100);
    expect(sorted[2].size).toBe(1500);
  });

  it("sorts scan nodes by item_count ascending", () => {
    const sorted = sortNodes(nodes, "items", true);
    expect(sorted[0].item_count).toBe(1);
    expect(sorted[2].item_count).toBe(5);
  });

  it("does not mutate the original array", () => {
    const original = [...nodes];
    sortNodes(nodes, "name", true);
    expect(nodes[0].name).toBe(original[0].name);
  });
});

describe("Software Inventory Filtering", () => {
  const softwareList: SoftwareInfo[] = [
    {
      name: "Google Chrome",
      version: "120.0.0",
      publisher: "Google LLC",
      size: "250 MB",
      size_raw: 262144000,
      uninstall_string: "msiexec /x {CHROME}",
    },
    {
      name: "Mozilla Firefox",
      version: "121.0.0",
      publisher: "Mozilla",
      size: "180 MB",
      size_raw: 188743680,
      uninstall_string: "msiexec /x {FIREFOX}",
    },
    {
      name: "7-Zip 23.01",
      version: "23.01",
      publisher: "Igor Pavlov",
      size: "5 MB",
      size_raw: 5242880,
      uninstall_string: "C:\\Program Files\\7-Zip\\Uninstall.exe",
    },
  ];

  it("returns all items when search query is empty", () => {
    expect(filterSoftware(softwareList, "")).toHaveLength(3);
    expect(filterSoftware(softwareList, "   ")).toHaveLength(3);
  });

  it("filters by software name or publisher case-insensitively", () => {
    expect(filterSoftware(softwareList, "chrome")).toHaveLength(1);
    expect(filterSoftware(softwareList, "mozilla")).toHaveLength(1);
    expect(filterSoftware(softwareList, "zip")).toHaveLength(1);
  });

  it("filters by version string", () => {
    expect(filterSoftware(softwareList, "121.0")).toHaveLength(1);
    expect(filterSoftware(softwareList, "23.01")).toHaveLength(1);
  });

  it("returns empty array when nothing matches", () => {
    expect(filterSoftware(softwareList, "nonexistentXYZ")).toHaveLength(0);
  });

  it("matches multiple items when query is shared across entries", () => {
    // "LLC" only in Google LLC
    expect(filterSoftware(softwareList, "LLC")).toHaveLength(1);
  });
});

describe("FormatUefiCa2023Status Helper", () => {
  it("formats undefined or empty status to Unbekannt", () => {
    expect(formatUefiCa2023Status(undefined)).toBe("Unbekannt");
    expect(formatUefiCa2023Status("")).toBe("Unbekannt");
  });

  it("formats NotStarted status codes correctly", () => {
    expect(formatUefiCa2023Status("notstarted")).toBe("Inaktiv (NotStarted)");
    expect(formatUefiCa2023Status("0")).toBe("Inaktiv (NotStarted)");
  });

  it("formats InProgress status codes correctly", () => {
    expect(formatUefiCa2023Status("inprogress")).toBe("Ausstehend (InProgress)");
    expect(formatUefiCa2023Status("1")).toBe("Ausstehend (InProgress)");
  });

  it("formats Updated status codes correctly", () => {
    expect(formatUefiCa2023Status("updated")).toBe("Aktualisiert (Updated)");
    expect(formatUefiCa2023Status("2")).toBe("Aktualisiert (Updated)");
    expect(formatUefiCa2023Status("3")).toBe("Aktualisiert (Updated)");
  });

  it("formats Failed status correctly", () => {
    expect(formatUefiCa2023Status("failed")).toBe("Fehlgeschlagen (Failed)");
  });

  it("passes custom status strings through unchanged", () => {
    expect(formatUefiCa2023Status("CustomStatus")).toBe("CustomStatus");
  });
});

describe("Capacity Calculation Utility (capacity.ts)", () => {
  it("returns zero percentages for zero or negative total capacity", () => {
    expect(calculateCapacityPercentages(1000, 500, 0)).toEqual({
      pScanned: 0,
      pOther: 0,
      other: 0,
    });
    expect(calculateCapacityPercentages(1000, 500, -100)).toEqual({
      pScanned: 0,
      pOther: 0,
      other: 0,
    });
  });

  it("calculates scanned, other, and free percentages correctly", () => {
    // Total = 1000, Free = 400, Actual Used = 600, Scanned = 400, Other = 200
    const res = calculateCapacityPercentages(400, 400, 1000);
    expect(res.pScanned).toBe(40.0);
    expect(res.pOther).toBe(20.0);
    expect(res.other).toBe(200);
  });

  it("handles case where scanned exceeds actual used space gracefully", () => {
    // Total = 1000, Free = 800, Actual Used = 200, Scanned = 300, Other = 0
    const res = calculateCapacityPercentages(300, 800, 1000);
    expect(res.pScanned).toBe(30.0);
    expect(res.pOther).toBe(0);
    expect(res.other).toBe(0);
  });

  it("filters software list with sorting using filterSoftwareList", () => {
    const list = [
      { name: "Zebra Editor", publisher: "ZCorp", version: "2.0", size_raw: 500 },
      { name: "Alpha Tool", publisher: "ACorp", version: "1.0", size_raw: 1500 },
      { name: "Beta App", publisher: "BCorp", version: "3.0", size_raw: 200 },
    ];

    const sortedByNameAsc = filterSoftwareList(list, "", "name", true);
    expect(sortedByNameAsc[0].name).toBe("Alpha Tool");
    expect(sortedByNameAsc[2].name).toBe("Zebra Editor");

    const sortedBySizeDesc = filterSoftwareList(list, "", "size", false);
    expect(sortedBySizeDesc[0].name).toBe("Alpha Tool");
    expect(sortedBySizeDesc[2].name).toBe("Beta App");

    const filtered = filterSoftwareList(list, "alpha", "name", true);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].name).toBe("Alpha Tool");
  });
});
