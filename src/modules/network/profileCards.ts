/**
 * @file profileCards.ts - IP Favorites & History Cards Renderer
 *
 * Persistence runs through ipProfileService, which stores favorites and
 * history in the backend's config/ip_profiles.json. That file sits next to the
 * executable in portable mode and therefore travels with the tool, whereas the
 * localStorage this module used before lives in the WebView profile and is
 * lost as soon as a technician copies the exe to the next machine.
 */

import { createIcons, icons } from "lucide";
import { escapeHtml } from "../../utils/html";
import { setExtraIpRows } from "./profileActions";
import { applyCidrToProfileForm, applyStaticValuesToForm } from "./profileForm";
import {
  addFavorite,
  getCachedStore,
  loadProfileStore,
  maskToPrefix,
  parseProfileDescription,
  removeFavorite,
  removeHistoryEntry,
} from "./ipProfileService";

function refreshIcons() {
  createIcons({ icons });
}

let isFavoritesAddBound = false;

export function setupFavoritesAddListener(): void {
  if (isFavoritesAddBound) return;
  isFavoritesAddBound = true;

  document.getElementById("favorites-add-btn")?.addEventListener("click", () => {
    const input = document.getElementById("favorites-new-ip") as HTMLInputElement | null;
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;

    void addFavorite(val).then(() => {
      input.value = "";
      void loadFavoritesAndHistory();
    });
  });
}

export function renderFavoritesCards(favContainer: HTMLElement, favorites: string[]): void {
  if (favorites.length === 0) {
    favContainer.innerHTML = `<div style="font-size: 11px; color: var(--text-muted); padding: 8px;">Keine Favoriten gespeichert</div>`;
    return;
  }

  favContainer.innerHTML = favorites
    .map(
      (fav, idx) => `
    <div class="profile-item-card">
      <span style="font-family: monospace; font-weight: 600; color: var(--text-primary);">${escapeHtml(fav)}</span>
      <div class="profile-item-card-actions">
        <button class="btn btn-secondary btn-small apply-fav-btn" data-val="${escapeHtml(fav)}" style="padding: 2px 8px; font-size: 11px;">Übernehmen</button>
        <button class="btn btn-icon-only remove-fav-btn profile-item-card-remove-btn" data-idx="${idx}" title="Löschen"><i data-lucide="trash-2" style="width: 12px; height: 12px;"></i></button>
      </div>
    </div>
  `
    )
    .join("");

  favContainer.querySelectorAll(".apply-fav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-val") || "";
      applyCidrToProfileForm(val);
    });
  });

  favContainer.querySelectorAll(".remove-fav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.getAttribute("data-idx") || "-1", 10);
      if (idx >= 0) {
        void removeFavorite(idx).then(() => loadFavoritesAndHistory());
      }
    });
  });
}

export function applyHistoryValue(val: string): void {
  if (val.includes("(DHCP)") || val.startsWith("DHCP")) {
    const dhcpRadio = document.querySelector(
      'input[name="profile-mode"][value="dhcp"]'
    ) as HTMLInputElement | null;
    if (dhcpRadio) {
      dhcpRadio.checked = true;
      dhcpRadio.dispatchEvent(new Event("change"));
    }
  } else {
    const profile = parseProfileDescription(val);
    if (!profile?.ip || !profile.mask) return;
    if (profile.gateway === undefined) {
      // Entry of an older version without gateway and DNS: suggest them.
      applyCidrToProfileForm(`${profile.ip}/${maskToPrefix(profile.mask)}`);
      return;
    }
    const { ip, mask, gateway, dns1, dns2 } = profile;
    applyStaticValuesToForm({ ip, mask, gateway, dns1, dns2 });
    setExtraIpRows(profile.extraIps ?? []);
  }
}

export function renderHistoryCards(histContainer: HTMLElement, history: string[]): void {
  if (history.length === 0) {
    histContainer.innerHTML = `<div style="font-size: 11px; color: var(--text-muted); padding: 8px;">Kein Verlauf vorhanden</div>`;
    return;
  }

  histContainer.innerHTML = history
    .map(
      (hist, idx) => `
    <div class="profile-item-card">
      <span style="font-family: monospace; color: var(--text-secondary);">${escapeHtml(hist)}</span>
      <div class="profile-item-card-actions">
        <button class="btn btn-secondary btn-small apply-hist-btn" data-val="${escapeHtml(hist)}" style="padding: 2px 8px; font-size: 11px;">Übernehmen</button>
        <button class="btn btn-icon-only remove-hist-btn profile-item-card-remove-btn" data-idx="${idx}" title="Entfernen"><i data-lucide="trash-2" style="width: 12px; height: 12px;"></i></button>
      </div>
    </div>
  `
    )
    .join("");

  histContainer.querySelectorAll(".apply-hist-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-val") || "";
      applyHistoryValue(val);
    });
  });

  histContainer.querySelectorAll(".remove-hist-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.getAttribute("data-idx") || "-1", 10);
      if (idx >= 0) {
        void removeHistoryEntry(idx).then(() => loadFavoritesAndHistory());
      }
    });
  });
}

export async function loadFavoritesAndHistory(): Promise<void> {
  setupFavoritesAddListener();

  await loadProfileStore().catch(() => getCachedStore());
  const store = getCachedStore();

  const favContainer = document.getElementById("favorites-list-container");
  const histContainer = document.getElementById("history-list-container");

  if (favContainer) renderFavoritesCards(favContainer, store.favorites);
  if (histContainer) renderHistoryCards(histContainer, store.history);

  refreshIcons();
}
