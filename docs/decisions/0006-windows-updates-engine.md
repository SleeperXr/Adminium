# ADR 0006: Windows Updates Audit and Reset Engine

## Status

Accepted

## Context

`src-tauri/src/updates.rs` handles Windows Update history auditing, missing update patch detection, End-Of-Life (EOL) lifecycle evaluation for Windows 10/11/Server, and automated WU agent reset script generation.

## Decision

1. **Offline EOL Database**: Evaluates Windows OS build numbers against localized EOL tables to assess lifecycle risk offline.
2. **Safe WU Agent Reset**: Generates 4-step Windows Update service reset scripts with automatic backup of `SoftwareDistribution`.

## Consequences

- Reliable update auditing across all supported Windows versions.
- Covered by unit tests in `src-tauri/src/updates.rs`.
