# ADR 0013: IP Profile Manager Unification and Network Adapter Snapshot

## Status

Accepted (2026-09-18, v0.8.10). Partially supersedes ADR 0007 (IP profile section) and ADR 0004 (adapter telemetry).

## Context

The IP profile manager is one of the tool's core features: technicians switch a customer machine between DHCP, static addresses and additional alias IPs on site. Before v0.8.10 it existed twice and neither copy worked:

- The overlay (`#ip-profile-modal`) rendered "Profil anwenden", "Wiederherstellen" and the secondary-IP controls, but after the `main.ts` modularisation (`f499ec0`) no click handler was bound to any of them.
- The tools drawer widget called `set_adapter_static_ip`, `set_adapter_dhcp` and `restore_adapter_original_state`, none of which exist in the backend.
- As a result `apply_ip_profile`, `restore_ip_interface`, `load_ip_profiles` and `save_ip_profiles` were registered in `lib.rs` without a single caller.
- Favourites and history lived in WebView `localStorage`, which does not travel with the portable executable.

Adapter data was also slow and partly wrong. The dropdown (`get_network_adapters`) and the live status (`get_adapter_live_status`) each spawned their own PowerShell process. Measured on a developer machine: ~805 ms process start plus roughly two seconds of `NetAdapter`/`NetTCPIP` module import per process, so ~3.4 s + ~3.2 s ≈ 6.6 s before anything appeared. The live status silently fell back to an unrelated adapter when the requested one was not found, and it read only the first IPv4 address, so an applied alias was never visible.

## Decision

1. **One service, two views.** `src/modules/network/ipProfileService.ts` is the single source of truth for validation, the `IpProfile` payload, history and persistence. The manager view (`profileActions.ts`) and the drawer widget (`toolsDrawer/adapterProfileActions.ts`) only read their own form fields and call the service. Neither view invokes profile commands directly.
2. **Backend commands of record.** Applying goes through `apply_ip_profile` (including `extra_ips`), restoring through `restore_ip_interface`, persistence through `load_ip_profiles` / `save_ip_profiles` (`config/ip_profiles.json` under the app base directory). Legacy `localStorage` entries are migrated once, then removed.
3. **Dedicated view.** The manager is a first-class sidebar view (`#ipprofile-view`, `data-tab="ipprofile"`) instead of an overlay. `openIpProfileManager()` keeps its name and now navigates to that tab. Element IDs were preserved so existing bindings keep working.
4. **One cached CIM snapshot for adapter data.** `src-tauri/src/network/snapshot.rs` queries `MSFT_NetAdapter`, `MSFT_NetIPAddress`, `MSFT_NetIPInterface`, `MSFT_NetRoute` and `MSFT_DNSClientServerAddress` under `root/StandardCimv2` directly, bypassing the module import (~1.5 s for all five). The result is cached for 8 s in a `TimedCache` and serves both `get_network_snapshot` (dropdowns) and `get_adapter_live_status`. `apply_ip_profile` invalidates the cache.
5. **No silent adapter substitution.** An unknown adapter name is an explicit error. Every IPv4 address is returned; the source-capable address is reported as primary.
6. **Formatting in Rust.** Prefix-to-mask, link speed and MAC formatting are Rust functions with unit tests rather than PowerShell string work.
7. **Admin gating on actions only.** Listing adapters and reading their status need no elevation. Only apply and restore are disabled without admin rights, in both views.
8. **No inline handlers.** Dynamically added rows use delegated listeners and `data-*` attributes, so `script-src` stays without `'unsafe-inline'` (see the CSP regression test in `index.html.test.ts`).

## Consequences

- Adapter data reaches the UI in ~1.5 s instead of ~6.6 s; switching adapters within the cache window is immediate.
- The CIM script normalises every `InterfaceIndex` hashtable key to `[int]` on both the store and lookup side. CIM returns `UInt32`, and PowerShell hashtables compare keys by exact type, so a mixed lookup silently misses and empties addresses, gateway and DNS. `test_snapshot_script_casts_every_hashtable_key` guards this and was confirmed to fail when the old form is reintroduced.
- `get_network_adapters` remains for the adapter management pane in the Network tab and still uses the slower cmdlet path.
- Covered by `ipProfileService.test.ts`, `profileActions.test.ts`, `toolsDrawer/adapterProfileActions.test.ts`, `profileCards.test.ts` and the Rust tests in `network/snapshot.rs` and `network/profiles.rs`.
- Anything that adds a new way to change IP configuration must go through `ipProfileService`, not a new command in a single view.
