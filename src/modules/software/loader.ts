/**
 * @file loader.ts - Software Inventory Data Fetcher & State Management
 */

import { invoke } from "@tauri-apps/api/core";
import type { SoftwareInfo } from "../../types";

let allSoftware: SoftwareInfo[] = [];

export function getAllSoftware(): SoftwareInfo[] {
  return allSoftware;
}

export function setAllSoftware(list: SoftwareInfo[]): void {
  allSoftware = list;
}

export function getTbody(): HTMLElement | null {
  return document.getElementById("software-list-body") || document.getElementById("software-tbody");
}

export function getCountBadge(): HTMLElement | null {
  return (
    document.getElementById("software-count-label") ||
    document.getElementById("software-count-badge")
  );
}

export async function fetchInstalledSoftware(): Promise<SoftwareInfo[]> {
  return invoke<SoftwareInfo[]>("get_installed_software");
}
