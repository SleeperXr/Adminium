// @vitest-environment jsdom
/**
 * @file scannerTable.test.ts - Unit tests for the Network Host Scan Results Table
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const openUrlMock = vi.fn((_url: string) => Promise.resolve());
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => openUrlMock(url),
}));

import {
  renderNetworkTable,
  getNetworkHostsMap,
  openWebTarget,
  diagnoseTarget,
  resetNetworkTableActionsBinding,
  resetNetworkTableControls,
  describeHostNames,
  compareHosts,
  matchesHostFilter,
} from "./scannerTable";

/** Builds the DOM the renderer and the diagnostics hand-off depend on. */
function buildDom(): void {
  document.body.innerHTML = `
    <button class="nav-item" data-tab="network"></button>
    <button class="sub-tab-btn" data-subtab="diagnose"></button>
    <button class="diag-tab-btn" data-diagtab="ping"></button>
    <button class="diag-tab-btn" data-diagtab="traceroute"></button>
    <input id="ping-target" />
    <button id="ping-start-btn"></button>
    <input id="trace-target" />
    <button id="trace-start-btn"></button>
    <div id="status-text">bereit</div>
    <table><tbody id="net-table-body"></tbody></table>
  `;
}

function addHost(host: Record<string, unknown>): void {
  getNetworkHostsMap().set(host.ip as string, host);
}

describe("scannerTable module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getNetworkHostsMap().clear();
    resetNetworkTableActionsBinding();
    buildDom();
  });

  it("renders the empty state when no hosts were found", () => {
    renderNetworkTable();
    const body = document.getElementById("net-table-body");
    expect(body?.querySelector(".empty-state")).not.toBeNull();
    expect(body?.textContent).toContain("Keine Hosts gefunden");
  });

  it("emits no inline event handlers", () => {
    addHost({ ip: "192.168.1.10", mac: "AA:BB:CC:DD:EE:FF", ports: ["80"], status: "Online" });
    renderNetworkTable();

    // Inline handlers are what forced 'unsafe-inline' into the CSP and what
    // silently broke when the window.* functions were removed.
    const html = document.getElementById("net-table-body")?.innerHTML || "";
    expect(html).not.toMatch(/\son[a-z]+=/);
    expect(html).not.toContain("window.");
  });

  it("renders one action trigger per capability", () => {
    addHost({ ip: "192.168.1.10", mac: "AA:BB:CC:DD:EE:FF", ports: ["80"], status: "Online" });
    addHost({ ip: "192.168.1.11", mac: "11:22:33:44:55:66", ports: ["22"], status: "Online" });
    renderNetworkTable();

    const body = document.getElementById("net-table-body");
    // The web button only appears for hosts exposing 80/443.
    expect(body?.querySelectorAll('[data-net-action="open-web"]').length).toBe(1);
    expect(body?.querySelectorAll('[data-net-action="ping"]').length).toBe(2);
    expect(body?.querySelectorAll('[data-net-action="traceroute"]').length).toBe(2);
    expect(body?.querySelectorAll('[data-net-action="copy-ip"]').length).toBe(2);
  });

  it("escapes scan data so it cannot break out of markup", () => {
    // Hostnames come from reverse DNS on the customer network, so they are
    // attacker-influenced input reaching innerHTML.
    addHost({
      ip: "192.168.1.12",
      mac: "AA:BB:CC:DD:EE:FF",
      hostname: '"><img src=x onerror=alert(1)>',
      vendor: "<script>alert(2)</script>",
      ports: [],
      status: "Online",
    });
    renderNetworkTable();

    const body = document.getElementById("net-table-body");
    // No element is created: the payload survives only as inert text, which is
    // why the raw string is still readable in textContent.
    expect(body?.querySelector("img")).toBeNull();
    expect(body?.querySelector("script")).toBeNull();
    expect(body?.textContent).toContain('"><img src=x onerror=alert(1)>');
  });

  it("escapes quotes so scan data cannot break out of an attribute", () => {
    // The values are also interpolated into data-net-value="..."; without quote
    // escaping a crafted value would close the attribute and inject its own.
    addHost({
      ip: '10.0.0.1" onmouseover="alert(1)',
      mac: "",
      ports: [],
      status: "Online",
    });
    renderNetworkTable();

    const cell = document.querySelector('[data-net-action="copy-ip"]') as HTMLElement;
    // The payload stays one attribute value and spawns no second attribute.
    expect(cell.getAttribute("data-net-value")).toBe('10.0.0.1" onmouseover="alert(1)');
    expect(cell.getAttribute("onmouseover")).toBeNull();
    expect(cell.attributes.length).toBe(4); // style, title, data-net-action, data-net-value
  });

  it("starts a ping for the clicked host", () => {
    addHost({ ip: "192.168.1.20", mac: "", ports: [], status: "Online" });
    renderNetworkTable();

    const startBtn = document.getElementById("ping-start-btn") as HTMLButtonElement;
    const clicked = vi.fn();
    startBtn.addEventListener("click", clicked);

    (document.querySelector('[data-net-action="ping"]') as HTMLElement).click();

    expect((document.getElementById("ping-target") as HTMLInputElement).value).toBe("192.168.1.20");
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("starts a traceroute for the clicked host", () => {
    addHost({ ip: "192.168.1.21", mac: "", ports: [], status: "Online" });
    renderNetworkTable();

    const startBtn = document.getElementById("trace-start-btn") as HTMLButtonElement;
    const clicked = vi.fn();
    startBtn.addEventListener("click", clicked);

    (document.querySelector('[data-net-action="traceroute"]') as HTMLElement).click();

    expect((document.getElementById("trace-target") as HTMLInputElement).value).toBe(
      "192.168.1.21"
    );
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("opens the web target through the system browser", () => {
    addHost({ ip: "192.168.1.22", mac: "", ports: ["443"], status: "Online" });
    renderNetworkTable();

    (document.querySelector('[data-net-action="open-web"]') as HTMLElement).click();

    expect(openUrlMock).toHaveBeenCalledWith("http://192.168.1.22");
  });

  it("copies the IP and confirms it in the status bar", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    addHost({ ip: "192.168.1.23", mac: "", ports: [], status: "Online" });
    renderNetworkTable();

    (document.querySelector('[data-net-action="copy-ip"]') as HTMLElement).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("192.168.1.23"));
    await vi.waitFor(() =>
      expect(document.getElementById("status-text")?.textContent).toBe("IP kopiert: 192.168.1.23")
    );
  });

  it("reports a failed clipboard write instead of silently doing nothing", async () => {
    const writeText = vi.fn(() => Promise.reject(new Error("denied")));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    addHost({ ip: "192.168.1.24", mac: "", ports: [], status: "Online" });
    renderNetworkTable();

    (document.querySelector('[data-net-action="copy-ip"]') as HTMLElement).click();
    await vi.waitFor(() =>
      expect(document.getElementById("status-text")?.textContent).toBe("Kopieren fehlgeschlagen.")
    );
  });

  it("keeps actions working after the table is re-rendered", () => {
    addHost({ ip: "192.168.1.30", mac: "", ports: [], status: "Online" });
    renderNetworkTable();

    // A scan update rebuilds every row via innerHTML; a delegated listener on
    // the container must survive that, per-row listeners would not.
    getNetworkHostsMap().clear();
    addHost({ ip: "192.168.1.31", mac: "", ports: [], status: "Online" });
    renderNetworkTable();

    const startBtn = document.getElementById("ping-start-btn") as HTMLButtonElement;
    const clicked = vi.fn();
    startBtn.addEventListener("click", clicked);

    (document.querySelector('[data-net-action="ping"]') as HTMLElement).click();

    expect((document.getElementById("ping-target") as HTMLInputElement).value).toBe("192.168.1.31");
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("exposes the diagnostics hand-off directly", () => {
    buildDom();
    diagnoseTarget("10.0.0.5", "ping");
    expect((document.getElementById("ping-target") as HTMLInputElement).value).toBe("10.0.0.5");

    openWebTarget("10.0.0.6");
    expect(openUrlMock).toHaveBeenCalledWith("http://10.0.0.6");
  });
});

describe("scan result presentation", () => {
  function buildTableDom(): void {
    document.body.innerHTML = `
      <span id="net-host-count"></span>
      <input id="net-host-filter" />
      <table id="net-scan-table">
        <thead><tr>
          <th class="sortable" data-sort="status"></th>
          <th class="sortable" data-sort="name"></th>
          <th class="sortable asc" data-sort="ip"></th>
          <th class="sortable" data-sort="vendor"></th>
          <th class="sortable" data-sort="mac"></th>
          <th class="sortable" data-sort="rtt"></th>
          <th class="sortable" data-sort="ports"></th>
        </tr></thead>
        <tbody id="net-table-body"></tbody>
      </table>
    `;
  }

  const rowIps = () =>
    Array.from(document.querySelectorAll("#net-table-body tr")).map((r) =>
      r.getAttribute("data-ip")
    );

  beforeEach(() => {
    getNetworkHostsMap().clear();
    resetNetworkTableActionsBinding();
    resetNetworkTableControls();
    buildTableDom();
    addHost({
      ip: "192.168.100.251",
      hostname: "HomeNas",
      netbios_name: "HOMENAS",
      workgroup: "WORKGROUP",
      dns_name: "host1.example.com",
      mdns_name: "HomeNas",
      mac: "00:11:32:00:00:DB",
      vendor: "Synology",
      status: "Online",
      rtt_ms: 4,
    });
    addHost({
      ip: "192.168.100.10",
      hostname: "pve2.example.lan",
      dns_name: "pve2.example.lan",
      mac: "A4:BB:6D:7B:17:24",
      vendor: "Dell Inc.",
      status: "Online",
      rtt_ms: 140,
    });
    addHost({
      ip: "192.168.100.26",
      hostname: "-",
      mac: "02:31:84:51:AD:1C",
      vendor: "Private MAC (zufällig/virtuell)",
      status: "Online",
    });
  });

  it("shows the other names a host goes by under the main one", () => {
    const names = describeHostNames(getNetworkHostsMap().get("192.168.100.251"));
    expect(names.primary).toBe("HomeNas");
    expect(names.secondary).toBe("host1.example.com · WORKGROUP");
    expect(names.tooltip).toContain("NetBIOS: HOMENAS");

    // A short mDNS name that is just the DNS host label adds nothing.
    expect(
      describeHostNames({
        ip: "1.2.3.4",
        hostname: "kyo.example.lan",
        dns_name: "kyo.example.lan",
        mdns_name: "kyo",
      }).secondary
    ).toBe("");
  });

  it("renders latency, the no-ping hint and a muted private MAC", () => {
    renderNetworkTable();
    const body = document.getElementById("net-table-body")!;
    expect(body.querySelector('[data-ip="192.168.100.251"] .net-rtt.fast')?.textContent).toBe(
      "4 ms"
    );
    expect(body.querySelector('[data-ip="192.168.100.10"] .net-rtt.slow')).not.toBeNull();
    expect(body.querySelector('[data-ip="192.168.100.26"] .net-rtt.no-ping')).not.toBeNull();
    expect(
      body.querySelector('[data-ip="192.168.100.26"] .net-value-muted')?.textContent
    ).toContain("Private MAC");
    expect(body.querySelector('[data-ip="192.168.100.26"] .net-name-empty')).not.toBeNull();
  });

  it("sorts by IP numerically and by the clicked column", () => {
    renderNetworkTable();
    expect(rowIps()).toEqual(["192.168.100.10", "192.168.100.26", "192.168.100.251"]);

    const nameHeader = document.querySelector('th[data-sort="name"]') as HTMLElement;
    nameHeader.click();
    // Hosts without a name go last, whatever the direction.
    expect(rowIps()).toEqual(["192.168.100.251", "192.168.100.10", "192.168.100.26"]);
    expect(nameHeader.classList.contains("asc")).toBe(true);

    nameHeader.click();
    expect(rowIps()).toEqual(["192.168.100.10", "192.168.100.251", "192.168.100.26"]);
    expect(nameHeader.classList.contains("desc")).toBe(true);

    (document.querySelector('th[data-sort="rtt"]') as HTMLElement).click();
    expect(rowIps()).toEqual(["192.168.100.251", "192.168.100.10", "192.168.100.26"]);
  });

  it("filters across names, vendor and MAC and counts what is shown", () => {
    renderNetworkTable();
    expect(document.getElementById("net-host-count")?.textContent).toBe("3 Hosts");

    const filter = document.getElementById("net-host-filter") as HTMLInputElement;
    filter.value = "host1";
    filter.dispatchEvent(new Event("input"));
    expect(rowIps()).toEqual(["192.168.100.251"]);
    expect(document.getElementById("net-host-count")?.textContent).toBe("1 von 3 Hosts");

    expect(matchesHostFilter(getNetworkHostsMap().get("192.168.100.10"), "a4:bb")).toBe(true);
    expect(matchesHostFilter(getNetworkHostsMap().get("192.168.100.10"), "synology")).toBe(false);

    filter.value = "gibtsnicht";
    filter.dispatchEvent(new Event("input"));
    expect(document.getElementById("net-table-body")?.textContent).toContain("Kein Host passt");
  });

  it("orders offline hosts after online ones when sorting by status", () => {
    addHost({ ip: "192.168.100.1", hostname: "alt", status: "Offline" });
    const hosts = Array.from(getNetworkHostsMap().values());
    const sorted = [...hosts].sort((a, b) => compareHosts(a, b, "status"));
    expect(sorted[sorted.length - 1].ip).toBe("192.168.100.1");
    renderNetworkTable();
    expect(
      document.querySelector('[data-ip="192.168.100.1"]')?.classList.contains("is-offline")
    ).toBe(true);
    expect(document.getElementById("net-host-count")?.textContent).toBe("4 Hosts · 3 online");
  });
});
