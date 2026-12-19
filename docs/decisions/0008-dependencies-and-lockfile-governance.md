# ADR 0008: Dependency & Lockfile Governance

## Status

Accepted

## Context

`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` manage dependencies across the TypeScript/Vite frontend and the Rust/Tauri backend. As dependencies evolve, strict version pinning, lockfile synchronisation, and reproducible builds are required to prevent runtime regressions.

## Decision

1. **Frontend Package Management**:
   - `package-lock.json` is committed and strictly managed via `npm ci` in CI/CD pipelines.
   - Frontend runtime dependencies are minimized: pure vanilla TypeScript + `@tauri-apps/api` without external heavy UI frameworks.
2. **Backend Cargo Management**:
   - `Cargo.lock` pins exact crate versions for both the main GUI binary and the `web_setup` standalone utility.
   - Windows-specific API bindings use `windows-sys` and official Tauri 2 crates.
3. **Automated Validation**:
   - Every dependency update must pass `npm run test` (Vitest) and `cargo test` before merge.

## Consequences

- Eliminates dependency drift between developer machines and CI/CD builds.
- Clear ownership and change protocol for lockfiles and version updates.
