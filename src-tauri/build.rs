//! # Cargo Build Script (`build.rs`)
//!
//! Executed automatically by Cargo prior to compiling `adminium`.
//!
//! ## Build Pipeline Hooks
//! 1. **`build_support::version`**: Reads canonical version and syncs `tauri.conf.json`.
//! 2. **`build_support::manifest`**: Generates/updates `../releases/latest.json` with SHA-256 binary hash.
//! 3. **`tauri_build::build()`**: Compiles Tauri v2 native Windows resources and IPC bindings.

#[path = "build_support/mod.rs"]
mod build_support;

fn main() {
    let version = build_support::version::get_cargo_version();
    build_support::version::sync_tauri_config_version(&version);
    build_support::manifest::write_release_manifest(&version);

    tauri_build::build();
}
