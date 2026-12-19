/**
 * @file logEvents.ts - Interpretation of `maintenance-log` events
 */

/** Payload of the Rust `maintenance-log` event (see maintenance.rs `LogPayload`). */
export interface MaintenanceLogPayload {
  task_id?: string;
  line?: string;
  /** Sent by every current backend event; absent only in older payloads. */
  finished?: boolean;
}

const LEGACY_END_PREFIXES = ["Fertig", "Befehl abgeschlossen", "Fehler beim Starten"];

/**
 * Whether this event ends the running task. The explicit `finished` flag
 * decides whenever it is present: `dism` and `sfc` print lines such as
 * "100 % abgeschlossen" mid-run, and a child process may well print a line
 * starting with "Fertig", so text must not unlock the run button. Only a
 * payload without the flag falls back to the old end-of-run phrases.
 */
export function isMaintenanceLogFinished(
  payload: MaintenanceLogPayload | null | undefined
): boolean {
  if (!payload) return false;
  if (typeof payload.finished === "boolean") return payload.finished;
  const line = typeof payload.line === "string" ? payload.line : "";
  return LEGACY_END_PREFIXES.some((prefix) => line.startsWith(prefix));
}
