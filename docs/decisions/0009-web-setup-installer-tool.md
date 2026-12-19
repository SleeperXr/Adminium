# ADR 0009: WebSetup CLI & Portable Bootstrapper Architecture

## Status

Accepted

## Context

`src-tauri/src/bin/web_setup/` compiles to `Adminium_WebSetup.exe`, a standalone portable CLI utility that bootstraps, installs, and updates the Adminium without requiring prior installation of the main application.

## Decision

1. **Zero-Dependency Portable Binary**:
   - `web_setup` is structured as a dedicated Cargo binary (`src-tauri/src/bin/web_setup/main.rs` & `cli.rs`) sharing common logic with `updater_core.rs`.
   - Uses `reqwest` (blocking) and standard Windows console APIs for headless or terminal-driven environments.
2. **Release Channel & Manifest Validation**:
   - Fetches `latest.json` release metadata and verifies SHA-256 hashes of downloaded binaries before staging and executing updates.
3. **Menu & Command-Line Interfaces**:
   - Supports both interactive console menu navigation (1: Latest Release, 2: Legacy, 3: Quit) and automated non-interactive batch flags.

## Consequences

- Single source of truth for update manifest verification between the GUI (`app_updates.rs`) and the standalone bootstrapper (`web_setup/`).
- Full unit test coverage via `tests::test_parse_menu_choice_*` and `test_web_setup_manifest_parsing`.
