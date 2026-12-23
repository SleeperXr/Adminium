import { updateAdapterLiveStatus } from "./adapterLiveStatus";

let isIpProfileListenersInitialized = false;

export function prefixToSubnetMask(prefix: number): string {
  const known = Number.isInteger(prefix) && prefix >= 0 && prefix <= 32 ? prefix : 24;
  return [0, 8, 16, 24]
    .map((start) => 256 - 2 ** (8 - Math.min(8, Math.max(0, known - start))))
    .join(".");
}

function intToIpv4(value: number): string {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join(".");
}

export interface CidrSuggestion {
  ip: string;
  prefix: number;
  /** First address of the subnet, empty if there is no room for a gateway. */
  gateway: string;
}

/**
 * Form values for a favourite such as "192.168.1.0/24" or "10.0.0.7/22".
 *
 * A network address becomes a free-looking host in it: .50, or the second
 * address in subnets too small for that. A host address stays as it is.
 * Without a prefix /24 is assumed.
 */
export function suggestFromCidr(cidrOrIp: string): CidrSuggestion {
  const [base, prefixText] = cidrOrIp.split("/").map((part) => part.trim());
  const parsed = prefixText ? Number(prefixText) : 24;
  const prefix = Number.isInteger(parsed) && parsed >= 0 && parsed <= 32 ? parsed : 24;

  const octets = base.split(".").map(Number);
  const isIpv4 = octets.length === 4 && octets.every((o) => o >= 0 && o <= 255);
  if (!isIpv4 || prefix > 30) return { ip: base, prefix, gateway: "" };

  const size = 2 ** (32 - prefix);
  const address = octets.reduce((acc, octet) => acc * 256 + octet, 0);
  const network = address - (address % size);
  const host = address === network ? network + (size > 51 ? 50 : 2) : address;
  return {
    ip: intToIpv4(host),
    prefix,
    gateway: host === network + 1 ? "" : intToIpv4(network + 1),
  };
}

function activateStaticMode(): void {
  const modeRadioStatic = document.querySelector(
    'input[name="profile-mode"][value="static"]'
  ) as HTMLInputElement | null;
  if (modeRadioStatic) {
    modeRadioStatic.checked = true;
    modeRadioStatic.dispatchEvent(new Event("change"));
  }

  const staticFields = document.getElementById("profile-static-fields");
  if (staticFields) staticFields.classList.remove("hidden");
}

type StaticInputs = Partial<Record<"ip" | "mask" | "gateway" | "dns1" | "dns2", string>>;

function fillStaticInputs(values: StaticInputs): void {
  for (const [field, value] of Object.entries(values)) {
    const input = document.getElementById(`profile-${field}`) as HTMLInputElement | null;
    if (input) input.value = value;
  }
}

/** Fills the form with exactly the given values; missing ones are cleared. */
export function applyStaticValuesToForm(values: StaticInputs): void {
  activateStaticMode();
  fillStaticInputs({ gateway: "", dns1: "", dns2: "", ...values });
}

export function applyCidrToProfileForm(cidrOrIp: string): void {
  activateStaticMode();

  const { ip, prefix, gateway } = suggestFromCidr(cidrOrIp);
  fillStaticInputs({ ip, mask: prefixToSubnetMask(prefix), gateway, dns1: gateway });
}

export function ensureIpProfileListenersInitialized(): void {
  if (isIpProfileListenersInitialized) return;
  isIpProfileListenersInitialized = true;

  document.getElementById("profile-select-adapter")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value;
    updateAdapterLiveStatus(val);
  });

  document.querySelectorAll('input[name="profile-mode"]').forEach((input) => {
    input.addEventListener("change", (e) => {
      const mode = (e.target as HTMLInputElement).value;
      const staticFields = document.getElementById("profile-static-fields");
      if (staticFields) {
        if (mode === "static") {
          staticFields.classList.remove("hidden");
        } else {
          staticFields.classList.add("hidden");
        }
      }
    });
  });
}
