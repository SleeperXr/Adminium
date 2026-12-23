// @vitest-environment jsdom
/**
 * @file profileForm.test.ts - Unit tests for IP profile form helpers
 */

import { describe, it, expect, beforeEach } from "vitest";
import { prefixToSubnetMask, suggestFromCidr, applyCidrToProfileForm } from "./profileForm";

describe("profileForm Module", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input type="radio" name="profile-mode" value="dhcp" checked />
      <input type="radio" name="profile-mode" value="static" />
      <div id="profile-static-fields" class="hidden"></div>
      <input type="text" id="profile-ip" />
      <input type="text" id="profile-mask" />
      <input type="text" id="profile-gateway" />
      <input type="text" id="profile-dns1" />
    `;
  });

  describe("prefixToSubnetMask", () => {
    it("maps /24 to 255.255.255.0", () => {
      expect(prefixToSubnetMask(24)).toBe("255.255.255.0");
    });

    it("maps /16 to 255.255.0.0", () => {
      expect(prefixToSubnetMask(16)).toBe("255.255.0.0");
    });

    it("maps /8 to 255.0.0.0", () => {
      expect(prefixToSubnetMask(8)).toBe("255.0.0.0");
    });

    it("covers every other prefix", () => {
      expect(prefixToSubnetMask(22)).toBe("255.255.252.0");
      expect(prefixToSubnetMask(25)).toBe("255.255.255.128");
      expect(prefixToSubnetMask(30)).toBe("255.255.255.252");
      expect(prefixToSubnetMask(32)).toBe("255.255.255.255");
      expect(prefixToSubnetMask(0)).toBe("0.0.0.0");
    });
  });

  describe("suggestFromCidr", () => {
    it.each([
      ["192.168.1.0/24", "192.168.1.50", 24, "192.168.1.1"],
      ["10.0.0.0/8", "10.0.0.50", 8, "10.0.0.1"],
      ["10.20.0.0/22", "10.20.0.50", 22, "10.20.0.1"],
      ["10.20.2.15/22", "10.20.2.15", 22, "10.20.0.1"],
      ["192.168.1.128/25", "192.168.1.178", 25, "192.168.1.129"],
      ["192.168.1.64/29", "192.168.1.66", 29, "192.168.1.65"],
      ["192.168.1.15", "192.168.1.15", 24, "192.168.1.1"],
      ["192.168.1.1/24", "192.168.1.1", 24, ""],
      ["10.0.0.4/31", "10.0.0.4", 31, ""],
      ["invalid", "invalid", 24, ""],
    ])("%s", (cidr, ip, prefix, gateway) => {
      expect(suggestFromCidr(cidr)).toEqual({ ip, prefix, gateway });
    });
  });

  describe("applyCidrToProfileForm", () => {
    it("switches to static mode and populates form fields", () => {
      applyCidrToProfileForm("192.168.1.0/24");

      const staticRadio = document.querySelector(
        'input[name="profile-mode"][value="static"]'
      ) as HTMLInputElement;
      const staticFields = document.getElementById("profile-static-fields");
      const ipInput = document.getElementById("profile-ip") as HTMLInputElement;
      const maskInput = document.getElementById("profile-mask") as HTMLInputElement;
      const gwInput = document.getElementById("profile-gateway") as HTMLInputElement;
      const dnsInput = document.getElementById("profile-dns1") as HTMLInputElement;

      expect(staticRadio.checked).toBe(true);
      expect(staticFields?.classList.contains("hidden")).toBe(false);
      expect(ipInput.value).toBe("192.168.1.50");
      expect(maskInput.value).toBe("255.255.255.0");
      expect(gwInput.value).toBe("192.168.1.1");
      expect(dnsInput.value).toBe("192.168.1.1");
    });
  });
});
