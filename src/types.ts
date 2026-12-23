/**
 * @file types.ts - Adminium Shared TypeScript Definitions
 */

export interface ScanNode {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  /** Tatsächlich belegter Speicher (ohne Nur-online-/Sparse-Anteile) */
  allocated_size?: number;
  children: ScanNode[];
  extension: string;
  item_count: number;
  dir_count: number;
  files_count: number;
  folders_count: number;
  mtime: number;
}

export interface DriveInfo {
  path: string;
  total: number;
  used: number;
  free: number;
}

export interface DiskInfo {
  drive: string;
  fstype: string;
  total: string;
  free: string;
  used: string;
  percent: number;
  /** null when the disk reports no health state. */
  smart_ok: boolean | null;
}

export interface ScanResponse {
  root: ScanNode;
  top_files: ScanNode[];
}

export interface AppUpdateInfo {
  update_available: boolean;
  current_version: string;
  latest_version: string;
  filename: string;
  sha256: string;
  changelog: string;
}

export interface SoftwareInfo {
  name: string;
  version: string;
  publisher: string;
  size: string;
  size_raw: number;
  uninstall_string: string;
}

export interface GpuInfo {
  name: string;
  driver: string;
  memory: string;
  source: string;
  usage?: string;
  temp?: string;
  clock?: string;
}

export interface AdapterInfo {
  name: string;
  ipv4?: string;
  netmask?: string;
  ipv6?: string;
  mac?: string;
  speed?: number;
}

export interface SystemInfoResponse {
  hostname: string;
  username: string;
  os_name: string;
  os_version: string;
  os_build: string;
  bios_serial?: string;
  domain?: string;
  boot_mode: string;
  uptime: string;
  cpu_name: string;
  physical_cores: number;
  logical_cores: number;
  ram_total: string;
  ram_available: string;
  ram_usage_pct: number;
  gpus: GpuInfo[];
  disks: DiskInfo[];
  adapters: AdapterInfo[];
  main_ip: string;
  gateway: string;
  dns_server: string;
  dns_suffix?: string;
  manufacturer?: string;
  model?: string;
}

export interface AvProduct {
  name: string;
  status: string;
}

export interface TpmInfo {
  present: boolean;
  ready: boolean;
  version: string;
  status: string;
}

export interface UpdatesInfo {
  last: string;
  reboot: boolean;
}

export interface SecurityInfoResponse {
  antivirus: AvProduct[];
  firewall: string;
  bitlocker: string;
  tpm: TpmInfo;
  updates: UpdatesInfo;
  secureboot: boolean;
  blacklotus: string;
  entra: string;
  manufacturer?: string;
  model?: string;
}
