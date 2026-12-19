import { updateAdapterLiveStatus } from "./adapterLiveStatus";

let isIpProfileListenersInitialized = false;

export function calculateSuggestedIp(baseIp: string): string {
  if (baseIp.endsWith(".0")) {
    return baseIp.replace(/\.0$/, ".50");
  }
  return baseIp;
}

export function prefixToSubnetMask(prefix: number): string {
  switch (prefix) {
    case 8:
      return "255.0.0.0";
    case 16:
      return "255.255.0.0";
    case 24:
    default:
      return "255.255.255.0";
  }
}

export function calculateSuggestedGateway(baseIp: string): string | null {
  if (!baseIp.includes(".")) return null;
  const octets = baseIp.split(".");
  if (octets.length < 4) return null;
  return `${octets[0]}.${octets[1]}.${octets[2]}.1`;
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

function fillStaticInputs(suggestedIp: string, subnetMask: string, defaultGw: string | null): void {
  const ipInput = document.getElementById("profile-ip") as HTMLInputElement | null;
  const maskInput = document.getElementById("profile-mask") as HTMLInputElement | null;
  const gwInput = document.getElementById("profile-gateway") as HTMLInputElement | null;
  const dnsInput = document.getElementById("profile-dns1") as HTMLInputElement | null;

  if (ipInput) ipInput.value = suggestedIp;
  if (maskInput) maskInput.value = subnetMask;
  if (gwInput && defaultGw) {
    gwInput.value = defaultGw;
    if (dnsInput) dnsInput.value = defaultGw;
  }
}

export function applyCidrToProfileForm(cidrOrIp: string): void {
  activateStaticMode();

  const parts = cidrOrIp.split("/");
  const baseIp = parts[0].trim();
  const prefix = parts[1] ? parseInt(parts[1].trim(), 10) : 24;

  const suggestedIp = calculateSuggestedIp(baseIp);
  const subnetMask = prefixToSubnetMask(prefix);
  const defaultGw = calculateSuggestedGateway(baseIp);

  fillStaticInputs(suggestedIp, subnetMask, defaultGw);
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
