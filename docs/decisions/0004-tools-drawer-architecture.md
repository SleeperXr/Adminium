# ADR 0004: Tools Drawer Widget Hub Architecture

## Status

Accepted. Adapter telemetry and profile actions are refined by [ADR 0013](0013-ip-profile-manager-and-network-snapshot.md) (v0.8.10): the widget reads the shared network snapshot, applies and restores through `ipProfileService`, and gates only those actions behind admin rights.

## Context

`src/modules/toolsDrawer.ts` provides a slide-out widget drawer accessible across all top-level views in the Adminium. It houses live network adapter property cards, custom quick shortcuts, a precision stopwatch, and instant administrative reboot triggers.

## Decision

1. **Resizable Side Drawer Layout**: The drawer supports user-defined mouse drag rescalers (`setupDrawerResizer`) with width bounds stored in `localStorage`.
2. **Dynamic Adapter Telemetry**: Subscribes to live adapter status updates via Tauri IPC (`get_adapter_live_status`).
3. **Isolated Stopwatch Timer**: Encapsulates stopwatch interval scheduling without interfering with top-level vital stats telemetry.

## Consequences

- Prevents UI layout thrashing.
- Covered by unit tests in `src/modules/toolsDrawer.test.ts`.
