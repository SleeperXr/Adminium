/**
 * @file unifiView.ts - UniFi tab: find devices, SSH console, set-inform, command list
 *
 * One login form on top serves every device in the list. The password lives
 * in its input only: it is read at the moment of a click, handed to the
 * backend for one connection and never kept in module state or storage.
 */

import { invoke } from "@tauri-apps/api/core";
import { createIcons, icons } from "lucide";
import { errorMessage, isAppError } from "../utils/errors";
import type { SshOutput } from "../bindings/SshOutput";
import type { UnifiDevice } from "../bindings/UnifiDevice";
import { renderDeviceRows, renderEmptyRow } from "./unifi/deviceTable";
import { deviceLabel, filterDevices, searchSummary } from "./unifi/format";
import {
  commandsFor,
  controllerHost,
  COMMANDS,
  detectFamily,
  familyInfo,
  fillCommand,
  filterCommands,
  isFamily,
  modelFromInfo,
  openPlaceholder,
  type UnifiCommand,
  type UnifiFamily,
} from "./unifi/commandCatalog";
import { renderCommandGroups, renderFamilyOptions } from "./unifi/commandList";

export * from "./unifi/format";
export * from "./unifi/deviceTable";
export * from "./unifi/commandCatalog";

type StatusTone = "info" | "busy" | "error" | "success";
type CredentialField = "unifi-ssh-user" | "unifi-ssh-pass" | "unifi-controller";

const NO_DEVICE_TITLE = "SSH-Konsole – kein Gerät gewählt";
const NOT_SEARCHED = "Noch nicht gesucht. „Geräte suchen“ fragt alle lokalen Netze ab.";
const NOTHING_FOUND =
  "Kein UniFi-Gerät hat geantwortet. Geräte hinter einem Router erreichst du über das Adressfeld oben.";

let initialized = false;
let devices: UnifiDevice[] = [];
let hasSearched = false;
let searching = false;
let selectedMac: string | null = null;
const busyMacs = new Set<string>();
/** Family picked by hand for the command list; null follows the selected device. */
let chosenFamily: UnifiFamily | null = null;

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function inputValue(id: string): string {
  return byId<HTMLInputElement>(id)?.value ?? "";
}

function countLabel(count: number): string {
  return count === 1 ? "1 Gerät" : `${count} Geräte`;
}

function setStatus(text: string, tone: StatusTone = "info"): void {
  const status = byId("unifi-status");
  if (!status) return;
  status.textContent = text;
  status.classList.toggle("is-error", tone === "error");
  status.classList.toggle("is-busy", tone === "busy");
  status.classList.toggle("is-success", tone === "success");
}

function markInvalid(id: CredentialField): void {
  const field = byId<HTMLInputElement>(id);
  field?.setAttribute("aria-invalid", "true");
  field?.focus();
}

function selectedDevice(): UnifiDevice | undefined {
  return devices.find((device) => device.mac === selectedMac);
}

function renderTable(): void {
  const body = byId("unifi-table-body");
  const count = byId("unifi-device-count");
  if (!body) return;

  const visible = filterDevices(devices, inputValue("unifi-filter"));
  if (count) {
    count.textContent =
      visible.length === devices.length
        ? countLabel(devices.length)
        : `${visible.length} von ${devices.length} Geräten`;
  }

  if (visible.length > 0) {
    // Device strings are escaped inside renderDeviceRows.
    body.innerHTML = renderDeviceRows(visible, busyMacs, selectedMac);
  } else if (devices.length > 0) {
    body.innerHTML = renderEmptyRow("Kein Gerät passt zum Filter.");
  } else {
    body.innerHTML = renderEmptyRow(hasSearched ? NOTHING_FOUND : NOT_SEARCHED);
  }
  createIcons({ icons });
}

function renderConsoleHeader(): void {
  const device = selectedDevice();
  const title = byId("unifi-console-title");
  if (title) title.textContent = device ? `SSH-Konsole – ${deviceLabel(device)}` : NO_DEVICE_TITLE;

  const runButton = byId<HTMLButtonElement>("unifi-run-btn");
  if (runButton) runButton.disabled = !device || busyMacs.has(device.mac);
}

function currentFamily(): UnifiFamily {
  if (chosenFamily) return chosenFamily;
  const device = selectedDevice();
  return device ? detectFamily(device.model) : "unknown";
}

function renderCommandList(): void {
  const list = byId("unifi-command-list");
  if (!list) return;
  const family = currentFamily();

  const select = byId<HTMLSelectElement>("unifi-command-family");
  if (select) {
    if (select.options.length === 0) select.innerHTML = renderFamilyOptions(family);
    select.value = family;
  }
  const hint = byId("unifi-family-hint");
  if (hint) hint.textContent = familyInfo(family).hint;

  const device = selectedDevice();
  const title = byId("unifi-commands-title");
  if (title)
    title.textContent = device ? `UniFi-Befehle – ${deviceLabel(device)}` : "UniFi-Befehle";

  const canRun = Boolean(device) && !busyMacs.has(device?.mac ?? "");
  const commands = filterCommands(commandsFor(family), inputValue("unifi-command-filter"));
  // Catalog text is escaped inside renderCommandGroups.
  list.innerHTML = renderCommandGroups(commands, canRun);
}

function render(): void {
  renderTable();
  renderConsoleHeader();
  renderCommandList();
}

function logLine(parent: HTMLElement, className: string, text: string): void {
  if (!text) return;
  const line = document.createElement("div");
  line.className = className;
  // textContent: device output is never parsed as markup.
  line.textContent = text;
  parent.appendChild(line);
}

function appendLogEntry(device: UnifiDevice, build: (entry: HTMLElement) => void): void {
  const output = byId("unifi-console-output");
  if (!output) return;
  const entry = document.createElement("div");
  entry.className = "unifi-log-entry";
  logLine(entry, "unifi-log-device", deviceLabel(device));
  build(entry);
  output.appendChild(entry);
  output.scrollTop = output.scrollHeight;
}

/**
 * A device found only through ARP has no model. The output of `info` names
 * it, which picks the matching command list.
 */
function learnModel(device: UnifiDevice, result: SshOutput): void {
  if (device.model) return;
  const model = modelFromInfo(result.stdout);
  if (model) device.model = model;
}

function logOutput(device: UnifiDevice, result: SshOutput): void {
  appendLogEntry(device, (entry) => {
    logLine(entry, "unifi-log-command", `$ ${result.command}`);
    logLine(entry, "unifi-log-stdout", result.stdout);
    logLine(entry, "unifi-log-stderr", result.stderr);

    // Over TLS no command runs on the device, so there is no exit code to
    // report; handing the request over is the success.
    const succeeded = result.via_tls || result.exit_code === 0;
    const exit = result.via_tls
      ? "Übergeben (ohne SSH)"
      : result.exit_code === null
        ? "Kein Exit-Code gemeldet"
        : result.exit_code === 0
          ? "Fertig"
          : `Exit-Code ${result.exit_code}`;
    const keyLabel = result.via_tls ? "Zertifikat" : "Schlüssel";
    const key = result.host_key ? ` · ${keyLabel} ${result.host_key}` : "";
    logLine(entry, succeeded ? "unifi-log-meta" : "unifi-log-meta is-failed", exit + key);
  });
}

function logFailure(device: UnifiDevice, command: string, message: string): void {
  appendLogEntry(device, (entry) => {
    logLine(entry, "unifi-log-command", `$ ${command}`);
    logLine(entry, "unifi-log-stderr", message);
  });
}

/**
 * Reads the login and stops at the first missing part. Set-Inform passes
 * `requirePassword: false`: switches without SSH (Flex Mini) are adopted
 * over TLS without one, and a device that does speak SSH makes the backend
 * answer with an `AuthFailed` that marks the field.
 */
function readLogin(requirePassword = true): { username: string; password: string } | null {
  const username = inputValue("unifi-ssh-user").trim();
  // Passwords are sent as typed; leading or trailing blanks can be part of one.
  const password = inputValue("unifi-ssh-pass");
  if (!username) {
    markInvalid("unifi-ssh-user");
    setStatus("SSH-Benutzer fehlt.", "error");
    return null;
  }
  if (requirePassword && !password) {
    markInvalid("unifi-ssh-pass");
    setStatus("SSH-Passwort fehlt.", "error");
    return null;
  }
  return { username, password };
}

function reportFailure(err: unknown): string {
  const message = errorMessage(err);
  if (isAppError(err) && err.kind === "AuthFailed") markInvalid("unifi-ssh-pass");
  setStatus(message, "error");
  return message;
}

async function withBusyDevice(device: UnifiDevice, work: () => Promise<void>): Promise<void> {
  if (busyMacs.has(device.mac)) return;
  busyMacs.add(device.mac);
  render();
  try {
    await work();
  } finally {
    busyMacs.delete(device.mac);
    render();
  }
}

async function searchDevices(): Promise<void> {
  if (searching) return;
  searching = true;
  const button = byId<HTMLButtonElement>("unifi-search-btn");
  if (button) button.disabled = true;
  setStatus("Suche läuft …", "busy");

  try {
    const target = inputValue("unifi-target").trim();
    devices = await invoke<UnifiDevice[]>("discover_unifi_devices", { target: target || null });
    hasSearched = true;
    if (!selectedDevice()) selectedMac = null;
    setStatus(searchSummary(devices));
  } catch (err) {
    setStatus(errorMessage(err), "error");
  } finally {
    searching = false;
    if (button) button.disabled = false;
    render();
  }
}

async function sendSetInform(device: UnifiDevice): Promise<void> {
  const login = readLogin(false);
  if (!login) return;

  const controller = inputValue("unifi-controller").trim();
  if (!controller) {
    markInvalid("unifi-controller");
    setStatus("Controller-Adresse fehlt.", "error");
    return;
  }

  let url: string;
  try {
    // The backend builds the URL, so the question shows exactly what is sent.
    url = await invoke<string>("unifi_inform_url", { controller });
  } catch (err) {
    markInvalid("unifi-controller");
    setStatus(errorMessage(err), "error");
    return;
  }

  const label = deviceLabel(device);
  const confirmed = confirm(
    `Set-Inform an ${label} senden?\n\nZiel: ${url}\n\nDas Gerät meldet sich danach bei diesem Controller und wartet dort auf die Adoption.`
  );
  if (!confirmed) return;

  await withBusyDevice(device, async () => {
    setStatus(`Set-Inform läuft auf ${label} …`, "busy");
    try {
      const result = await invoke<SshOutput>("unifi_set_inform", {
        ip: device.ip,
        ...login,
        controller,
        // SSH-less switches (Flex Mini) are adopted over TLS; the backend
        // decides by model, or falls back when port 22 does not speak SSH.
        mac: device.mac,
        model: device.model,
      });
      logOutput(device, result);
      if (result.exit_code === 0 || result.exit_code === null) {
        setStatus(`Set-Inform gesendet an ${label}. Jetzt im Controller adoptieren.`, "success");
      } else {
        setStatus(
          `Set-Inform auf ${label} endete mit Exit-Code ${result.exit_code}. Details in der Konsole.`,
          "error"
        );
      }
    } catch (err) {
      logFailure(device, `set-inform ${url}`, reportFailure(err));
    }
  });
}

/** Selects the first `<placeholder>` in the command field and says so. */
function blockOnPlaceholder(command: string): boolean {
  const placeholder = openPlaceholder(command);
  if (!placeholder) return false;
  const commandInput = byId<HTMLInputElement>("unifi-command");
  if (commandInput) {
    commandInput.value = command;
    const start = command.indexOf(placeholder);
    commandInput.focus();
    commandInput.setSelectionRange(start, start + placeholder.length);
  }
  setStatus(`Erst ${placeholder} im Befehl ersetzen.`, "error");
  return true;
}

async function runConsoleCommand(): Promise<void> {
  const device = selectedDevice();
  if (!device) return;

  const commandInput = byId<HTMLInputElement>("unifi-command");
  const command = (commandInput?.value ?? "").trim();
  if (!command) {
    setStatus("Kein Befehl eingegeben.", "error");
    commandInput?.focus();
    return;
  }
  if (blockOnPlaceholder(command)) return;
  const login = readLogin();
  if (!login) return;

  await withBusyDevice(device, async () => {
    setStatus(`Befehl läuft auf ${deviceLabel(device)} …`, "busy");
    try {
      const result = await invoke<SshOutput>("unifi_ssh_exec", {
        ip: device.ip,
        ...login,
        command,
      });
      learnModel(device, result);
      logOutput(device, result);
      if (commandInput) commandInput.value = "";
      setStatus("Befehl ausgeführt.");
    } catch (err) {
      // The command stays in the field so it can be sent again.
      logFailure(device, command, reportFailure(err));
    }
  });
  commandInput?.focus();
}

async function openTerminal(device: UnifiDevice): Promise<void> {
  const username = inputValue("unifi-ssh-user").trim();
  if (!username) {
    markInvalid("unifi-ssh-user");
    setStatus("SSH-Benutzer fehlt.", "error");
    return;
  }
  try {
    await invoke("unifi_open_terminal", { ip: device.ip, username });
    setStatus(`Terminal für ${deviceLabel(device)} geöffnet. Passwort dort eingeben.`);
  } catch (err) {
    setStatus(errorMessage(err), "error");
  }
}

function openConsole(device: UnifiDevice): void {
  if (selectedMac !== device.mac) chosenFamily = null;
  selectedMac = device.mac;
  render();
  byId<HTMLInputElement>("unifi-command")?.focus();
}

function handleTableClick(event: Event): void {
  const trigger = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-unifi-action]");
  if (!trigger) return;
  const device = devices.find((d) => d.mac === trigger.getAttribute("data-unifi-mac"));
  if (!device) return;

  switch (trigger.getAttribute("data-unifi-action")) {
    case "console":
      openConsole(device);
      break;
    case "set-inform":
      void sendSetInform(device);
      break;
    case "terminal":
      void openTerminal(device);
      break;
  }
}

/** Fills `{controller}` and `{inform}` from the controller field. */
async function resolveCommand(command: UnifiCommand): Promise<string> {
  const controller = inputValue("unifi-controller").trim();
  let inform: string | null = null;
  if (command.command.includes("{inform}") && controller) {
    try {
      inform = await invoke<string>("unifi_inform_url", { controller });
    } catch {
      inform = null;
    }
  }
  return fillCommand(command.command, { controller: controllerHost(controller), inform });
}

async function insertCommand(command: UnifiCommand): Promise<void> {
  const text = await resolveCommand(command);
  const commandInput = byId<HTMLInputElement>("unifi-command");
  if (!commandInput) return;
  commandInput.value = text;
  commandInput.focus();
  const placeholder = openPlaceholder(text);
  if (placeholder) {
    const start = text.indexOf(placeholder);
    commandInput.setSelectionRange(start, start + placeholder.length);
    setStatus(`${placeholder} ersetzen, dann ausführen.`);
  } else if (!selectedDevice()) {
    setStatus("Befehl übernommen. Gerät mit „SSH“ wählen, dann ausführen.");
  }
}

async function runCatalogCommand(command: UnifiCommand): Promise<void> {
  const device = selectedDevice();
  if (!device) return;
  if (command.special === "set-inform") {
    await sendSetInform(device);
    return;
  }
  const text = await resolveCommand(command);
  if (blockOnPlaceholder(text)) return;
  if (command.danger) {
    const confirmed = confirm(
      `„${command.title}“ auf ${deviceLabel(device)} ausführen?\n\n$ ${text}\n\n${command.danger}`
    );
    if (!confirmed) return;
  }
  const commandInput = byId<HTMLInputElement>("unifi-command");
  if (commandInput) commandInput.value = text;
  await runConsoleCommand();
}

function handleCommandClick(event: Event): void {
  const trigger = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-unifi-cmd]");
  if (!trigger) return;
  const command = COMMANDS.find((c) => c.id === trigger.getAttribute("data-unifi-cmd-id"));
  if (!command) return;
  if (trigger.getAttribute("data-unifi-cmd") === "run") void runCatalogCommand(command);
  else void insertCommand(command);
}

function bindControls(): void {
  byId("unifi-search-btn")?.addEventListener("click", () => void searchDevices());
  byId("unifi-target")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void searchDevices();
  });
  byId("unifi-filter")?.addEventListener("input", renderTable);
  // Rows are rebuilt on every render; the listener sits on the body instead.
  byId("unifi-table-body")?.addEventListener("click", handleTableClick);

  byId("unifi-run-btn")?.addEventListener("click", () => void runConsoleCommand());
  byId("unifi-command")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void runConsoleCommand();
  });
  byId("unifi-command-list")?.addEventListener("click", handleCommandClick);
  byId("unifi-command-filter")?.addEventListener("input", renderCommandList);
  byId("unifi-command-family")?.addEventListener("change", (event) => {
    const value = (event.target as HTMLSelectElement).value;
    if (isFamily(value)) chosenFamily = value;
    renderCommandList();
  });
  byId("unifi-console-clear")?.addEventListener("click", () => {
    byId("unifi-console-output")?.replaceChildren();
  });

  const fields: CredentialField[] = ["unifi-ssh-user", "unifi-ssh-pass", "unifi-controller"];
  for (const id of fields) {
    byId(id)?.addEventListener("input", (event) => {
      (event.target as HTMLElement).removeAttribute("aria-invalid");
    });
  }
}

export function initializeUnifiView(): void {
  if (initialized) return;
  initialized = true;
  bindControls();
  render();
}

/** Clears the module state between tests. */
export function resetUnifiViewForTests(): void {
  initialized = false;
  devices = [];
  hasSearched = false;
  searching = false;
  selectedMac = null;
  chosenFamily = null;
  busyMacs.clear();
}
