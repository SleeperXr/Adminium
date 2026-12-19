/**
 * @file adapterFavorites.ts - Quick IP Favorites for the Tools Drawer Widget
 *
 * Shows the same favourites as the IP-Profile tab, read through
 * ipProfileService from config/ip_profiles.json. The widget used to read the
 * localStorage key "ip_favorites", which nothing in the application ever
 * wrote, so its list was always empty. localStorage would not survive anyway:
 * every run now gets a fresh, process-private WebView2 data folder.
 */

import { escapeHtml } from "../../utils/html";
import { loadProfileStore } from "../network/ipProfileService";
import { calculateSuggestedGateway, calculateSuggestedIp } from "../network/profileForm";

/** Splits a favourite such as "192.168.100.0/24" into widget field values. */
export function favoriteToWidgetValues(favorite: string): {
  ip: string;
  mask: string;
  gateway: string;
} {
  const [base, prefix] = favorite.trim().split("/");
  const baseIp = (base || "").trim();
  return {
    ip: calculateSuggestedIp(baseIp),
    // A bare prefix is accepted by the shared validation and the backend, so
    // any prefix works rather than only /8, /16 and /24.
    mask: (prefix || "24").trim(),
    gateway: calculateSuggestedGateway(baseIp) || "",
  };
}

function renderFavoriteCard(favorite: string): string {
  const safe = escapeHtml(favorite);
  return `
    <div class="profile-item-card" style="display: flex; justify-content: space-between; align-items: center;">
      <span style="font-family: monospace; font-weight: 700; color: var(--accent);">${safe}</span>
      <button class="btn btn-secondary btn-small apply-widget-fav-btn" data-fav="${safe}" style="padding: 2px 6px; font-size: 10px;">
        Übernehmen
      </button>
    </div>
  `;
}

function applyFavoriteToWidgetInputs(favorite: string): void {
  const { ip, mask, gateway } = favoriteToWidgetValues(favorite);

  const dhcpToggle = document.getElementById("widget-dhcp-toggle") as HTMLInputElement | null;
  const staticFields = document.getElementById("widget-static-fields");
  if (dhcpToggle) dhcpToggle.checked = false;
  if (staticFields) staticFields.classList.remove("hidden");

  const fields: Record<string, string> = {
    "widget-ip": ip,
    "widget-mask": mask,
    "widget-gateway": gateway,
    "widget-dns1": gateway,
  };
  for (const [id, value] of Object.entries(fields)) {
    const input = document.getElementById(id) as HTMLInputElement | null;
    if (input) input.value = value;
  }
}

export async function loadWidgetFavorites(): Promise<void> {
  const container = document.getElementById("widget-favorites-list");
  if (!container) return;

  try {
    const { favorites } = await loadProfileStore();

    if (favorites.length === 0) {
      container.innerHTML = `<div style="font-size: 11px; color: var(--text-muted); padding: 8px; text-align: center;">Keine Favoriten gespeichert. Favoriten werden im Tab „IP-Profile" gepflegt.</div>`;
      return;
    }

    container.innerHTML = favorites.map(renderFavoriteCard).join("");
    container.querySelectorAll(".apply-widget-fav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyFavoriteToWidgetInputs(btn.getAttribute("data-fav") || "");
      });
    });
  } catch (err) {
    console.error("Failed to load widget favorites:", err);
  }
}
