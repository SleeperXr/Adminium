/**
 * @file storage.ts - LocalStorage Persistence Helpers for IP Profiles & Scan History
 */

import { DEFAULT_FAVORITE_PROFILES, DEFAULT_HISTORY_PROFILES } from "./types";

export function getFavoritesFromStorage(storage: Storage = localStorage): string[] {
  try {
    const stored = storage.getItem("ip_profile_favorites");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Unreadable or corrupt entry: fall back to the defaults below.
  }
  return [...DEFAULT_FAVORITE_PROFILES];
}

export function saveFavoritesToStorage(favs: string[], storage: Storage = localStorage): void {
  try {
    storage.setItem("ip_profile_favorites", JSON.stringify(favs));
  } catch (e) {
    console.error("Error saving favorites:", e);
  }
}

export function getHistoryFromStorage(storage: Storage = localStorage): string[] {
  try {
    const stored = storage.getItem("ip_profile_history");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Unreadable or corrupt entry: fall back to the defaults below.
  }
  return [...DEFAULT_HISTORY_PROFILES];
}

export function saveHistoryToStorage(hist: string[], storage: Storage = localStorage): void {
  try {
    storage.setItem("ip_profile_history", JSON.stringify(hist));
  } catch (e) {
    console.error("Error saving history:", e);
  }
}
