# ADR 0012: Declarative Command Catalog & Execution Architecture

## Status

Accepted

## Context

`src-tauri/src/command_catalog/` and `src/modules/commandCatalog.ts` provide a curated, searchable library of Windows administration commands, PowerShell one-liners, and diagnostic actions categorized by domain.

## Decision

1. **Catalog Definition & Schema**:
   - `command_catalog/models.rs` and `command_catalog/catalog.rs` provide declarative structs for commands (ID, title, description, category, script, shell type, admin required).
   - Validated at compile time with static categorization.
2. **Execution Sandboxing**:
   - Commands execute through designated shell wrappers (PowerShell / CMD) with `CREATE_NO_WINDOW` flags and live output capture.
3. **Frontend Search & Quick-Run**:
   - Frontend provides fuzzy search, category filtering, and direct copy-to-clipboard or execute triggers.

## Consequences

- Clean separation between command definition data and IPC execution handler.
- Easily extensible without touching UI rendering logic.
