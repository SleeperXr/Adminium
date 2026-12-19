/**
 * @file types.ts - Network Module Interfaces and Default Configuration Constants
 */

export interface SpfRecordParams {
  a?: boolean;
  mx?: boolean;
  ptr?: boolean;
  ip4?: string;
  ip6?: string;
  include?: string;
  policy?: string;
}

export interface DmarcRecordParams {
  policy?: string;
  pct?: string;
  rua?: string;
  ruf?: string;
  sp?: string;
}

export const DEFAULT_FAVORITE_PROFILES = [
  "192.168.1.0/24",
  "192.168.100.0/24",
  "10.0.0.0/24",
  "172.16.0.0/16",
];

export const DEFAULT_HISTORY_PROFILES = ["192.168.100.50 (DHCP)", "10.0.0.150 (Statisch)"];
