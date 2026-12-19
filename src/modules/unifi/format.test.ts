import { describe, it, expect } from "vitest";
import { deviceLabel, deviceState, filterDevices, formatUptime, searchSummary } from "./format";
import type { UnifiDevice } from "../../bindings/UnifiDevice";

function device(overrides: Partial<UnifiDevice> = {}): UnifiDevice {
  return {
    mac: "78:8A:20:01:02:03",
    ip: "192.168.1.20",
    name: "AP-Empfang",
    model: "U6-Lite",
    firmware: "6.6.55",
    uptime_secs: 3725,
    adopted: true,
    discovered: true,
    ...overrides,
  };
}

describe("formatUptime", () => {
  it("shows the two largest units", () => {
    expect(formatUptime(59)).toBe("59 s");
    expect(formatUptime(60)).toBe("1 min");
    expect(formatUptime(3725)).toBe("1 h 2 min");
    expect(formatUptime(90_000)).toBe("1 T 1 h");
    expect(formatUptime(0)).toBe("0 s");
  });

  it("shows a dash when the device did not report it", () => {
    expect(formatUptime(null)).toBe("–");
  });
});

describe("deviceState", () => {
  it("names the three states a device can report", () => {
    expect(deviceState(device({ adopted: true }))).toEqual({ label: "Adoptiert", tone: "success" });
    expect(deviceState(device({ adopted: false }))).toEqual({
      label: "Werkszustand",
      tone: "warning",
    });
    expect(deviceState(device({ adopted: null }))).toEqual({ label: "Unbekannt", tone: "info" });
  });

  it("says so when a device is only known from its MAC, and explains why", () => {
    const state = deviceState(device({ discovered: false, adopted: null }));
    expect(state.label).toBe("Nur per MAC");
    expect(state.hint).toContain("adoptierten Geräten");
  });
});

describe("searchSummary", () => {
  it("counts the devices and how many of them stayed silent", () => {
    const silent = device({ discovered: false });
    expect(searchSummary([])).toBe("Kein UniFi-Gerät gefunden.");
    expect(searchSummary([device()])).toBe("1 Gerät gefunden.");
    expect(searchSummary([device(), device()])).toBe("2 Geräte gefunden.");
    expect(searchSummary([device(), silent, silent])).toBe(
      "3 Geräte gefunden, 2 davon nur an der MAC erkannt."
    );
    expect(searchSummary([silent])).toBe("1 Gerät gefunden, nur an der MAC erkannt.");
  });
});

describe("deviceLabel", () => {
  it("prefers the name, then the model, then the bare address", () => {
    expect(deviceLabel(device())).toBe("AP-Empfang (192.168.1.20)");
    expect(deviceLabel(device({ name: null }))).toBe("U6-Lite (192.168.1.20)");
    expect(deviceLabel(device({ name: null, model: null }))).toBe("192.168.1.20");
  });
});

describe("filterDevices", () => {
  const devices = [
    device(),
    device({
      mac: "78:8A:20:AA:BB:CC",
      ip: "192.168.1.21",
      name: "Switch-Keller",
      model: "USW-24",
    }),
  ];

  it("returns everything for an empty query", () => {
    expect(filterDevices(devices, "  ")).toHaveLength(2);
  });

  it("matches name, model, address, MAC and firmware without regard to case", () => {
    expect(filterDevices(devices, "keller").map((d) => d.ip)).toEqual(["192.168.1.21"]);
    expect(filterDevices(devices, "u6")).toHaveLength(1);
    expect(filterDevices(devices, "1.21")).toHaveLength(1);
    expect(filterDevices(devices, "aa:bb")).toHaveLength(1);
    expect(filterDevices(devices, "6.6.55")).toHaveLength(2);
    expect(filterDevices(devices, "gibt-es-nicht")).toHaveLength(0);
  });

  it("copes with devices that reported almost nothing", () => {
    const bare = device({ name: null, model: null, firmware: null });
    expect(filterDevices([bare], "192.168")).toHaveLength(1);
  });
});
