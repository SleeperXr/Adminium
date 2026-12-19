# ADR 0011: Application Updates & Version Synchronization Architecture

## Status

Accepted

## Context

The application maintains synchronized version numbers across `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`. Releases are published with metadata in `releases/latest.json`.

## Decision

1. **Single Source of Version Truth**:
   - `src-tauri/Cargo.toml` defines the canonical semantic version (`version`).
   - `build.rs` (`build_support::version`) writes it into `src-tauri/tauri.conf.json` and `build_support::manifest` regenerates `releases/latest.json` with the binary's SHA-256.
   - `scripts/sync-version.cjs` runs as `prebuild` and writes it into `package.json`.
   - (Corrected in v0.8.10: an earlier revision of this ADR named `package.json` as the source, which contradicted both scripts.)
2. **Updater Core (`src-tauri/src/updater_core.rs`)**:
   - Implements semantic version comparison (`is_newer_version`), SHA-256 binary validation, and staging file operations.
   - Shared directly between GUI (`app_updates.rs`) and standalone CLI (`web_setup/`).
3. **In-Place Self-Replacement on Windows**:
   - Uses atomic file swap / rename patterns (`.old` / `.new`) so that running Windows processes can update safely and restart.

4. **No Tauri updater plugin**:
   - `tauri-plugin-updater` was registered with a placeholder public key and endpoint but never used. It was removed in v0.8.10 from `Cargo.toml`, `lib.rs` and `tauri.conf.json`; `updater_core.rs` is the only update path.

## Consequences

- Guaranteed version consistency across all frontend and backend configuration files.
- High test coverage with zero code duplication for update downloads and SHA-256 verification.
