# ADR 0001: Frontend Main Entrypoint Architecture

## Status

Accepted

## Context

`src/main.ts` serves as the primary entry point for the Adminium desktop frontend. It initializes Tauri IPC event listeners, manages tab navigation and sub-view routing, and coordinates asynchronous telemetry loading for system info, security status, public IP address, and background update checks.

## Decision

1. **Modular View Initialization**: View components (`systemView`, `networkView`, `softwareView`, `optimizerView`, `commandCatalogUI`, `updatesView`, `settingsView`, `toolsDrawer`) are modularized into dedicated single-responsibility TypeScript modules under `src/modules/`.
2. **Facade Entrypoint & Startup Orchestration**: `src/main.ts` delegates view rendering, tab routing, event bindings, and startup telemetry to modular helpers (`src/modules/navigation.ts`, `src/appStartup.ts`, and `src/appEvents.ts`).
3. **IPC Bridge Contracts**: All Tauri IPC interactions use `@tauri-apps/api/core` (`invoke`) and `@tauri-apps/api/event` (`listen`) with strict typing.

## Consequences

- Reduces cyclomatic complexity and file length of `src/main.ts` (< 270 lines).
- Ensures high test coverage through Vitest (`src/main.test.ts`).
- Maintains 100% backwards compatibility and instant frame-0 window painting.
