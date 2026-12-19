# ADR 0002: System Hardware and GPU Info Diagnostic Extraction

## Status

Accepted

## Context

`src-tauri/src/system_info/mod.rs` extracts hardware info, CPU/RAM utilization, GPU diagnostics (NVIDIA via NVML / DirectX / WMI), disk partition health, network adapter states, and BIOS serial numbers on Windows.

## Decision

1. **Parallel Execution**: High-cost WMI/PowerShell diagnostic commands execute in asynchronous Tokio tasks to avoid blocking the main UI thread.
2. **Safe Fallbacks**: All native OS API calls fall back gracefully to structured default values on failure.
3. **Structured DTOs**: Exposes strongly typed data structures (`SystemInfoResponse`, `AdapterInfo`, `DiskInfo`, `GpuInfo`) serialized to JSON over Tauri IPC.

## Consequences

- Maintains ultra-fast responsive system diagnostics under 50ms.
- Prevents UI freezes during hardware detection.
