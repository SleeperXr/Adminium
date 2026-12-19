# ADR 0016: Generated TypeScript Bindings for IPC Types (ts-rs)

## Status

Accepted (2026-09-23). Piloted on `IpProfile`, `ExtraIp`, `AdapterSnapshot` and `SnapshotAddress`; further types follow when they are touched.

## Context

The frontend mirrors Rust structs by hand (the former `IpProfilePayload` said "Mirrors the Rust `IpProfile` struct", `src/types.ts` does the same for system info) or types IPC results as `any`. Nothing detects drift: a renamed Rust field breaks the UI only at runtime. The consumers of `get_network_snapshot` still carry fallbacks for fields the backend has never sent (`adapter.Name`, `adapter.interface_description`), and `profileModal.test.ts` feeds such a field into the code.

Two tools were considered:

- **tauri-specta** also types the command calls (arguments and results), but needs `#[specta::specta]` on every command, `specta::Type` on every argument and result type (including `serde_json::Value`), and replaces `generate_handler!` with its own builder. That is all ~140 commands in one change.
- **ts-rs** derives TypeScript types for data structures, one type at a time.

## Decision

1. ts-rs is a **dev-dependency**. Types opt in with `#[cfg_attr(test, derive(ts_rs::TS), ts(export))]`, so release builds never compile it.
2. `cargo test` writes the bindings to `src/bindings/` (`TS_RS_EXPORT_DIR` in `src-tauri/.cargo/config.toml`). The generated files are committed and excluded from Prettier.
3. Fields with custom serde handling carry an explicit wire type, e.g. `Option<Ipv4Addr>` sent as a string: `#[cfg_attr(test, ts(type = "string"))]`.
4. CI fails when `cargo test` changes `src/bindings`, i.e. when a Rust type changed without its binding being committed. `.gitattributes` checks the bindings out with LF, the line ending ts-rs writes; with `core.autocrlf=true` (the default on Windows runners) Git would otherwise report every regenerated file as modified.
5. The frontend imports the generated type (`import type { IpProfile } from "../../bindings/IpProfile"`) and deletes the hand-written mirror.

## Adding a type

1. Add the `cfg_attr` derive (and `ts(type = ...)` for fields with custom serde).
2. Run `cargo test --lib` in `src-tauri`.
3. Commit the new file under `src/bindings/` and replace the hand-written TypeScript type.

## Next candidates

- Type the consumers of `AdapterSnapshot` (`fillAdapterSelectOptions`, `populateAdapterOptions`, `autoSelectFirstActiveAdapter`, `adapterLiveStatus.ts`) instead of `any`. The compiler will then flag the dead `Name` / `interface_description` / `dns` fallbacks and the test fixture that feeds them.
- `SystemInfoResponse` and the related types in `src/types.ts`.
- `AppError` (ADR 0015), replacing the hand-written `AppErrorKind`.
- Once most payload types derive `TS`, revisit tauri-specta for typed command calls.

## Consequences

- One more generated directory to keep committed; the CI check makes forgetting it visible.
- Doc comments on the Rust types are copied into the bindings, so the documentation lives in one place.
