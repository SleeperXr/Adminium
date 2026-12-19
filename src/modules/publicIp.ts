/**
 * @file publicIp.ts - Single source for the public (WAN) IP address
 *
 * The dashboard card and the "Netzwerk Global" card in the system view both
 * show the public IP. It is fetched once at startup; whichever card is on
 * screen when the answer arrives is updated, and a card drawn later reads the
 * cached value instead of waiting for an update that never comes.
 */

const PUBLIC_IP_ELEMENT_IDS = ["db-public-ip-val", "public-ip-val"];

let publicIpAddress = "";

export function getPublicIp(): string {
  return publicIpAddress;
}

export function setPublicIp(ip: string): void {
  publicIpAddress = ip;
  for (const id of PUBLIC_IP_ELEMENT_IDS) {
    const el = document.getElementById(id);
    if (el) el.textContent = ip || "N/A";
  }
}
