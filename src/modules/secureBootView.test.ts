// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  renderKekCard,
  renderDbCard,
  renderDbxCard,
  renderRegistryCard,
  renderBitLockerKeys,
} from "./secureBoot/renderers";
import { initializeSecureBootView, loadSecureBootStatus } from "./secureBootView";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("lucide", () => ({
  createIcons: vi.fn(),
  icons: {},
}));

describe("secureBootView & renderers", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="secureboot-guard" style="display:none;"></div>
      <div id="secureboot-main" style="display:none;">
        <span id="secureboot-status-icon"></span>
        <h3 id="secureboot-status-title"></h3>
        <p id="secureboot-status-desc"></p>
        <span id="secureboot-sb-badge"></span>
        <span id="secureboot-updates-badge"></span>
        <div id="sb-kek-body"></div>
        <div id="sb-db-body"></div>
        <div id="sb-dbx-body"></div>
        <div id="sb-registry-body"></div>
        <button id="secureboot-btn-refresh"></button>
        <button id="secureboot-btn-restart-admin"></button>
      </div>
    `;
    vi.clearAllMocks();
  });

  describe("renderKekCard", () => {
    it("renders empty state when list is empty", () => {
      const el = document.getElementById("sb-kek-body");
      renderKekCard(el, []);
      expect(el?.innerHTML).toContain("Keine KEK-Einträge");
    });

    it("renders certificate cards for valid items", () => {
      const el = document.getElementById("sb-kek-body");
      renderKekCard(el, [
        {
          subject: "Microsoft Corporation KEK 2K CA 2023",
          valid_until: "2035-10-19",
          thumbprint: "1234567890ABCDEF",
          is_2023: true,
        },
      ]);
      expect(el?.innerHTML).toContain("Microsoft Corporation KEK 2K CA 2023");
      expect(el?.innerHTML).toContain("2023 Cert");
    });
  });

  describe("renderDbCard", () => {
    it("renders empty state when list is empty", () => {
      const el = document.getElementById("sb-db-body");
      renderDbCard(el, []);
      expect(el?.innerHTML).toContain("Keine DB-Einträge");
    });

    it("renders DB certificate items", () => {
      const el = document.getElementById("sb-db-body");
      renderDbCard(el, [
        {
          subject: "Microsoft Windows Production PCA 2011",
          valid_until: "2026-10-19",
          is_2023: false,
        },
      ]);
      expect(el?.innerHTML).toContain("Microsoft Windows Production PCA 2011");
      expect(el?.innerHTML).toContain("Standard Cert");
    });
  });

  describe("renderDbxCard", () => {
    it("renders count of revoked bootloaders", () => {
      const el = document.getElementById("sb-dbx-body");
      renderDbxCard(el, 452);
      expect(el?.innerHTML).toContain("452");
      expect(el?.innerHTML).toContain("Gesperrte Bootloader-Einträge in DBX");
    });
  });

  describe("renderRegistryCard", () => {
    it("renders registry configuration status", () => {
      const el = document.getElementById("sb-registry-body");
      renderRegistryCard(el, {
        available_updates: 0x40,
        uefi_ca_2023_status: "Configured",
        has_2023_kek: true,
        has_2023_db: false,
      });
      expect(el?.innerHTML).toContain("0x40");
      expect(el?.innerHTML).toContain("2023 KEK:</b> Vorhanden");
      expect(el?.innerHTML).toContain("2023 DB:</b> Fehlt");
    });
  });

  describe("renderBitLockerKeys", () => {
    it("renders BitLocker keys list", () => {
      const container = document.createElement("div");
      renderBitLockerKeys(container, [
        { drive: "C:", key_id: "{ABCD-1234}", recovery_key: "111111-222222-333333" },
      ]);
      expect(container.innerHTML).toContain("Laufwerk C:");
      expect(container.innerHTML).toContain("111111-222222-333333");
    });
  });

  describe("initializeSecureBootView & loadSecureBootStatus", () => {
    it("shows guard when user is not admin", async () => {
      vi.mocked(invoke).mockImplementation((cmd: string) => {
        if (cmd === "is_admin") return Promise.resolve(false);
        return Promise.reject("Unknown");
      });

      await loadSecureBootStatus();

      const guard = document.getElementById("secureboot-guard");
      const main = document.getElementById("secureboot-main");
      expect(guard?.style.display).toBe("flex");
      expect(main?.style.display).toBe("none");
    });

    it("initializes event listeners and populates status", async () => {
      vi.mocked(invoke).mockImplementation((cmd: string) => {
        if (cmd === "is_admin") return Promise.resolve(true);
        if (cmd === "get_secureboot_status") {
          return Promise.resolve({
            secure_boot_enabled: true,
            overall_status: "OK",
            available_updates: 0,
            has_2023_kek: true,
            has_2023_db: true,
            kek: [{ subject: "Test KEK", is_2023: true }],
            db: [{ subject: "Test DB", is_2023: true }],
            dbx_entry_count: 120,
          });
        }
        return Promise.reject("Unknown");
      });

      initializeSecureBootView();
      await loadSecureBootStatus();

      const guard = document.getElementById("secureboot-guard");
      const main = document.getElementById("secureboot-main");
      expect(guard?.style.display).toBe("none");
      expect(main?.style.display).toBe("block");

      const title = document.getElementById("secureboot-status-title");
      expect(title?.textContent).toBe("OK");
    });

    it("resolves status description and icons correctly for various states", async () => {
      const { resolveStatusDescription, resolveStatusIcon } =
        await import("./secureBoot/viewLoader");

      const okInfo = {
        secure_boot_enabled: true,
        overall_status: "OK",
        available_updates: 0,
        has_2023_kek: true,
        has_2023_db: true,
      };
      expect(resolveStatusDescription(okInfo)).toContain("Alle UEFI 2023 Zertifikate");
      expect(resolveStatusIcon(okInfo)).toBe("✅");

      const disabledInfo = {
        secure_boot_enabled: false,
        overall_status: "Disabled",
        available_updates: 0,
        has_2023_kek: false,
        has_2023_db: false,
      };
      expect(resolveStatusDescription(disabledInfo)).toContain("deaktiviert");
      expect(resolveStatusIcon(disabledInfo)).toBe("❌");

      const warnInfo = {
        secure_boot_enabled: true,
        overall_status: "Update Required",
        available_updates: 1,
        has_2023_kek: false,
        has_2023_db: false,
      };
      expect(resolveStatusDescription(warnInfo)).toContain("2011 Zertifikate");
      expect(resolveStatusIcon(warnInfo)).toBe("⚠️");
    });
  });
});
