/**
 * @file ipProfileService.ts - Single source of truth for IP profile operations
 *
 * Both the full manager view and the compact drawer widget route every apply,
 * restore and persistence operation through this module. Before it existed the
 * two views each carried their own logic: the manager's buttons were never
 * wired at all, and the widget called set_adapter_static_ip / set_adapter_dhcp
 * / restore_adapter_original_state, three commands that do not exist in the
 * backend, so every click failed. The working backend commands
 * (apply_ip_profile, restore_ip_interface, load_ip_profiles, save_ip_profiles)
 * had no caller.
 */

import { invoke } from "@tauri-apps/api/core";
import type { ExtraIp } from "../../bindings/ExtraIp";
import type { IpProfile } from "../../bindings/IpProfile";
import { errorMessage } from "../../utils/errors";

export type { ExtraIp };

/**
 * The payload of `apply_ip_profile`, generated from the Rust `IpProfile`
 * (src/bindings, ADR 0016) so the two cannot drift apart.
 */
export type IpProfilePayload = IpProfile;

export interface IpProfileStore {
  favorites: string[];
  history: string[];
}

export interface ProfileInput {
  dhcp: boolean;
  ip?: string;
  mask?: string;
  gateway?: string;
  dns1?: string;
  dns2?: string;
  extraIps?: ExtraIp[];
}

const MAX_HISTORY = 20;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

let cachedStore: IpProfileStore | null = null;

export function isValidIpv4(value: string): boolean {
  const match = IPV4_PATTERN.exec(value.trim());
  if (!match) return false;
  return match.slice(1).every((octet) => {
    const n = Number(octet);
    // Compare against the original text so leading zeros ("192.168.01.1") are
    // rejected rather than silently renormalised.
    return n >= 0 && n <= 255 && octet === String(n);
  });
}

/** Accepts both a dotted mask (255.255.255.0) and a bare prefix (24). */
export function isValidMask(value: string): boolean {
  const trimmed = value.trim();
  if (/^\d{1,2}$/.test(trimmed)) {
    const prefix = Number(trimmed);
    return prefix >= 0 && prefix <= 32;
  }
  if (!isValidIpv4(trimmed)) return false;
  // A mask is contiguous ones followed by zeros. 255.0.255.0 is an address,
  // and the backend (PrefixLength::parse) rejects it as well.
  const bits = trimmed.split(".").reduce((acc, octet) => acc * 256 + Number(octet), 0);
  const hostBits = 0xffffffff - bits;
  return (hostBits & (hostBits + 1)) === 0;
}

export function buildProfile(input: ProfileInput): IpProfilePayload {
  return {
    name: new Date().toLocaleString("de-DE"),
    dhcp: input.dhcp,
    alias_only: false,
    ip: input.dhcp ? "" : (input.ip || "").trim(),
    subnetmask: input.dhcp ? "" : (input.mask || "").trim(),
    gateway: input.dhcp ? "" : (input.gateway || "").trim(),
    dns1: input.dhcp ? "" : (input.dns1 || "").trim(),
    dns2: input.dhcp ? "" : (input.dns2 || "").trim(),
    extra_ips: input.dhcp ? [] : (input.extraIps || []).filter((e) => e.ip.trim() !== ""),
  };
}

/** Returns a German error message, or null when the profile is applicable. */
export function validateProfile(profile: IpProfilePayload): string | null {
  if (profile.dhcp) return null;

  if (!profile.ip) return "Bitte eine IP-Adresse angeben.";
  if (!isValidIpv4(profile.ip)) return `Ungültige IP-Adresse: ${profile.ip}`;
  if (!profile.subnetmask) return "Bitte eine Subnetzmaske angeben.";
  if (!isValidMask(profile.subnetmask)) return `Ungültige Subnetzmaske: ${profile.subnetmask}`;
  if (profile.gateway) {
    const gatewayError = validateGateway(profile.ip, profile.subnetmask, profile.gateway);
    if (gatewayError) return gatewayError;
  }
  if (profile.dns1 && !isValidIpv4(profile.dns1)) return `Ungültiger DNS-Server: ${profile.dns1}`;
  if (profile.dns2 && !isValidIpv4(profile.dns2)) return `Ungültiger DNS-Server: ${profile.dns2}`;

  for (const extra of profile.extra_ips) {
    if (!isValidIpv4(extra.ip)) return `Ungültige zusätzliche IP: ${extra.ip}`;
    if (!extra.mask || !isValidMask(extra.mask))
      return `Ungültige Maske für ${extra.ip}: ${extra.mask || "(leer)"}`;
    if (extra.ip.trim() === profile.ip)
      return `Die zusätzliche IP ${extra.ip} ist mit der primären IP identisch.`;
  }

  const seen = new Set<string>();
  for (const extra of profile.extra_ips) {
    const key = extra.ip.trim();
    if (seen.has(key)) return `Die zusätzliche IP ${key} ist doppelt eingetragen.`;
    seen.add(key);
  }

  return null;
}

function ipv4ToInt(value: string): number {
  return value
    .trim()
    .split(".")
    .reduce((acc, octet) => acc * 256 + Number(octet), 0);
}

export function maskToPrefix(mask: string): number {
  const trimmed = mask.trim();
  if (/^\d{1,2}$/.test(trimmed)) return Number(trimmed);
  return ipv4ToInt(trimmed).toString(2).replace(/0+$/, "").length;
}

/**
 * Mirrors validate_gateway in profiles.rs: 0.0.0.0 becomes an on-link default
 * route that ipconfig shows as "Standardgateway 0.0.0.0" and that outlives a
 * later switch to DHCP.
 */
function validateGateway(ip: string, mask: string, gateway: string): string | null {
  if (!isValidIpv4(gateway)) return `Ungültiges Gateway: ${gateway}`;
  const gw = ipv4ToInt(gateway);
  if (gw === 0 || gw === 0xffffffff)
    return `Ungültiges Gateway: ${gateway}. Für kein Gateway das Feld leer lassen.`;
  if (gw === ipv4ToInt(ip)) return `Das Gateway ${gateway} ist die eigene IP-Adresse.`;

  // /0 has no subnet to leave, /31 and /32 have no on-link neighbours.
  const prefix = maskToPrefix(mask);
  if (prefix > 0 && prefix < 31) {
    const hostBits = 2 ** (32 - prefix);
    if (Math.floor(ipv4ToInt(ip) / hostBits) !== Math.floor(gw / hostBits))
      return `Das Gateway ${gateway} liegt nicht im Subnetz von ${ip.trim()}/${prefix}.`;
  }
  return null;
}

/**
 * One-line description used for the history list. It carries every value of a
 * static profile, so {@link parseProfileDescription} can fill the form again.
 */
export function describeProfile(profile: IpProfilePayload): string {
  if (profile.dhcp) return "DHCP (automatisch)";
  const dns = [profile.dns1, profile.dns2].filter(Boolean).join(" + ");
  const aliases = profile.extra_ips.map((e) => `${e.ip}/${e.mask}`).join(" + ");
  return [
    `${profile.ip} / ${profile.subnetmask}`,
    profile.gateway ? `Gateway ${profile.gateway}` : "ohne Gateway",
    ...(dns ? [`DNS ${dns}`] : []),
    ...(aliases ? [`Alias ${aliases}`] : []),
  ]
    .join(", ")
    .concat(" (Statisch)");
}

/**
 * Reads a history entry written by {@link describeProfile}.
 *
 * Entries of older versions only hold address and mask ("10.0.0.5 /
 * 255.255.252.0 +1 Alias-IP(s) (Statisch)"); their gateway is `undefined`,
 * unlike the empty string of a profile without one. Null if the entry is no
 * static profile.
 */
export function parseProfileDescription(label: string): ProfileInput | null {
  const address = /^([\d.]+)\s*(?:\/\s*([\d.]+))?/.exec(label.trim());
  if (!address || !isValidIpv4(address[1])) return null;

  const section = (name: string) =>
    new RegExp(`, ${name} ([\\d./ +]+)`).exec(label)?.[1].trim().split(" + ") ?? [];
  const [dns1 = "", dns2 = ""] = section("DNS");
  return {
    dhcp: false,
    ip: address[1],
    mask: address[2] || "24",
    gateway: section("Gateway")[0] ?? (label.includes(", ohne Gateway") ? "" : undefined),
    dns1,
    dns2,
    extraIps: section("Alias").map((entry) => {
      const [ip, mask = "24"] = entry.split("/");
      return { ip, mask };
    }),
  };
}

/**
 * Loads favorites and history from the backend store.
 *
 * The backend writes config/ip_profiles.json under the app base directory,
 * which in portable mode sits next to the executable and therefore travels
 * with the tool. localStorage lives in the WebView profile instead, so it does
 * not survive the technician copying the exe to the next machine; anything
 * found there is migrated once and then maintained in the backend store.
 */
export async function loadProfileStore(force = false): Promise<IpProfileStore> {
  if (cachedStore && !force) return cachedStore;

  try {
    const data = await invoke<IpProfileStore>("load_ip_profiles");
    const store: IpProfileStore = {
      favorites: Array.isArray(data?.favorites) ? data.favorites : [],
      history: Array.isArray(data?.history) ? data.history : [],
    };

    const legacy = readLegacyStore();
    let migrated = false;
    for (const fav of legacy.favorites) {
      if (!store.favorites.includes(fav)) {
        store.favorites.push(fav);
        migrated = true;
      }
    }
    for (const hist of legacy.history) {
      if (!store.history.includes(hist)) {
        store.history.push(hist);
        migrated = true;
      }
    }
    store.history = store.history.slice(0, MAX_HISTORY);

    cachedStore = store;
    if (migrated) {
      await saveProfileStore(store);
      clearLegacyStore();
    }
    return store;
  } catch {
    cachedStore = readLegacyStore();
    return cachedStore;
  }
}

/**
 * Reads what an older version actually stored in localStorage.
 *
 * Raw keys only: the storage.ts getters substitute default favourites when a
 * key is absent, and migrating those would re-add the defaults on every start
 * (each run now gets a fresh WebView2 data folder, so localStorage is always
 * empty) - a favourite the technician deleted would keep coming back. The
 * defaults for a first start come from the backend's load_ip_profiles instead.
 */
function readLegacyList(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function readLegacyStore(): IpProfileStore {
  return {
    favorites: readLegacyList("ip_profile_favorites"),
    history: readLegacyList("ip_profile_history"),
  };
}

function clearLegacyStore(): void {
  try {
    localStorage.removeItem("ip_profile_favorites");
    localStorage.removeItem("ip_profile_history");
  } catch {
    /* private mode or blocked storage - the backend store is authoritative */
  }
}

export async function saveProfileStore(store: IpProfileStore): Promise<void> {
  cachedStore = store;
  try {
    await invoke("save_ip_profiles", { data: store });
  } catch (err) {
    console.error("Konnte IP-Profile nicht speichern:", err);
  }
}

export function getCachedStore(): IpProfileStore {
  return cachedStore || { favorites: [], history: [] };
}

/** Test seam: drops the in-memory cache so the next load hits the backend. */
export function resetProfileStoreCache(): void {
  cachedStore = null;
}

export async function addFavorite(value: string): Promise<IpProfileStore> {
  const store = await loadProfileStore();
  const trimmed = value.trim();
  if (trimmed && !store.favorites.includes(trimmed)) {
    store.favorites.push(trimmed);
    await saveProfileStore(store);
  }
  return store;
}

export async function removeFavorite(index: number): Promise<IpProfileStore> {
  const store = await loadProfileStore();
  if (index >= 0 && index < store.favorites.length) {
    store.favorites.splice(index, 1);
    await saveProfileStore(store);
  }
  return store;
}

export async function removeHistoryEntry(index: number): Promise<IpProfileStore> {
  const store = await loadProfileStore();
  if (index >= 0 && index < store.history.length) {
    store.history.splice(index, 1);
    await saveProfileStore(store);
  }
  return store;
}

export async function isAdmin(): Promise<boolean> {
  try {
    return await invoke<boolean>("is_admin");
  } catch {
    return false;
  }
}

/**
 * Applies a profile to an interface and records it in the history.
 *
 * Returns the backend's success message. Throws a string for every failure
 * path so both views can surface the same wording.
 */
const NO_ADAPTER_ERROR = "Bitte zuerst einen Netzwerkadapter auswählen.";

/**
 * Everything that rejects a profile before the backend is called.
 *
 * The views write it into the live log themselves: the backend never sees such
 * a profile, so its stream would stay empty and the log would not say why
 * nothing happened.
 */
export function applyPreflightError(
  interfaceName: string,
  profile: IpProfilePayload
): string | null {
  if (!interfaceName) return NO_ADAPTER_ERROR;
  return validateProfile(profile);
}

export function restorePreflightError(interfaceName: string): string | null {
  return interfaceName ? null : NO_ADAPTER_ERROR;
}

export async function applyProfile(
  interfaceName: string,
  profile: IpProfilePayload
): Promise<string> {
  const preflightError = applyPreflightError(interfaceName, profile);
  if (preflightError) throw preflightError;

  let message: string;
  try {
    message = await invoke<string>("apply_ip_profile", { interface: interfaceName, profile });
  } catch (err) {
    // The command rejects with a structured AppError; both views expect a string.
    throw errorMessage(err);
  }

  const store = await loadProfileStore();
  const label = describeProfile(profile);
  store.history = [label, ...store.history.filter((h) => h !== label)].slice(0, MAX_HISTORY);
  await saveProfileStore(store);

  return message;
}

export async function restoreInterface(interfaceName: string): Promise<string> {
  const preflightError = restorePreflightError(interfaceName);
  if (preflightError) throw preflightError;
  try {
    return await invoke<string>("restore_ip_interface", { interface: interfaceName });
  } catch (err) {
    throw errorMessage(err);
  }
}

/**
 * Reads the extra-IP rows a view rendered into `containerId`.
 *
 * Each row carries one IP input and one mask/prefix input, tagged via
 * data-role so the reader does not depend on input ordering.
 */
export function readExtraIpRows(containerId: string): ExtraIp[] {
  const container = document.getElementById(containerId);
  if (!container) return [];

  return Array.from(container.querySelectorAll(".extra-ip-form-row"))
    .map((row) => {
      const ipInput = row.querySelector<HTMLInputElement>('input[data-role="extra-ip"]');
      const maskInput = row.querySelector<HTMLInputElement>('input[data-role="extra-mask"]');
      return {
        ip: (ipInput?.value || "").trim(),
        mask: (maskInput?.value || "").trim() || "24",
      };
    })
    .filter((entry) => entry.ip !== "");
}
