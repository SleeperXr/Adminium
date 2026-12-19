# ADR 0010: Speedtest & Throughput Diagnostics Engine Architecture

## Status

Accepted

## Context

`src-tauri/src/speedtest/` provides multi-protocol network performance benchmarks (HTTP chunked streams, iPerf2/iPerf3 daemon client execution, ICMP latency and jitter analysis).

## Decision

1. **Multi-Protocol Modular Subsystem**:
   - `http_runner.rs`: Chunked multi-stream HTTP download and upload benchmarks with real-time Mbit/s calculation and standard deviation metrics.
   - `iperf_runner.rs`: Local LAN and datacenter throughput testing with automated iperf2 / iperf3 CLI argument construction.
   - `ping_runner.rs`: Accurate ICMP round-trip latency, packet loss, and jitter diagnostics.
2. **Preset Server Directory**:
   - Pre-configured low-latency endpoints (BelWü Stuttgart, Tele2 Frankfurt, Ookla speedtest mirrors) with fallback IP resolution.
3. **Thread Safety & Cancellation**:
   - Background runs communicate progress via Tauri IPC channel events and support instantaneous abort via `Arc<AtomicBool>`.

## Consequences

- High maintainability with decoupled protocol implementations.
- Covered by unit tests for argument construction, parsing, and statistical calculations.
