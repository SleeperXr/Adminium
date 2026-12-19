# ADR 0015: Structured Command Errors (`AppError`)

## Status

Accepted (2026-09-23). Piloted on the IP profile commands; every other command migrates when it is changed anyway.

## Context

All ~140 Tauri commands return `Result<T, String>`. The frontend receives a German sentence and nothing else, so it cannot tell "needs administrator rights" from "not found" or "invalid input" without parsing text. Every view therefore shows the text in an `alert`, and a failure caused by a missing elevation cannot point the technician at the admin restart. Matching on error text is fragile on top of that: PowerShell and `net.exe` messages are localized (see the substring rules in `network/smb_diagnostics.rs`).

## Decision

1. `src-tauri/src/error.rs` defines `AppError` (`thiserror`) with the kinds `InvalidInput`, `NotFound`, `AdminRequired` and `Command`. It serializes as `{ "kind": "...", "message": "..." }`, where `message` is the German display text.
2. `AppError::command_failed(message)` classifies a failed system command: `AdminRequired` when the process is not elevated, `Command` otherwise. The command itself still runs unelevated, so delegated accounts (for example "Network Configuration Operators") keep working; the check only decides the wording.
3. `From<String> for AppError` (mapped to `Command`) keeps `?` working on the existing `String`-returning helpers, so commands can migrate one at a time.
4. Frontend: every rejection value goes through `errorMessage()` from `src/utils/errors.ts`, which accepts strings, `AppError` objects and `Error` instances. Code that reacts to the kind uses `isAppError(err) && err.kind === "AdminRequired"`.
5. Pilot: `apply_ip_profile`, `restore_ip_interface`, `restore_all_ip_interfaces`, `add_ip_alias`, `remove_ip_alias`. `ipProfileService.ts` keeps its "throws a string" contract towards both views by converting with `errorMessage()`.

## Migration rule

When a command is changed anyway:

- Return `Result<T, AppError>` and pick the kind at the failure site, not by inspecting the text afterwards.
- In the same change, route every frontend caller of that command through `errorMessage()`. Interpolating the object directly (`${err}`) renders "[object Object]". Find the callers with a search for `"<command_name>"` in `src/`.
- Add a kind only when the UI reacts to it differently; the message carries the details.

## Consequences

- The rejection value of a migrated command changes from a string to an object. This is a wire-format change and must never ship without the matching frontend change.
- `AppErrorKind` in `src/utils/errors.ts` mirrors the Rust enum by hand. Keep the two in sync until the error type is part of the generated bindings (ADR 0016).
- Covered by `error.rs` unit tests (serialization, message, `From<String>`), `profiles.rs` tests (`InvalidInput` for incomplete profiles), `src/utils/errors.test.ts` and `ipProfileService.test.ts` (structured rejections surface as plain text).
