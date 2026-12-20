// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import viewHtml from "../views/unifi.html?raw";
import type { UnifiDevice } from "../bindings/UnifiDevice";
import type { SshOutput } from "../bindings/SshOutput";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("lucide", () => ({ createIcons: vi.fn(), icons: {} }));

import { initializeUnifiView, resetUnifiViewForTests } from "./unifiView";

const AP: UnifiDevice = {
  mac: "78:8A:20:01:02:03",
  ip: "192.168.1.20",
  name: "AP-Empfang",
  model: "U6-Lite",
  firmware: "6.6.55",
  uptime_secs: 3725,
  adopted: false,
  discovered: true,
};
const SWITCH: UnifiDevice = {
  mac: "78:8A:20:AA:BB:CC",
  ip: "192.168.1.21",
  name: "Switch-Keller",
  model: "USW-24",
  firmware: "7.0.50",
  uptime_secs: 90_000,
  adopted: true,
  discovered: true,
};
const OUTPUT: SshOutput = {
  command: "info",
  stdout: "Model: U6-Lite\nStatus: Unknown",
  stderr: "",
  exit_code: 0,
  host_key: "SHA256:abc",
  via_tls: false,
};

type Handler = (args: Record<string, unknown>) => unknown;

/** Routes `invoke` calls by command name; an unexpected command fails the test. */
function respond(handlers: Record<string, Handler>): void {
  invokeMock.mockImplementation((command: string, args: Record<string, unknown> = {}) => {
    const handler = handlers[command];
    if (!handler) return Promise.reject(new Error(`unexpected command ${command}`));
    try {
      return Promise.resolve(handler(args));
    } catch (err) {
      return Promise.reject(err);
    }
  });
}

function callsTo(command: string): Record<string, unknown>[] {
  return invokeMock.mock.calls.filter((call) => call[0] === command).map((call) => call[1]);
}

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fill(id: string, value: string): void {
  const input = el<HTMLInputElement>(id);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function search(devices: UnifiDevice[] = [AP, SWITCH]): Promise<void> {
  respond({ discover_unifi_devices: () => devices });
  el("unifi-search-btn").click();
  await flush();
}

function rowButton(mac: string, action: string): HTMLButtonElement {
  return document.querySelector(
    `[data-unifi-action="${action}"][data-unifi-mac="${mac}"]`
  ) as HTMLButtonElement;
}

describe("unifiView", () => {
  let confirmSpy: MockInstance<(message?: string) => boolean>;

  beforeEach(() => {
    document.body.innerHTML = `<div id="unifi-view">${viewHtml}</div><span id="status-text"></span>`;
    invokeMock.mockReset();
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    resetUnifiViewForTests();
    initializeUnifiView();
  });

  afterEach(() => {
    confirmSpy.mockRestore();
  });

  describe("search", () => {
    it("lists the devices that answered, with their state", async () => {
      await search();

      const rows = [...document.querySelectorAll("#unifi-table-body tr")];
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain("AP-Empfang");
      expect(rows[0].textContent).toContain("U6-Lite");
      expect(rows[0].textContent).toContain("Werkszustand");
      expect(rows[0].textContent).toContain("1 h 2 min");
      expect(rows[1].textContent).toContain("Adoptiert");
      expect(el("unifi-device-count").textContent).toBe("2 Geräte");
      expect(el("unifi-status").textContent).toBe("2 Geräte gefunden.");
    });

    it("passes the optional target on and blocks a second search while one runs", async () => {
      let finish: (devices: UnifiDevice[]) => void = () => {};
      respond({
        discover_unifi_devices: () => new Promise<UnifiDevice[]>((resolve) => (finish = resolve)),
      });
      fill("unifi-target", " 192.168.20.0/24 ");

      el("unifi-search-btn").click();
      await flush();

      expect(el<HTMLButtonElement>("unifi-search-btn").disabled).toBe(true);
      expect(el("unifi-status").textContent).toContain("Suche läuft");
      expect(callsTo("discover_unifi_devices")).toEqual([{ target: "192.168.20.0/24" }]);

      finish([AP]);
      await flush();

      expect(el<HTMLButtonElement>("unifi-search-btn").disabled).toBe(false);
      expect(el("unifi-device-count").textContent).toBe("1 Gerät");
    });

    it("marks devices that are only known from their MAC", async () => {
      await search([
        AP,
        { ...SWITCH, discovered: false, model: null, firmware: null, adopted: null },
      ]);

      const badge = document.querySelectorAll("#unifi-table-body .status-badge")[1];
      expect(badge.textContent).toBe("Nur per MAC");
      expect(badge.getAttribute("title")).toContain("UniFi-Erkennung");
      expect(el("unifi-status").textContent).toBe(
        "2 Geräte gefunden, 1 davon nur an der MAC erkannt."
      );
    });

    it("says so when nothing answered", async () => {
      await search([]);

      expect(document.querySelector("#unifi-table-body .empty-state")?.textContent).toContain(
        "Kein UniFi-Gerät"
      );
      expect(el("unifi-status").textContent).toBe("Kein UniFi-Gerät gefunden.");
    });

    it("shows the backend's reason when the search fails", async () => {
      respond({
        discover_unifi_devices: () => {
          throw { kind: "InvalidInput", message: "Bereich zu groß" };
        },
      });

      el("unifi-search-btn").click();
      await flush();

      expect(el("unifi-status").textContent).toBe("Bereich zu groß");
      expect(el("unifi-status").classList.contains("is-error")).toBe(true);
      expect(el<HTMLButtonElement>("unifi-search-btn").disabled).toBe(false);
    });

    it("never lets a device name become markup", async () => {
      await search([{ ...AP, name: '<img src=x onerror="alert(1)">', model: "<b>x</b>" }]);

      const body = el("unifi-table-body");
      expect(body.querySelector("img")).toBeNull();
      expect(body.querySelector("b")).toBeNull();
      expect(body.textContent).toContain("<img src=x");
    });

    it("filters the list without searching again", async () => {
      await search();

      fill("unifi-filter", "keller");

      const rows = [...document.querySelectorAll("#unifi-table-body tr")];
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain("Switch-Keller");
      expect(el("unifi-device-count").textContent).toBe("1 von 2 Geräten");
      expect(callsTo("discover_unifi_devices")).toHaveLength(1);
    });
  });

  describe("set-inform", () => {
    beforeEach(async () => {
      await search();
    });

    it("asks before sending, naming the device and the inform URL", async () => {
      fill("unifi-ssh-pass", "geheim");
      fill("unifi-controller", "unifi.firma.local");
      respond({
        unifi_inform_url: () => "http://unifi.firma.local:8080/inform",
        unifi_set_inform: () => ({ ...OUTPUT, command: "mca-cli-op set-inform …" }),
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      const question = String(confirmSpy.mock.calls[0][0]);
      expect(question).toContain("AP-Empfang (192.168.1.20)");
      expect(question).toContain("http://unifi.firma.local:8080/inform");
      expect(callsTo("unifi_set_inform")).toEqual([
        {
          ip: "192.168.1.20",
          username: "ubnt",
          password: "geheim",
          controller: "unifi.firma.local",
          // The backend picks SSH or the TLS route for SSH-less switches by these.
          mac: "78:8A:20:01:02:03",
          model: "U6-Lite",
        },
      ]);
      expect(el("unifi-console-output").textContent).toContain("mca-cli-op set-inform");
      expect(el("unifi-status").textContent).toContain("Set-Inform gesendet");
    });

    it("starts with an empty controller field", () => {
      expect(el<HTMLInputElement>("unifi-controller").value).toBe("");
    });

    it("logs a request handed over without SSH as done, not as failed", async () => {
      fill("unifi-ssh-pass", "geheim");
      fill("unifi-controller", "unifi.example.com");
      respond({
        unifi_inform_url: () => "http://unifi.example.com:8080/inform",
        unifi_set_inform: () => ({
          command: "adopt http://unifi.example.com:8080/inform   (TLS an Port 22, ohne SSH)",
          stdout: "Adopt-Anfrage übergeben.",
          stderr: "",
          exit_code: null,
          host_key: "SHA256:xyz",
          via_tls: true,
        }),
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      const meta = document.querySelector("#unifi-console-output .unifi-log-meta");
      expect(meta?.textContent).toBe("Übergeben (ohne SSH) · Zertifikat SHA256:xyz");
      expect(meta?.classList.contains("is-failed")).toBe(false);
      expect(el("unifi-status").classList.contains("is-success")).toBe(true);
    });

    it("sends nothing when the question is declined", async () => {
      confirmSpy.mockReturnValue(false);
      fill("unifi-ssh-pass", "geheim");
      fill("unifi-controller", "10.0.0.2");
      respond({ unifi_inform_url: () => "http://10.0.0.2:8080/inform" });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(callsTo("unifi_set_inform")).toHaveLength(0);
    });

    it("sends set-inform without a password: switches without SSH need none", async () => {
      fill("unifi-controller", "10.0.0.2");
      respond({
        unifi_inform_url: () => "http://10.0.0.2:8080/inform",
        unifi_set_inform: () => ({ ...OUTPUT, via_tls: true, exit_code: null }),
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(callsTo("unifi_set_inform")[0]).toMatchObject({ password: "" });
    });

    it("marks the password when a device with SSH needs one", async () => {
      fill("unifi-controller", "10.0.0.2");
      respond({
        unifi_inform_url: () => "http://10.0.0.2:8080/inform",
        unifi_set_inform: () => {
          throw {
            kind: "AuthFailed",
            message: "192.168.1.20 spricht SSH und braucht dafür das Passwort.",
          };
        },
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(el("unifi-ssh-pass").getAttribute("aria-invalid")).toBe("true");
      expect(el("unifi-status").textContent).toContain("braucht dafür das Passwort");
    });

    it("still needs the password for the console", async () => {
      rowButton(AP.mac, "console").click();
      fill("unifi-command", "info");

      el("unifi-run-btn").click();
      await flush();

      expect(callsTo("unifi_ssh_exec")).toHaveLength(0);
      expect(el("unifi-status").textContent).toBe("SSH-Passwort fehlt.");
    });

    it("stops at a missing controller and points at the field", async () => {
      fill("unifi-ssh-pass", "geheim");
      fill("unifi-controller", "");

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(callsTo("unifi_inform_url")).toHaveLength(0);
      expect(el("unifi-controller").getAttribute("aria-invalid")).toBe("true");
      expect(el("unifi-status").textContent).toBe("Controller-Adresse fehlt.");
    });

    it("shows why a controller address was rejected, before asking anything", async () => {
      fill("unifi-ssh-pass", "geheim");
      fill("unifi-controller", "10.0.0.2; reboot");
      respond({
        unifi_inform_url: () => {
          throw { kind: "InvalidInput", message: "Controller-Adresse ungültig." };
        },
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(el("unifi-controller").getAttribute("aria-invalid")).toBe("true");
      expect(el("unifi-status").textContent).toBe("Controller-Adresse ungültig.");
    });

    it("marks the password after a rejected login and clears the mark on typing", async () => {
      fill("unifi-ssh-pass", "falsch");
      fill("unifi-controller", "10.0.0.2");
      respond({
        unifi_inform_url: () => "http://10.0.0.2:8080/inform",
        unifi_set_inform: () => {
          throw { kind: "AuthFailed", message: "192.168.1.20 hat die Anmeldung abgelehnt" };
        },
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(el("unifi-ssh-pass").getAttribute("aria-invalid")).toBe("true");
      expect(el("unifi-status").textContent).toContain("Anmeldung abgelehnt");

      fill("unifi-ssh-pass", "richtig");
      expect(el("unifi-ssh-pass").hasAttribute("aria-invalid")).toBe(false);
    });

    it("disables the device's buttons while its command runs", async () => {
      let finish: (output: SshOutput) => void = () => {};
      fill("unifi-ssh-pass", "geheim");
      fill("unifi-controller", "10.0.0.2");
      respond({
        unifi_inform_url: () => "http://10.0.0.2:8080/inform",
        unifi_set_inform: () => new Promise<SshOutput>((resolve) => (finish = resolve)),
      });

      rowButton(AP.mac, "set-inform").click();
      await flush();

      expect(rowButton(AP.mac, "set-inform").disabled).toBe(true);
      expect(rowButton(SWITCH.mac, "set-inform").disabled).toBe(false);

      finish(OUTPUT);
      await flush();

      expect(rowButton(AP.mac, "set-inform").disabled).toBe(false);
    });
  });

  describe("console", () => {
    beforeEach(async () => {
      await search();
    });

    it("cannot run anything before a device is chosen", () => {
      expect(el<HTMLButtonElement>("unifi-run-btn").disabled).toBe(true);
    });

    it("runs the typed command on the chosen device and logs the answer", async () => {
      fill("unifi-ssh-pass", "geheim");
      respond({ unifi_ssh_exec: () => OUTPUT });

      rowButton(AP.mac, "console").click();
      expect(el("unifi-console-title").textContent).toBe("SSH-Konsole – AP-Empfang (192.168.1.20)");

      fill("unifi-command", "info");
      el("unifi-run-btn").click();
      await flush();

      expect(callsTo("unifi_ssh_exec")).toEqual([
        { ip: "192.168.1.20", username: "ubnt", password: "geheim", command: "info" },
      ]);
      const log = el("unifi-console-output").textContent || "";
      expect(log).toContain("$ info");
      expect(log).toContain("Model: U6-Lite");
      expect(log).toContain("SHA256:abc");
      expect(el<HTMLInputElement>("unifi-command").value).toBe("");
    });

    it("runs on Enter as well", async () => {
      fill("unifi-ssh-pass", "geheim");
      respond({ unifi_ssh_exec: () => OUTPUT });
      rowButton(AP.mac, "console").click();
      fill("unifi-command", "info");

      el("unifi-command").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
      await flush();

      expect(callsTo("unifi_ssh_exec")).toHaveLength(1);
    });

    it("logs error output and a failing exit code", async () => {
      fill("unifi-ssh-pass", "geheim");
      respond({
        unifi_ssh_exec: () => ({
          ...OUTPUT,
          stdout: "",
          stderr: "sh: nope: not found",
          exit_code: 127,
        }),
      });
      rowButton(AP.mac, "console").click();
      fill("unifi-command", "nope");

      el("unifi-run-btn").click();
      await flush();

      const log = el("unifi-console-output").textContent || "";
      expect(log).toContain("sh: nope: not found");
      expect(log).toContain("Exit-Code 127");
    });

    it("writes a failed connection into the log instead of losing it", async () => {
      fill("unifi-ssh-pass", "geheim");
      respond({
        unifi_ssh_exec: () => {
          throw { kind: "Command", message: "192.168.1.20 antwortet nicht auf SSH" };
        },
      });
      rowButton(AP.mac, "console").click();
      fill("unifi-command", "info");

      el("unifi-run-btn").click();
      await flush();

      expect(el("unifi-console-output").textContent).toContain("antwortet nicht auf SSH");
      // The command stays so it can be sent again.
      expect(el<HTMLInputElement>("unifi-command").value).toBe("info");
    });

    it("keeps device output as text", async () => {
      fill("unifi-ssh-pass", "geheim");
      respond({ unifi_ssh_exec: () => ({ ...OUTPUT, stdout: "<script>x</script>" }) });
      rowButton(AP.mac, "console").click();
      fill("unifi-command", "info");

      el("unifi-run-btn").click();
      await flush();

      expect(el("unifi-console-output").querySelector("script")).toBeNull();
      expect(el("unifi-console-output").textContent).toContain("<script>x</script>");
    });
  });

  describe("terminal", () => {
    it("opens Windows' SSH client for the device with the typed user", async () => {
      await search();
      fill("unifi-ssh-user", "admin");
      respond({ unifi_open_terminal: () => null });

      rowButton(SWITCH.mac, "terminal").click();
      await flush();

      expect(callsTo("unifi_open_terminal")).toEqual([{ ip: "192.168.1.21", username: "admin" }]);
    });
  });

  it("binds its controls only once however often the tab is opened", async () => {
    initializeUnifiView();
    initializeUnifiView();

    await search();

    expect(callsTo("discover_unifi_devices")).toHaveLength(1);
  });

  describe("command list", () => {
    const SILENT: UnifiDevice = {
      mac: "78:8A:20:00:00:09",
      ip: "192.168.1.30",
      name: null,
      model: null,
      firmware: null,
      uptime_secs: null,
      adopted: null,
      discovered: false,
    };

    const cmdButton = (id: string, action: "insert" | "run") =>
      document.querySelector(
        `[data-unifi-cmd="${action}"][data-unifi-cmd-id="${id}"]`
      ) as HTMLButtonElement | null;

    beforeEach(async () => {
      await search([AP, SWITCH, SILENT]);
      fill("unifi-ssh-pass", "geheim");
    });

    it("shows the basic commands, but nothing runs before a device is chosen", () => {
      expect(el<HTMLSelectElement>("unifi-command-family").value).toBe("unknown");
      expect(cmdButton("info", "run")?.disabled).toBe(true);
      expect(cmdButton("port-show", "insert")).toBeNull();
    });

    it("offers the commands of the chosen device's family", () => {
      rowButton(SWITCH.mac, "console").click();
      expect(el<HTMLSelectElement>("unifi-command-family").value).toBe("switch");
      expect(cmdButton("poe-show", "run")?.disabled).toBe(false);
      expect(cmdButton("iwconfig", "run")).toBeNull();

      rowButton(AP.mac, "console").click();
      expect(el<HTMLSelectElement>("unifi-command-family").value).toBe("ap");
      expect(cmdButton("iwconfig", "run")).not.toBeNull();
      expect(cmdButton("poe-show", "run")).toBeNull();
    });

    it("lets the family be picked by hand and searched", () => {
      rowButton(SILENT.mac, "console").click();
      const select = el<HTMLSelectElement>("unifi-command-family");
      select.value = "switch";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      expect(cmdButton("port-show", "run")).not.toBeNull();

      fill("unifi-command-filter", "mac-tabelle");
      const listed = [...document.querySelectorAll("[data-unifi-cmd='run']")].map((b) =>
        b.getAttribute("data-unifi-cmd-id")
      );
      expect(listed).toEqual(["mac-show"]);
    });

    it("runs a command on the device with one click", async () => {
      respond({ unifi_ssh_exec: () => ({ ...OUTPUT, command: "swctrl port show" }) });
      rowButton(SWITCH.mac, "console").click();

      cmdButton("port-show", "run")!.click();
      await flush();

      expect(callsTo("unifi_ssh_exec")).toEqual([
        { ip: SWITCH.ip, username: "ubnt", password: "geheim", command: "swctrl port show" },
      ]);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("fills in the controller host", async () => {
      respond({ unifi_ssh_exec: () => OUTPUT });
      fill("unifi-controller", "10.0.0.2:8080");
      rowButton(AP.mac, "console").click();

      cmdButton("ping-controller", "insert")!.click();
      await flush();

      expect(el<HTMLInputElement>("unifi-command").value).toBe("ping -c 4 10.0.0.2");
      expect(callsTo("unifi_ssh_exec")).toHaveLength(0);
    });

    it("asks before a dangerous command and sends nothing when declined", async () => {
      respond({ unifi_ssh_exec: () => OUTPUT });
      rowButton(AP.mac, "console").click();
      confirmSpy.mockReturnValue(false);

      cmdButton("reboot", "run")!.click();
      await flush();

      expect(confirmSpy.mock.calls[0][0]).toContain("Neu starten");
      expect(callsTo("unifi_ssh_exec")).toHaveLength(0);
    });

    it("stops at a placeholder and selects it in the command line", async () => {
      respond({ unifi_ssh_exec: () => OUTPUT });
      rowButton(SWITCH.mac, "console").click();

      cmdButton("poe-restart", "run")!.click();
      await flush();

      const input = el<HTMLInputElement>("unifi-command");
      expect(input.value).toBe("swctrl poe restart id <port>");
      expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe("<port>");
      expect(el("unifi-status").textContent).toContain("<port>");
      expect(callsTo("unifi_ssh_exec")).toHaveLength(0);

      el("unifi-run-btn").click();
      await flush();
      expect(callsTo("unifi_ssh_exec")).toHaveLength(0);
    });

    it("routes set-inform through the Set-Inform flow", async () => {
      respond({
        unifi_inform_url: () => "http://unifi.example.com:8080/inform",
        unifi_set_inform: () => ({ ...OUTPUT, command: "set-inform" }),
      });
      el<HTMLInputElement>("unifi-controller").value = "unifi.example.com";
      rowButton(AP.mac, "console").click();

      cmdButton("set-inform", "run")!.click();
      await flush();
      await flush();

      expect(callsTo("unifi_set_inform")).toHaveLength(1);
      expect(callsTo("unifi_ssh_exec")).toHaveLength(0);
    });

    it("learns the model of a silent device from info and switches the list", async () => {
      respond({ unifi_ssh_exec: () => ({ ...OUTPUT, stdout: "Model:       USW-Pro-24\n" }) });
      rowButton(SILENT.mac, "console").click();
      expect(el<HTMLSelectElement>("unifi-command-family").value).toBe("unknown");

      cmdButton("info", "run")!.click();
      await flush();

      expect(el<HTMLSelectElement>("unifi-command-family").value).toBe("switch");
      expect(document.querySelector("#unifi-table-body")?.textContent).toContain("USW-Pro-24");
    });
  });
});
