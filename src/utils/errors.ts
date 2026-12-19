/**
 * @file errors.ts - Reading the rejection values of Tauri commands
 *
 * Most commands still reject with a plain string. Commands migrated to the
 * backend's `AppError` (ADR 0015) reject with `{ kind, message }` instead, so
 * `${err}` would render "[object Object]". Route every rejection through
 * `errorMessage` before showing it.
 */

export type AppErrorKind =
  | "InvalidInput"
  | "NotFound"
  | "AdminRequired"
  | "Command"
  | "AuthFailed"
  | "NoSsh";

export interface AppError {
  kind: AppErrorKind;
  message: string;
}

export function isAppError(err: unknown): err is AppError {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as Record<string, unknown>;
  return typeof candidate.kind === "string" && typeof candidate.message === "string";
}

/** Display text for any value an `invoke` call can reject with. */
export function errorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (isAppError(err)) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
