# ADR 0007: Network Discovery, IP Profile Management and Diagnostics Architecture

## Status

Accepted. The IP profile and live-adapter parts are superseded by [ADR 0013](0013-ip-profile-manager-and-network-snapshot.md) (v0.8.10): profile logic now lives in `ipProfileService.ts`, the manager is its own view, and adapter data comes from a cached CIM snapshot (`network/snapshot.rs`).

## Context

`src/modules/networkView.ts` and `src-tauri/src/network/` coordinate network interface enumeration, active subnet IP/ARP range scanning, port diagnostics, live adapter monitoring, and IP profile switching on Windows.

## Decision

1. **Facade Architecture**: `src/modules/networkView.ts` operates as a lightweight facade entrypoint coordinating sub-components (`subnetScanner`, `portScanner`, `diagnostics`, `profileManager`, `dnsUtils`, `adapterLiveStatus`).
2. **Sub-Module Separation**:
   - Subnet scanning and ARP resolution live in `src/modules/network/subnetScanner.ts` and `src-tauri/src/network/scanner.rs`.
   - IP profiles and netsh adapter switching live in `src/modules/network/profileCards.ts`, `src/modules/network/profileForm.ts`, and `src-tauri/src/network/profiles.rs`.
   - Ping, Traceroute, and DNS tools live in `src/modules/network/diagnostics.ts` and `src-tauri/src/network/ping_traceroute.rs`.
3. **IPC Bridge Contracts**: Backend invocations (`scan_network_subnet`, `get_adapter_live_status`, `apply_ip_profile`) stream events asynchronously to prevent UI stalling.

## Consequences

- Keeps `src/modules/networkView.ts` compact and resilient (< 50 lines).
- Stabilizes change churn and isolates network sub-features in tested modules.
- Ensures 100% test pass rate with Vitest (`src/modules/networkView.test.ts`, `src/modules/network/subnetScanner.test.ts`).
