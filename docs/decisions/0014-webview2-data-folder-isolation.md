# ADR 0014: WebView2 User Data Folder Isolation

## Status

Accepted (2026-09-18, v0.8.10). Replaces the WebView2 setup introduced in `35b7c8a` and `e12438f` (2026-08-15).

## Context

Technicians start the tool on customer machines, often while a standard user without local admin rights is logged on, and then elevate it with domain admin credentials ("Admin-Neustart", over-the-shoulder UAC). In that case the elevated run failed with "Das Datenverzeichnis konnte nicht erstellt werden" / access denied and the application did not start. Unelevated starts always worked.

Two fixes on 2026-08-15 addressed this with one fixed WebView2 user data folder shared by every run:

1. `%TEMP%\<app-id>\EBWebView`, which still failed.
2. `%PROGRAMDATA%\<app-id>\WebView2`, with `icacls ... /grant *S-1-1-0:(OI)(CI)F` (Everyone, full control) and the Chromium sandbox disabled for every run (`--no-sandbox`).

WebView2 does not support sharing a user data folder between processes of different users or integrity levels, and a folder created by one account is not usable by the other. Granting Everyone full control removed the symptom, not the cause, and created new problems:

- Any local user could plant or alter data that an elevated process with Tauri IPC (and therefore PowerShell as admin) then loaded.
- The Chromium sandbox was off even for ordinary runs, removing the layer that contains a compromised renderer.
- The folder stayed behind on every customer machine.

## Decision

1. **One data folder per process, never shared.** `setup_webview_environment()` in `src-tauri/src/portable.rs` points `WEBVIEW2_USER_DATA_FOLDER` at a folder that only the current process uses.
2. **Unelevated start:** `%TEMP%\Adminium_<PID>\WebView2` in the user's own profile, next to the extracted tools.
3. **Elevated start:** `%SystemRoot%\Temp\Adminium_<PID>_<nonce>\WebView2`. `%TEMP%` is not used there because it is not guaranteed to belong to the elevated account, and anything an elevated process writes into another user's profile stays modifiable by that user. The base folder is created in one call (`CreateDirectoryW` with a security descriptor) with the protected DACL `D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;<account SID>)`: SYSTEM, Administrators and the account the process runs as only (see the amendment below), with inheritance from `%SystemRoot%\Temp` (where Users may create entries) cut off. Creation fails if the path exists, so a folder planted by someone else is never adopted. The random nonce keeps the name unguessable; users may create entries in `%SystemRoot%\Temp` but cannot list it.
4. **Sandbox only off where needed.** `--no-sandbox` is passed only when the process account differs from the account logged on to the interactive session (token user via `GetTokenInformation`/`LookupAccountSidW` versus `WTSQuerySessionInformationW`). That is the over-the-shoulder case the flag was introduced for. If either identity cannot be determined, the flag is kept, matching the previous behaviour.
5. **Nothing left behind.** On exit the folders are deleted. WebView2 still holds its files while the window closes, so a deletion that fails is handed to a detached `cmd /c ping -n 6 ... & rmdir /s /q "<path>"`, which runs about five seconds after exit (`rmdir` does not follow junctions). Anything still left is swept by `cleanup_old_temp_dirs` on the next start, which also scans `%SystemRoot%\Temp` when elevated.
6. **Legacy cleanup.** The world-writable `%PROGRAMDATA%\<app-id>\WebView2` from v0.8.5 to v0.8.9 was removed at startup (`remove_dir_all` does not follow reparse points); Adminium 1.0.0 dropped this cleanup because it never created that folder.

## Consequences

- WebView `localStorage` no longer persists between runs. Anything that must survive a restart belongs in the backend (`config/` next to the executable). The IP favourites already moved there (ADR 0013), and the drawer widget now reads the same store. The widget's former `ip_favorites` key was never written by any code, so its list had always been empty. UI preferences still kept in `localStorage` (command catalogue expert mode, drawer width) reset on every start.
- Verified against the real application for an unelevated start: data folder under `%TEMP%\Adminium_<PID>\WebView2`, no `--no-sandbox` on browser or renderer processes, only SYSTEM/Administrators/owner on the folder, the UI loads, the folder of a previous run is swept at startup, and the folder is gone about 11 s after closing.
- **Not verified here:** the elevated and over-the-shoulder paths, which need an interactive UAC prompt. They must be tested once on a machine with a standard user session and domain admin credentials before release (see the checklist in the v0.8.10 changelog entry).
- Covered by unit tests in `portable.rs`: private folder preparation, protected creation (exclusive, writable by the account, the account named in the DACL, no inherited ACEs per `icacls`), SID validation for the descriptor, sandbox decision, browser arguments, deferred-removal command quoting, temp-folder name parsing.

## Amendment (2026-09-30): grant the account, not the owner

The elevated path shipped in v0.8.10 and v0.8.11 granted the owner (`OW`) instead of the account. The first manual test with "Als Administrator ausführen" and "Admin-Neustart" failed on every elevated start, not only over the shoulder: "Das Datenverzeichnis konnte nicht erstellt werden … C:\WINDOWS\Temp\Adminium_<PID>_<nonce>\WebView2\EBWebView" and a blank window.

- Objects created by an elevated process are owned by BUILTIN\Administrators, so `OW` granted that group and nobody else.
- WebView2 starts its browser process and all child processes **without** the elevated token, even under an elevated host. Observed: every `msedgewebview2.exe` below the elevated app could be opened from an unelevated shell of the same user. Their token has Administrators only as a deny-only group, so neither `BA` nor `OW` applied and the folder was closed to them.

The DACL now names the SID of the process account (`process_user_sid`, from the token via `ConvertSidToStringSidW`), which is the grant the working `%TEMP%` folder has. Other local users stay excluded. In the over-the-shoulder case the account is the elevating admin, not the logged-on standard user. `protected_sddl` only accepts a plain SID string. If no SID can be determined, no folder is prepared and Tauri falls back to its per-user default.

Verified against a debug build started with "Als Administrator ausführen": the app runs elevated, all six WebView2 processes run unelevated, `EBWebView` is fully created, the DACL shows SYSTEM, Administrators and the account, and the dashboard loads. **Still to verify before release:** the over-the-shoulder case (standard user session, domain admin credentials) and "Admin-Neustart" from the release build.
