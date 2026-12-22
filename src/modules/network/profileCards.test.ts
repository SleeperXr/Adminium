// @vitest-environment jsdom
/**
 * @file profileCards.test.ts - Unit Tests for IP Favorites & History Cards
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  renderFavoritesCards,
  renderHistoryCards,
  applyHistoryValue,
  loadFavoritesAndHistory,
} from "./profileCards";
import * as service from "./ipProfileService";
import * as profileForm from "./profileForm";

vi.mock("./ipProfileService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipProfileService")>()),
  addFavorite: vi.fn(() => Promise.resolve()),
  removeFavorite: vi.fn(() => Promise.resolve()),
  removeHistoryEntry: vi.fn(() => Promise.resolve()),
  loadProfileStore: vi.fn(() => Promise.resolve({ favorites: [], history: [] })),
  getCachedStore: vi.fn(() => ({ favorites: [], history: [] })),
}));

vi.mock("./profileForm", () => ({
  applyCidrToProfileForm: vi.fn(),
  applyStaticValuesToForm: vi.fn(),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

describe("profileCards Module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="favorites-list-container"></div>
      <div id="history-list-container"></div>
      <input id="favorites-new-ip" value="" />
      <button id="favorites-add-btn"></button>
      <input type="radio" name="profile-mode" value="dhcp" />
      <input type="radio" name="profile-mode" value="static" checked />
    `;
    vi.clearAllMocks();
    localStorage.clear();
  });

  describe("renderFavoritesCards", () => {
    it("renders empty state message when favorites array is empty", () => {
      const container = document.getElementById("favorites-list-container")!;
      renderFavoritesCards(container, []);
      expect(container.textContent).toContain("Keine Favoriten gespeichert");
    });

    it("renders favorite items with apply and remove buttons", () => {
      const container = document.getElementById("favorites-list-container")!;
      renderFavoritesCards(container, ["192.168.1.1/24", "10.0.0.1/24"]);

      expect(container.querySelectorAll(".profile-item-card").length).toBe(2);
      expect(container.textContent).toContain("192.168.1.1/24");
      expect(container.textContent).toContain("10.0.0.1/24");

      const applyBtns = container.querySelectorAll<HTMLButtonElement>(".apply-fav-btn");
      applyBtns[0].click();
      expect(profileForm.applyCidrToProfileForm).toHaveBeenCalledWith("192.168.1.1/24");
    });

    it("removes a favorite through the shared service, not localStorage", () => {
      // Persistence lives in the backend store so it travels with the portable
      // exe; the card only reports which entry to drop.
      const container = document.getElementById("favorites-list-container")!;
      renderFavoritesCards(container, ["192.168.1.1/24", "10.0.0.1/24"]);

      const removeBtns = container.querySelectorAll<HTMLButtonElement>(".remove-fav-btn");
      removeBtns[1].click();

      expect(service.removeFavorite).toHaveBeenCalledWith(1);
    });
  });

  describe("applyHistoryValue", () => {
    it("switches to DHCP mode when history value contains (DHCP)", () => {
      const dhcpRadio = document.querySelector<HTMLInputElement>(
        'input[name="profile-mode"][value="dhcp"]'
      )!;
      let changeFired = false;
      dhcpRadio.addEventListener("change", () => {
        changeFired = true;
      });

      applyHistoryValue("DHCP (DHCP)");

      expect(dhcpRadio.checked).toBe(true);
      expect(changeFired).toBe(true);
      expect(profileForm.applyCidrToProfileForm).not.toHaveBeenCalled();
    });

    it("extracts clean IP and applies CIDR to profile form when static", () => {
      applyHistoryValue("192.168.1.100/24 (Static)");

      expect(profileForm.applyCidrToProfileForm).toHaveBeenCalledWith("192.168.1.100/24");
    });
  });

  it("restores a history entry with its own mask and gateway", () => {
    applyHistoryValue("10.20.1.5 / 255.255.252.0, Gateway 10.20.0.1, DNS 10.20.0.2 (Statisch)");

    expect(profileForm.applyStaticValuesToForm).toHaveBeenCalledWith({
      ip: "10.20.1.5",
      mask: "255.255.252.0",
      gateway: "10.20.0.1",
      dns1: "10.20.0.2",
      dns2: "",
    });
    expect(profileForm.applyCidrToProfileForm).not.toHaveBeenCalled();
  });

  it("keeps the mask of an entry from an older version", () => {
    applyHistoryValue("10.20.1.5 / 255.255.252.0 (Statisch)");
    expect(profileForm.applyCidrToProfileForm).toHaveBeenCalledWith("10.20.1.5/22");
  });

  describe("renderHistoryCards", () => {
    it("renders empty state message when history array is empty", () => {
      const container = document.getElementById("history-list-container")!;
      renderHistoryCards(container, []);
      expect(container.textContent).toContain("Kein Verlauf vorhanden");
    });

    it("renders history cards and applies values on click", () => {
      const container = document.getElementById("history-list-container")!;
      renderHistoryCards(container, ["192.168.10.5/24"]);

      const applyBtn = container.querySelector<HTMLButtonElement>(".apply-hist-btn")!;
      applyBtn.click();

      expect(profileForm.applyCidrToProfileForm).toHaveBeenCalledWith("192.168.10.5/24");
    });
  });

  describe("loadFavoritesAndHistory", () => {
    it("loads and renders both favorites and history into DOM containers", async () => {
      vi.mocked(service.getCachedStore).mockReturnValue({
        favorites: ["172.16.0.1/16"],
        history: ["192.168.1.1/24"],
      });

      await loadFavoritesAndHistory();

      const favContainer = document.getElementById("favorites-list-container")!;
      const histContainer = document.getElementById("history-list-container")!;

      expect(favContainer.textContent).toContain("172.16.0.1/16");
      expect(histContainer.textContent).toContain("192.168.1.1/24");
    });
  });
});
