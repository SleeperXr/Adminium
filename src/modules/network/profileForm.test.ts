// @vitest-environment jsdom
/**
 * @file profileForm.test.ts - Unit tests for IP profile form helpers
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  calculateSuggestedIp,
  prefixToSubnetMask,
  calculateSuggestedGateway,
  applyCidrToProfileForm,
} from "./profileForm";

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

  describe("calculateSuggestedIp", () => {
    it("converts network .0 address to .50", () => {
      expect(calculateSuggestedIp("192.168.1.0")).toBe("192.168.1.50");
      expect(calculateSuggestedIp("10.0.0.0")).toBe("10.0.0.50");
    });

    it("leaves host IP intact", () => {
      expect(calculateSuggestedIp("192.168.1.15")).toBe("192.168.1.15");
    });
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

    it("defaults other prefixes to /24 mask", () => {
      expect(prefixToSubnetMask(28)).toBe("255.255.255.0");
    });
  });

  describe("calculateSuggestedGateway", () => {
    it("generates .1 gateway address from IP", () => {
      expect(calculateSuggestedGateway("192.168.178.50")).toBe("192.168.178.1");
      expect(calculateSuggestedGateway("10.20.30.40")).toBe("10.20.30.1");
    });

    it("returns null for malformed IPs", () => {
      expect(calculateSuggestedGateway("invalid")).toBeNull();
      expect(calculateSuggestedGateway("192.168")).toBeNull();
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
