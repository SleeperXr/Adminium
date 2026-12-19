/**
 * @file types.test.ts - Unit Tests & Type Validations for Shared Data Interfaces
 */

import { describe, it, expect } from "vitest";
import type {
  ScanNode,
  DriveInfo,
  DiskInfo,
  ScanResponse,
  AppUpdateInfo,
  SoftwareInfo,
  GpuInfo,
  AdapterInfo,
  SystemInfoResponse,
  SecurityInfoResponse,
} from "./types";

describe("Shared TypeScript Interfaces", () => {
  it("conforms to ScanNode schema structure", () => {
    const node: ScanNode = {
      name: "root",
      path: "C:\\",
      is_dir: true,
      size: 1024,
      children: [],
      extension: "",
      item_count: 5,
      dir_count: 2,
      files_count: 3,
      folders_count: 2,
      mtime: 1700000000,
    };
    expect(node.name).toBe("root");
    expect(node.size).toBe(1024);
    expect(node.is_dir).toBe(true);
    expect(node.children).toEqual([]);
  });

  it("conforms to DiskInfo and DriveInfo schemas", () => {
    const drive: DriveInfo = {
      path: "C:\\",
      total: 500000000,
      used: 200000000,
      free: 300000000,
    };
    const disk: DiskInfo = {
      drive: "C:",
      fstype: "NTFS",
      total: "500 GB",
      free: "300 GB",
      used: "200 GB",
      percent: 40,
      smart_ok: true,
    };
    expect(drive.total).toBe(500000000);
    expect(disk.percent).toBe(40);
    expect(disk.smart_ok).toBe(true);
  });

  it("conforms to ScanResponse schema", () => {
    const resp: ScanResponse = {
      root: {
        name: "C:",
        path: "C:\\",
        is_dir: true,
        size: 100,
        children: [],
        extension: "",
        item_count: 1,
        dir_count: 0,
        files_count: 1,
        folders_count: 0,
        mtime: 0,
      },
      top_files: [],
    };
    expect(resp.root.name).toBe("C:");
    expect(resp.top_files).toEqual([]);
  });

  it("conforms to AppUpdateInfo and SoftwareInfo schemas", () => {
    const update: AppUpdateInfo = {
      update_available: true,
      current_version: "0.8.4",
      latest_version: "0.8.5",
      filename: "adminium.exe",
      sha256: "ABCDEF123456",
      changelog: "Bugfixes",
    };
    const soft: SoftwareInfo = {
      name: "7-Zip",
      version: "24.01",
      publisher: "Igor Pavlov",
      size: "5.2 MB",
      size_raw: 5452595,
      uninstall_string: "uninstall.exe",
    };
    expect(update.update_available).toBe(true);
    expect(soft.size_raw).toBeGreaterThan(0);
  });

  it("conforms to SystemInfoResponse and SecurityInfoResponse schemas", () => {
    const gpu: GpuInfo = {
      name: "NVIDIA GeForce RTX 4090",
      driver: "551.23",
      memory: "24 GB",
      source: "WMI",
    };

    const adapter: AdapterInfo = {
      name: "Ethernet",
      ipv4: "192.168.1.100",
      netmask: "255.255.255.0",
    };

    const sys: SystemInfoResponse = {
      hostname: "ADMIN-PC",
      username: "Administrator",
      os_name: "Windows 11 Enterprise",
      os_version: "23H2",
      os_build: "22631.3007",
      boot_mode: "UEFI",
      uptime: "3d 12h",
      cpu_name: "Intel Core i9-14900K",
      physical_cores: 24,
      logical_cores: 32,
      ram_total: "64.0 GB",
      ram_available: "48.2 GB",
      ram_usage_pct: 24.6,
      gpus: [gpu],
      disks: [],
      adapters: [adapter],
      main_ip: "192.168.1.100",
      gateway: "192.168.1.1",
      dns_server: "1.1.1.1",
    };

    const sec: SecurityInfoResponse = {
      antivirus: [{ name: "Windows Defender", status: "Aktiv" }],
      firewall: "Aktiv",
      bitlocker: "Verschlüsselt",
      tpm: {
        present: true,
        ready: true,
        version: "2.0",
        status: "OK",
      },
      updates: {
        last: "2026-08-14",
        reboot: false,
      },
      secureboot: true,
      blacklotus: "Mitigated",
      entra: "Joined",
    };

    expect(sys.hostname).toBe("ADMIN-PC");
    expect(sys.gpus[0].name).toContain("RTX 4090");
    expect(sys.adapters[0].ipv4).toBe("192.168.1.100");
    expect(sec.tpm.ready).toBe(true);
    expect(sec.secureboot).toBe(true);
  });
});
