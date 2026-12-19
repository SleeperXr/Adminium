# ADR 0017: UniFi Tab (Discovery, SSH Console, Set-Inform)

## Status

Accepted (2026-11-17). Field-tested on a live UniFi network: UDR gateway, US-8-150W switch, U6 access points, two USW Flex Mini switches.

## Context

Technicians point UniFi devices at a controller (`set-inform`) and look at their state on site. Until now that meant a separate discovery tool plus PuTTY, or the HostiFi Device Discovery Tool. Windows' own `ssh.exe` cannot take a password from outside, and the Flex Mini family has no SSH at all.

What the field run showed:

1. **Discovery on UDP 10001 is not enough.** Of six adopted devices only the gateway answered the probe, with or without source port 10001, by unicast, broadcast or multicast. The five switches and access points stayed silent; all of them were in the ARP table after the unicast probes.
2. **A factory-reset Flex Mini** does not answer probes either. It announces itself to `255.255.255.255:10001` roughly every 9 s.
3. **Port 22 on a Flex Mini is TLS, not SSH.** It accepts the TCP connection and waits silently; an SSH client is dropped. The controller and the HostiFi tool adopt it by sending one JSON object over TLS (self-signed `ui.com` certificate, TLS 1.2). The request was recorded with `pktmon` and its content taken from the HostiFi tool's own code: `type: adopt`, MAC, `device_type: usw`, IP, `port: 22`, `ubnt`/`ubnt`, the inform URL and the factory `authkey`.
4. **Commands over SSH lack the profile.** `info` answered "ash: info: not found" until the profile was loaded; a login shell loaded it but printed the Ubiquiti banner before every output.

## Decision

1. **Discovery** (`unifi/discovery.rs`): both probe versions, three rounds, broadcast and directed broadcast per local network plus unicast to every host of subnets up to /22. Ubiquiti hardware that stayed silent is added from the ARP table by MAC prefix (IEEE table) and shown as "Nur per MAC", named via NetBIOS/DNS/mDNS with the site suffix dropped. Announcements are not listened for: with a 2.5 s search and a 9 s interval they would show a factory-state device in about one run out of three.
2. **SSH** (`unifi/ssh.rs`): `russh` (pure Rust, `ring`, no C toolchain needed), password and keyboard-interactive login (UniFi OS consoles only offer the latter). Host keys are accepted and their fingerprint shown: a device generates a new key on every reset, and there is nothing to check it against. Commands run as `sh -c '<source profile, output discarded>\n<command>'`. The password is read from the field per click and never stored.
3. **"No SSH" is decided by the greeting, not by how the handshake fails.** An SSH server sends its identification line at once. A port that stays silent for 3 s is the TLS service of an SSH-less switch (`AppError::NoSsh`). A port that closes at once (Dropbear over its connection limit) or talks something else is a plain error. Resets and slow handshakes on real SSH servers therefore never trigger the TLS route.
4. **Set-Inform** picks the route: models in `TLS_ADOPT_MODELS` (Flex Mini, Flex 2.5G, small USW, USP PDUs; the same list the HostiFi tool uses) go straight to TLS; everything else gets `mca-cli-op set-inform` over SSH and falls back to TLS on `NoSsh` when the MAC is known. No password is needed for set-inform; a device that does speak SSH answers `AuthFailed` and the field is marked.
5. **Terminal button** opens `ssh.exe` with host key checking off and `UserKnownHostsFile=NUL`, so a reset device does not stop the session and customer keys stay out of the technician's `known_hosts`.
6. The controller field starts empty; the technician enters the controller address.

## Consequences

- Set-Inform over TLS reports "handed over", not "adopted": the device sends nothing back. Whether it took the request shows in the controller.
- An already adopted Flex Mini may need a factory reset before it accepts a new inform URL over TLS; seen working on a reset device, not yet on an adopted one.
- The ARP channel only sees the local segment; across routers only the probe channel works, and it finds gateways and devices in factory state, not silent adopted ones.
- `AppError` gained `AuthFailed` and `NoSsh` (ADR 0015); `AppErrorKind` in `src/utils/errors.ts` mirrors them.
- Covered by unit tests for the TLV parser, subnet math, inform URL validation (shell metacharacters), output sanitizing and the shell wrapper, and by in-process servers: an SSH server (`russh`), a TLS server (`rcgen`) and silent, closing and talking TCP ports for the greeting classification. Frontend: `unifiView.test.ts`, `unifi/format.test.ts`.
