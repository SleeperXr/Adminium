//! # Multi-Thread CPU Stress Engine
//!
//! Provides controlled CPU workload generation across all or a configurable number
//! of logical cores with safety watchdogs, UI-freeze prevention, and thermal
//! throttling detection.

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

/// Hard safety cutoff: no stress test runs longer than 15 minutes without re-trigger.
const MAX_STRESS_DURATION_SECS: u64 = 900;

static CPU_STRESS_ACTIVE: AtomicBool = AtomicBool::new(false);
static CPU_STRESS_GENERATION: AtomicU32 = AtomicU32::new(0);
static ACTIVE_THREADS_COUNT: AtomicU32 = AtomicU32::new(0);
static TARGET_DURATION_SECS: AtomicU64 = AtomicU64::new(0);

static TOTAL_ITERATIONS: AtomicU64 = AtomicU64::new(0);
static CURRENT_ITERATIONS_PER_SEC: AtomicU64 = AtomicU64::new(0);
static BASELINE_ITERATIONS_PER_SEC: AtomicU64 = AtomicU64::new(0);

static STRESS_START_INSTANT: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default)]
pub struct CpuStressStatus {
    pub is_running: bool,
    pub threads: u32,
    pub elapsed_secs: u64,
    pub target_duration_secs: Option<u64>,
    pub iterations_per_sec: u64,
    pub baseline_iterations_per_sec: u64,
}

/// Starts the CPU stress workload across `threads` logical cores for `duration_secs`.
pub fn start_cpu_stress(
    threads: Option<u32>,
    duration_secs: Option<u64>,
) -> Result<CpuStressStatus, String> {
    // 1. Stop any currently running generation
    let gen = CPU_STRESS_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    CPU_STRESS_ACTIVE.store(false, Ordering::SeqCst);

    // Short pause to ensure existing threads observe the generation change
    thread::sleep(Duration::from_millis(20));

    // 2. Determine thread count
    let available = thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(4);

    let thread_count = match threads {
        Some(t) if t > 0 => t.min(available.max(128)),
        _ => available,
    };

    let target_dur = match duration_secs {
        Some(d) if d > 0 => d.min(MAX_STRESS_DURATION_SECS),
        _ => MAX_STRESS_DURATION_SECS,
    };

    TOTAL_ITERATIONS.store(0, Ordering::SeqCst);
    CURRENT_ITERATIONS_PER_SEC.store(0, Ordering::SeqCst);
    BASELINE_ITERATIONS_PER_SEC.store(0, Ordering::SeqCst);
    TARGET_DURATION_SECS.store(target_dur, Ordering::SeqCst);
    ACTIVE_THREADS_COUNT.store(thread_count, Ordering::SeqCst);

    let now = Instant::now();
    if let Ok(mut lock) = STRESS_START_INSTANT.lock() {
        *lock = Some(now);
    }

    CPU_STRESS_ACTIVE.store(true, Ordering::SeqCst);

    // 3. Spawn worker threads
    for thread_idx in 0..thread_count {
        let thread_name = format!("cpu-stress-worker-{}", thread_idx);
        let _ = thread::Builder::new().name(thread_name).spawn(move || {
            // Lower thread priority to THREAD_PRIORITY_BELOW_NORMAL on Windows
            // so the UI thread, WebGL render loop, and IPC polling are not starved.
            #[cfg(windows)]
            unsafe {
                use windows_sys::Win32::System::Threading::{
                    GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL,
                };
                SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
            }

            let mut state: u64 = 0x853c49e6748fea9b ^ (thread_idx as u64);
            let mut x: f64 = 1.000001 + (thread_idx as f64) * 0.001;
            let mut local_batch: u64 = 0;

            while CPU_STRESS_ACTIVE.load(Ordering::Relaxed)
                && CPU_STRESS_GENERATION.load(Ordering::Relaxed) == gen
            {
                // Tight ALU & FPU calculation loop
                for _ in 0..10_000 {
                    // Xorshift64* pseudo-random number generator
                    state ^= state >> 12;
                    state ^= state << 25;
                    state ^= state >> 27;
                    let rand_val = state.wrapping_mul(0x2545F4914F6CDD1D);

                    // Trigonometric and square root operations
                    x = (x + (rand_val as f64) * 1e-18).sin().abs() + 0.5;
                    x = x.sqrt();
                }

                std::hint::black_box((state, x));
                local_batch += 10_000;

                // Flush batch periodically to minimize atomic contention
                if local_batch >= 50_000 {
                    TOTAL_ITERATIONS.fetch_add(local_batch, Ordering::Relaxed);
                    local_batch = 0;
                }
            }

            if local_batch > 0 {
                TOTAL_ITERATIONS.fetch_add(local_batch, Ordering::Relaxed);
            }
        });
    }

    // 4. Spawn watchdog & throughput sampler thread
    thread::Builder::new()
        .name("cpu-stress-watchdog".to_string())
        .spawn(move || {
            let start = Instant::now();
            let mut last_sample_instant = start;
            let mut last_sample_iters: u64 = 0;
            let mut seconds_running = 0u64;

            while CPU_STRESS_ACTIVE.load(Ordering::Relaxed)
                && CPU_STRESS_GENERATION.load(Ordering::Relaxed) == gen
            {
                thread::sleep(Duration::from_millis(500));

                let elapsed_total = start.elapsed();
                if elapsed_total >= Duration::from_secs(target_dur) {
                    if CPU_STRESS_GENERATION.load(Ordering::Relaxed) == gen {
                        CPU_STRESS_ACTIVE.store(false, Ordering::SeqCst);
                    }
                    break;
                }

                let sample_elapsed = last_sample_instant.elapsed();
                if sample_elapsed >= Duration::from_millis(900) {
                    let current_iters = TOTAL_ITERATIONS.load(Ordering::Relaxed);
                    let iters_diff = current_iters.saturating_sub(last_sample_iters);
                    let secs_f = sample_elapsed.as_secs_f64();
                    let rate = if secs_f > 0.0 {
                        (iters_diff as f64 / secs_f).round() as u64
                    } else {
                        iters_diff
                    };

                    CURRENT_ITERATIONS_PER_SEC.store(rate, Ordering::Relaxed);
                    last_sample_instant = Instant::now();
                    last_sample_iters = current_iters;
                    seconds_running += 1;

                    // Establish baseline during initial warmup (seconds 3..5) using smoothed average
                    if (3..=5).contains(&seconds_running) {
                        let prev_base = BASELINE_ITERATIONS_PER_SEC.load(Ordering::Relaxed);
                        let new_base = if prev_base == 0 {
                            rate
                        } else {
                            (prev_base + rate) / 2
                        };
                        BASELINE_ITERATIONS_PER_SEC.store(new_base, Ordering::Relaxed);
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;

    Ok(CpuStressStatus {
        is_running: true,
        threads: thread_count,
        elapsed_secs: 0,
        target_duration_secs: duration_secs.filter(|&d| d > 0),
        iterations_per_sec: 0,
        baseline_iterations_per_sec: 0,
    })
}

/// Immediately stops the CPU stress workload across all threads.
pub fn stop_cpu_stress() -> Result<(), String> {
    CPU_STRESS_ACTIVE.store(false, Ordering::SeqCst);
    CPU_STRESS_GENERATION.fetch_add(1, Ordering::SeqCst);
    ACTIVE_THREADS_COUNT.store(0, Ordering::SeqCst);
    if let Ok(mut lock) = STRESS_START_INSTANT.lock() {
        *lock = None;
    }
    Ok(())
}

/// Retrieves the current status of the CPU stress workload.
pub fn get_cpu_stress_status() -> Result<CpuStressStatus, String> {
    let is_running = CPU_STRESS_ACTIVE.load(Ordering::Relaxed);
    let threads = if is_running {
        ACTIVE_THREADS_COUNT.load(Ordering::Relaxed)
    } else {
        0
    };

    let elapsed_secs = if is_running {
        if let Ok(lock) = STRESS_START_INSTANT.lock() {
            lock.map(|start| start.elapsed().as_secs()).unwrap_or(0)
        } else {
            0
        }
    } else {
        0
    };

    let target_raw = TARGET_DURATION_SECS.load(Ordering::Relaxed);
    let target_duration_secs = if target_raw > 0 && target_raw < MAX_STRESS_DURATION_SECS {
        Some(target_raw)
    } else {
        None
    };

    let iterations_per_sec = if is_running {
        CURRENT_ITERATIONS_PER_SEC.load(Ordering::Relaxed)
    } else {
        0
    };

    let baseline_iterations_per_sec = if is_running {
        BASELINE_ITERATIONS_PER_SEC.load(Ordering::Relaxed)
    } else {
        0
    };

    Ok(CpuStressStatus {
        is_running,
        threads,
        elapsed_secs,
        target_duration_secs,
        iterations_per_sec,
        baseline_iterations_per_sec,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cpu_stress_start_stop() {
        let status = start_cpu_stress(Some(2), Some(2)).expect("Failed to start CPU stress");
        assert!(status.is_running);
        assert_eq!(status.threads, 2);

        // Sleep to let workers accumulate iterations
        thread::sleep(Duration::from_millis(300));

        let current = get_cpu_stress_status().expect("Failed to get status");
        assert!(current.is_running);
        assert_eq!(current.threads, 2);

        stop_cpu_stress().expect("Failed to stop stress");

        let stopped = get_cpu_stress_status().expect("Failed to get status");
        assert!(!stopped.is_running);
        assert_eq!(stopped.threads, 0);
    }
}
