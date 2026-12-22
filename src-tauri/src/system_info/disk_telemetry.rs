//! # Disk Telemetry
//!
//! Throughput and active time of the physical disks from the `PhysicalDisk`
//! performance counters, the same source Task Manager uses.

use super::types::DiskDeviceLive;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DiskSample {
    pub read_bytes_sec: u64,
    pub write_bytes_sec: u64,
    /// Active time of the busiest disk in percent.
    pub active_pct: f64,
    pub disks: Vec<DiskDeviceLive>,
}

/// Current disk load; all zero on the first call, because rates need two readings.
pub fn sample_disks() -> DiskSample {
    #[cfg(target_os = "windows")]
    {
        win::sample()
    }
    #[cfg(not(target_os = "windows"))]
    {
        DiskSample::default()
    }
}

/// Splits a counter instance such as `0 C: D:` into disk number and drive letters.
fn parse_instance(instance: &str) -> Option<(u32, String)> {
    let mut parts = instance.split_whitespace();
    let index = parts.next()?.parse().ok()?;
    Some((index, parts.collect::<Vec<_>>().join(" ")))
}

/// Joins the three counters per disk. `idle` is used instead of `% Disk Time`,
/// which exceeds 100 % as soon as several requests are queued.
fn build_sample(
    read: &[(String, f64)],
    write: &[(String, f64)],
    idle: &[(String, f64)],
) -> DiskSample {
    let value = |samples: &[(String, f64)], instance: &str| {
        samples
            .iter()
            .find(|(name, _)| name == instance)
            .map(|(_, value)| *value)
    };

    let mut disks: Vec<DiskDeviceLive> = read
        .iter()
        .filter_map(|(instance, read_rate)| {
            // `_Total` has no number and is dropped here.
            let (index, drive_letter) = parse_instance(instance)?;
            let active_pct = value(idle, instance)
                .map(|idle| (100.0 - idle).clamp(0.0, 100.0))
                .unwrap_or(0.0);
            Some(DiskDeviceLive {
                index,
                drive_letter,
                name: format!("Datenträger {}", index),
                read_bytes_sec: read_rate.max(0.0).round() as u64,
                write_bytes_sec: value(write, instance).unwrap_or(0.0).max(0.0).round() as u64,
                active_pct,
            })
        })
        .collect();
    disks.sort_by_key(|disk| disk.index);

    DiskSample {
        read_bytes_sec: disks.iter().map(|disk| disk.read_bytes_sec).sum(),
        write_bytes_sec: disks.iter().map(|disk| disk.write_bytes_sec).sum(),
        active_pct: disks.iter().map(|disk| disk.active_pct).fold(0.0, f64::max),
        disks,
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::{build_sample, DiskSample};
    use crate::system_info::pdh::{add_counter, open_query, read_counter_array};
    use std::sync::{Mutex, OnceLock};
    use windows::Win32::System::Performance::{
        PdhCollectQueryData, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
    };

    struct DiskCounters {
        query: PDH_HQUERY,
        read: PDH_HCOUNTER,
        write: PDH_HCOUNTER,
        idle: PDH_HCOUNTER,
    }

    // The PDH handles are plain process-wide handles; access is serialized by the Mutex.
    unsafe impl Send for DiskCounters {}

    static COUNTERS: OnceLock<Option<Mutex<DiskCounters>>> = OnceLock::new();

    fn open_counters() -> Option<DiskCounters> {
        // SAFETY: the handles stay open for the whole run of the program.
        unsafe {
            let query = open_query()?;
            let counters = DiskCounters {
                query,
                read: add_counter(query, r"\PhysicalDisk(*)\Disk Read Bytes/sec")?,
                write: add_counter(query, r"\PhysicalDisk(*)\Disk Write Bytes/sec")?,
                idle: add_counter(query, r"\PhysicalDisk(*)\% Idle Time")?,
            };
            // All three are rates: the first collection only primes them.
            PdhCollectQueryData(query);
            Some(counters)
        }
    }

    pub(super) fn sample() -> DiskSample {
        let Some(counters) = COUNTERS.get_or_init(|| open_counters().map(Mutex::new)) else {
            return DiskSample::default();
        };
        let counters = counters
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // SAFETY: the handles belong to the open query and are locked.
        unsafe {
            PdhCollectQueryData(counters.query);
            build_sample(
                &read_counter_array(counters.read, PDH_FMT_DOUBLE),
                &read_counter_array(counters.write, PDH_FMT_DOUBLE),
                &read_counter_array(counters.idle, PDH_FMT_DOUBLE),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn samples(values: &[(&str, f64)]) -> Vec<(String, f64)> {
        values
            .iter()
            .map(|(name, value)| (name.to_string(), *value))
            .collect()
    }

    #[test]
    fn counters_are_joined_per_disk_without_counting_the_total_twice() {
        let sample = build_sample(
            &samples(&[("1 D:", 50.0), ("0 C: E:", 100.4), ("_Total", 150.4)]),
            &samples(&[("0 C: E:", 10.0), ("1 D:", 0.0), ("_Total", 10.0)]),
            &samples(&[("0 C: E:", 75.0), ("1 D:", 100.3), ("_Total", 87.0)]),
        );
        assert_eq!(sample.read_bytes_sec, 150);
        assert_eq!(sample.write_bytes_sec, 10);
        assert_eq!(sample.active_pct, 25.0);
        assert_eq!(sample.disks.len(), 2);
        assert_eq!(sample.disks[0].drive_letter, "C: E:");
        assert_eq!(sample.disks[1].active_pct, 0.0);
    }

    #[test]
    fn no_counters_give_an_empty_sample() {
        assert_eq!(build_sample(&[], &[], &[]), DiskSample::default());
        assert_eq!(parse_instance("3"), Some((3, String::new())));
        assert_eq!(parse_instance("_Total"), None);
    }
}
