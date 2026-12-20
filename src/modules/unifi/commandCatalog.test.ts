import { describe, it, expect } from "vitest";
import {
  COMMANDS,
  FAMILIES,
  CATEGORY_ORDER,
  commandsFor,
  controllerHost,
  detectFamily,
  fillCommand,
  filterCommands,
  modelFromInfo,
  openPlaceholder,
  type UnifiFamily,
} from "./commandCatalog";
import { renderCommandGroups } from "./commandList";

const ids = (family: UnifiFamily) => commandsFor(family).map((command) => command.id);

describe("detectFamily", () => {
  const cases: Array<[string, UnifiFamily]> = [
    // Access points: internal codes and marketing names, AC to WiFi 7
    ["U7PG2", "ap"],
    ["UAP-AC-Pro", "ap"],
    ["UAL6", "ap"],
    ["U6-Lite", "ap"],
    ["U6-Pro", "ap"],
    ["U7-Pro-Max", "ap"],
    ["E7", "ap"],
    ["UHDIW", "ap"],
    // First generation
    ["BZ2", "legacy-ap"],
    ["U7P", "legacy-ap"],
    ["UAP-LR", "legacy-ap"],
    ["UAP-Outdoor+", "legacy-ap"],
    // Switches from US-8 to Pro Max and Enterprise
    ["US8P150", "switch"],
    ["US24P250", "switch"],
    ["USW-24", "switch"],
    ["USW-Pro-Max-48-PoE", "switch"],
    ["USW-Enterprise-24-PoE", "switch"],
    ["USW-Flex", "switch"],
    ["ECS-48-PoE", "switch"],
    // Bridges
    ["UBB", "bridge"],
    ["UBBXG", "bridge"],
    ["UDB-Pro", "bridge"],
    // Gateways and consoles
    ["UGW3", "usg"],
    ["USG-Pro-4", "usg"],
    ["UXG-Lite", "gateway"],
    ["UXGPRO", "gateway"],
    ["UDMPRO", "console"],
    ["UDM-SE", "console"],
    ["UDRULT", "console"],
    ["UCG-Max", "console"],
    ["UCK-G2-Plus", "console"],
    ["UNVR", "console"],
    // Cameras
    ["UVC G4 Pro", "camera"],
    ["UVC-AI-Pro", "camera"],
    // Without SSH
    ["USMINI", "no-ssh"],
    ["usmini2", "no-ssh"],
    ["USW-Flex-Mini", "no-ssh"],
    ["USM25G5", "no-ssh"],
    ["UPSPROUS", "no-ssh"],
    // Nothing to go by
    ["", "unknown"],
    ["Fritz!Box", "unknown"],
  ];

  it.each(cases)("%s → %s", (model, family) => {
    expect(detectFamily(model)).toBe(family);
  });

  it("treats a missing model as unknown", () => {
    expect(detectFamily(null)).toBe("unknown");
    expect(detectFamily(undefined)).toBe("unknown");
  });
});

describe("catalog", () => {
  it("has unique ids, known categories and a family for every command", () => {
    const seen = new Set<string>();
    for (const command of COMMANDS) {
      expect(seen.has(command.id), command.id).toBe(false);
      seen.add(command.id);
      expect(CATEGORY_ORDER).toContain(command.category);
      expect(command.families.length, command.id).toBeGreaterThan(0);
      expect(command.explanation.length, command.id).toBeGreaterThan(20);
    }
  });

  it("gives every family a hint and every family except SSH-less ones commands to run", () => {
    for (const family of FAMILIES) {
      expect(family.hint.length).toBeGreaterThan(20);
      const commands = commandsFor(family.id);
      expect(commands.length, family.id).toBeGreaterThan(0);
    }
    expect(ids("no-ssh")).toEqual(["set-inform"]);
  });

  it("offers swctrl only on switches and WLAN commands only on radios", () => {
    for (const family of FAMILIES) {
      const offered = ids(family.id);
      expect(offered.includes("port-show")).toBe(family.id === "switch");
      expect(offered.includes("iwconfig")).toBe(["ap", "legacy-ap", "bridge"].includes(family.id));
    }
  });

  it("keeps set-inform and info away from consoles and cameras", () => {
    for (const family of ["console", "camera"] as const) {
      expect(ids(family)).not.toContain("set-inform");
      expect(ids(family)).not.toContain("info");
    }
    expect(ids("ap")).toContain("set-inform");
    expect(ids("unknown")).toContain("info");
  });

  it("marks everything that resets, reboots or cuts power as dangerous", () => {
    for (const id of ["reboot", "factory-reset", "upgrade", "poe-restart", "unifi-restart"]) {
      expect(COMMANDS.find((command) => command.id === id)?.danger, id).toBeTruthy();
    }
  });
});

describe("filterCommands", () => {
  it("searches command, title, explanation and category", () => {
    const all = commandsFor("switch");
    expect(filterCommands(all, "poe").map((c) => c.id)).toEqual(
      expect.arrayContaining(["poe-show", "poe-restart"])
    );
    expect(filterCommands(all, "WERKSEINSTELLUNGEN").map((c) => c.id)).toEqual(["factory-reset"]);
    expect(filterCommands(all, "  ")).toHaveLength(all.length);
  });
});

describe("placeholders", () => {
  it("takes the host out of whatever the controller field holds", () => {
    expect(controllerHost("unifi.firma.local")).toBe("unifi.firma.local");
    expect(controllerHost("192.168.1.5:8080")).toBe("192.168.1.5");
    expect(controllerHost("https://unifi.firma.local:8443/inform")).toBe("unifi.firma.local");
    expect(controllerHost("")).toBeNull();
    expect(controllerHost("a;reboot")).toBeNull();
  });

  it("fills controller and inform, leaving a placeholder where a value is missing", () => {
    expect(fillCommand("ping -c 4 {controller}", { controller: "10.0.0.2", inform: null })).toBe(
      "ping -c 4 10.0.0.2"
    );
    expect(fillCommand("set-inform {inform}", { controller: null, inform: null })).toBe(
      "set-inform <inform-url>"
    );
  });

  it("finds an open placeholder, but not a shell redirect", () => {
    expect(openPlaceholder("swctrl poe restart id <port>")).toBe("<port>");
    expect(openPlaceholder("swctrl poe restart id 5")).toBeNull();
    expect(openPlaceholder("top -b -n 1 | head -n 25")).toBeNull();
  });
});

describe("modelFromInfo", () => {
  it("reads the model line of info", () => {
    expect(modelFromInfo("\nModel:       U6-Lite\nVersion:     6.6.55\n")).toBe("U6-Lite");
    expect(modelFromInfo("Status: Connected")).toBeNull();
  });
});

describe("renderCommandGroups", () => {
  it("escapes commands and disables running without a device", () => {
    const html = renderCommandGroups(commandsFor("switch"), false);
    expect(html).toContain("swctrl poe restart id &lt;port&gt;");
    expect(html).not.toContain("<port>");
    expect(html).toMatch(/data-unifi-cmd="run"[^>]*disabled/);
  });

  it("says so when nothing matches", () => {
    expect(renderCommandGroups([], true)).toContain("Kein Befehl passt");
  });
});
