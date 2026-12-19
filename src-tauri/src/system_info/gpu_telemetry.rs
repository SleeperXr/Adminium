//! # Vendor-neutral GPU Telemetry
//!
//! Reads every hardware GPU the way Task Manager does, so Intel and AMD adapters
//! show up next to NVIDIA ones:
//! - DXGI enumerates the adapters (name, vendor, VRAM size, LUID),
//! - the `GPU Engine` / `GPU Adapter Memory` performance counters give load and
//!   memory use per adapter LUID (WDDM 2.0+, any vendor),
//! - `D3DKMTQueryAdapterInfo(KMTQAITYPE_ADAPTERPERFDATA)` gives the temperature
//!   where the driver reports one (dedicated GPUs; most iGPUs have no sensor).
//!
//! `nvidia-smi` only fills in the temperature for NVIDIA drivers too old for D3DKMT.

use super::types::GpuDeviceLive;
use std::collections::{HashMap, HashSet};

/// Below this much dedicated memory an adapter is treated as integrated
/// (Intel UHD/Iris, AMD APU carve-outs); Intel Arc and every discrete card sit above it.
const INTEGRATED_DEDICATED_LIMIT: u64 = 1024 * 1024 * 1024;
const MB: f64 = 1024.0 * 1024.0;

#[derive(Clone, Debug)]
pub struct GpuAdapter {
    /// `luid_0x…_0x…` in lower case, as it appears in the counter instance names.
    pub key: String,
    pub luid_low: u32,
    pub luid_high: i32,
    pub name: String,
    pub vendor_id: u32,
    pub dedicated_bytes: u64,
    pub shared_bytes: u64,
}

impl GpuAdapter {
    pub fn is_integrated(&self) -> bool {
        self.dedicated_bytes < INTEGRATED_DEDICATED_LIMIT
    }
}

pub fn vendor_name(vendor_id: u32) -> &'static str {
    match vendor_id {
        0x10DE => "NVIDIA",
        0x1002 | 0x1022 => "AMD",
        0x8086 => "Intel",
        0x5143 => "Qualcomm",
        0x1414 => "Microsoft",
        _ => "Unbekannt",
    }
}

pub fn luid_key(high: i32, low: u32) -> String {
    format!("luid_0x{:08x}_0x{:08x}", high as u32, low)
}

/// `pid_42_luid_0x00000000_0x0000D1F2_phys_0_eng_3_engtype_3D` → `luid_0x00000000_0x0000d1f2`.
pub fn adapter_key_from_instance(instance: &str) -> Option<String> {
    let lower = instance.to_ascii_lowercase();
    let start = lower.find("luid_")?;
    // "luid_" + "0x" + 8 hex + "_" + "0x" + 8 hex
    lower.get(start..start + 26).map(str::to_string)
}

/// Engine identity without the process: `luid_…_phys_0_eng_3`.
fn engine_key_from_instance(instance: &str) -> Option<String> {
    let lower = instance.to_ascii_lowercase();
    let start = lower.find("luid_")?;
    let end = lower.find("_engtype").unwrap_or(lower.len());
    (end > start).then(|| lower[start..end].to_string())
}

/// Task Manager's rule: each engine is summed over all processes, and the
/// adapter's load is its busiest engine (3D, video decode, compute, …).
pub fn aggregate_engine_usage(samples: &[(String, f64)]) -> HashMap<String, f64> {
    let mut per_engine: HashMap<String, f64> = HashMap::new();
    for (instance, value) in samples {
        if let Some(engine) = engine_key_from_instance(instance) {
            *per_engine.entry(engine).or_default() += value;
        }
    }

    let mut per_adapter: HashMap<String, f64> = HashMap::new();
    for (engine, total) in per_engine {
        if let Some(adapter) = adapter_key_from_instance(&engine) {
            let slot = per_adapter.entry(adapter).or_default();
            *slot = slot.max(total.clamp(0.0, 100.0));
        }
    }
    per_adapter
}

/// Sums memory counter instances (`luid_…_phys_N`) per adapter.
pub fn sum_by_adapter(samples: &[(String, f64)]) -> HashMap<String, f64> {
    let mut per_adapter: HashMap<String, f64> = HashMap::new();
    for (instance, value) in samples {
        if let Some(adapter) = adapter_key_from_instance(instance) {
            *per_adapter.entry(adapter).or_default() += value;
        }
    }
    per_adapter
}

/// D3DKMT reports deci-degrees; 0 or implausible values mean "no sensor".
pub fn temperature_from_deci_celsius(raw: u32) -> f64 {
    if raw == 0 || raw > 1500 {
        0.0
    } else {
        raw as f64 / 10.0
    }
}

pub struct CounterSnapshot {
    pub engine: Vec<(String, f64)>,
    pub dedicated: Vec<(String, f64)>,
    pub shared: Vec<(String, f64)>,
}

/// Indirect display drivers (Sunshine, Virtual Desktop, Parsec, …) show up in DXGI
/// as copies of the GPU that renders for them, each with its own LUID but without
/// counters. Only adapters the GPU counters know are real; filtering by LUID rather
/// than by name keeps two identical physical cards apart.
pub fn adapters_with_counters(
    adapters: &[GpuAdapter],
    counters: &CounterSnapshot,
) -> Vec<GpuAdapter> {
    let known: HashSet<String> = counters
        .engine
        .iter()
        .chain(&counters.dedicated)
        .chain(&counters.shared)
        .filter_map(|(instance, _)| adapter_key_from_instance(instance))
        .collect();
    if known.is_empty() {
        // No counter data at all: better to show every adapter than none.
        return adapters.to_vec();
    }
    adapters
        .iter()
        .filter(|a| known.contains(&a.key))
        .cloned()
        .collect()
}

/// Combines adapters, counter values and temperatures into one reading per GPU,
/// discrete cards first.
pub fn build_devices(
    adapters: &[GpuAdapter],
    counters: &CounterSnapshot,
    temps: &HashMap<String, f64>,
) -> Vec<GpuDeviceLive> {
    let usage = aggregate_engine_usage(&counters.engine);
    let dedicated = sum_by_adapter(&counters.dedicated);
    let shared = sum_by_adapter(&counters.shared);

    let mut devices: Vec<(u64, GpuDeviceLive)> = adapters
        .iter()
        .map(|a| {
            let integrated = a.is_integrated();
            let dedicated_used = dedicated.get(&a.key).copied().unwrap_or(0.0);
            let shared_used = shared.get(&a.key).copied().unwrap_or(0.0);
            let (used, total) = if integrated {
                (
                    dedicated_used + shared_used,
                    (a.dedicated_bytes + a.shared_bytes) as f64,
                )
            } else {
                (dedicated_used, a.dedicated_bytes as f64)
            };
            let device = GpuDeviceLive {
                name: a.name.clone(),
                vendor: vendor_name(a.vendor_id).to_string(),
                usage: usage.get(&a.key).copied().unwrap_or(0.0),
                temp: temps.get(&a.key).copied().unwrap_or(0.0),
                vram_used_mb: (used / MB).round() as u64,
                vram_total_mb: (total / MB).round() as u64,
                integrated,
            };
            (a.dedicated_bytes, device)
        })
        .collect();

    devices.sort_by_key(|(dedicated, _)| std::cmp::Reverse(*dedicated));
    devices.into_iter().map(|(_, d)| d).collect()
}

/// Parses `nvidia-smi --query-gpu=name,temperature.gpu` lines into (name, °C).
pub fn parse_nvidia_smi_temps(stdout: &str) -> Vec<(String, f64)> {
    stdout
        .lines()
        .filter_map(|line| {
            let (name, temp) = line.rsplit_once(',')?;
            let temp = temp.trim().parse::<f64>().ok()?;
            Some((name.trim().to_string(), temp))
        })
        .collect()
}

/// Reads every hardware GPU. Empty when DXGI or the GPU counters are unavailable.
pub fn sample_gpus() -> Vec<GpuDeviceLive> {
    #[cfg(target_os = "windows")]
    {
        win::sample()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::*;
    use std::sync::{Mutex, OnceLock};
    use windows::core::PCWSTR;
    use windows::Wdk::Graphics::Direct3D::{
        D3DKMTCloseAdapter, D3DKMTOpenAdapterFromLuid, D3DKMTQueryAdapterInfo,
        D3DKMT_ADAPTER_PERFDATA, D3DKMT_CLOSEADAPTER, D3DKMT_OPENADAPTERFROMLUID,
        D3DKMT_QUERYADAPTERINFO, KMTQAITYPE_ADAPTERPERFDATA,
    };
    use windows::Win32::Foundation::LUID;
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };
    use windows::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
        PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W,
        PDH_FMT_DOUBLE, PDH_FMT_LARGE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
    };

    const MICROSOFT_VENDOR_ID: u32 = 0x1414;

    static ADAPTERS: OnceLock<Vec<GpuAdapter>> = OnceLock::new();
    static COUNTERS: OnceLock<Option<Mutex<PdhCounters>>> = OnceLock::new();

    struct PdhCounters {
        query: PDH_HQUERY,
        engine: PDH_HCOUNTER,
        dedicated: PDH_HCOUNTER,
        shared: PDH_HCOUNTER,
    }

    // The PDH handles are plain process-wide handles; access is serialized by the Mutex.
    unsafe impl Send for PdhCounters {}

    pub(super) fn sample() -> Vec<GpuDeviceLive> {
        let adapters = ADAPTERS.get_or_init(enumerate_adapters);
        if adapters.is_empty() {
            return Vec::new();
        }
        let Some(counters) = COUNTERS.get_or_init(|| open_counters().map(Mutex::new)) else {
            return Vec::new();
        };
        let snapshot = match counters.lock() {
            Ok(guard) => guard.collect(),
            Err(_) => return Vec::new(),
        };

        let adapters = adapters_with_counters(adapters, &snapshot);
        let mut temps: HashMap<String, f64> = adapters
            .iter()
            .map(|a| (a.key.clone(), read_temperature(a)))
            .collect();
        fill_nvidia_temps_from_smi(&adapters, &mut temps);

        build_devices(&adapters, &snapshot, &temps)
    }

    fn enumerate_adapters() -> Vec<GpuAdapter> {
        let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
            return Vec::new();
        };
        let mut adapters = Vec::new();
        let mut index = 0;
        while let Ok(adapter) = unsafe { factory.EnumAdapters1(index) } {
            index += 1;
            let Ok(desc) = (unsafe { adapter.GetDesc1() }) else {
                continue;
            };
            // Skips WARP and the Microsoft Basic Render Driver, which are not hardware.
            if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0
                || desc.VendorId == MICROSOFT_VENDOR_ID
            {
                continue;
            }
            let name_len = desc.Description.iter().position(|&c| c == 0).unwrap_or(128);
            adapters.push(GpuAdapter {
                key: luid_key(desc.AdapterLuid.HighPart, desc.AdapterLuid.LowPart),
                luid_low: desc.AdapterLuid.LowPart,
                luid_high: desc.AdapterLuid.HighPart,
                name: String::from_utf16_lossy(&desc.Description[..name_len])
                    .trim()
                    .to_string(),
                vendor_id: desc.VendorId,
                dedicated_bytes: desc.DedicatedVideoMemory as u64,
                shared_bytes: desc.SharedSystemMemory as u64,
            });
        }
        adapters
    }

    fn open_counters() -> Option<PdhCounters> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let add = |path: &str| -> Option<PDH_HCOUNTER> {
                let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
                let mut counter = PDH_HCOUNTER::default();
                (PdhAddEnglishCounterW(query, PCWSTR(wide.as_ptr()), 0, &mut counter) == 0)
                    .then_some(counter)
            };
            let counters = PdhCounters {
                query,
                engine: add(r"\GPU Engine(*)\Utilization Percentage")?,
                dedicated: add(r"\GPU Adapter Memory(*)\Dedicated Usage")?,
                shared: add(r"\GPU Adapter Memory(*)\Shared Usage")?,
            };
            // Utilization is a rate counter: the first collection only primes it.
            PdhCollectQueryData(query);
            Some(counters)
        }
    }

    impl PdhCounters {
        fn collect(&self) -> CounterSnapshot {
            unsafe {
                PdhCollectQueryData(self.query);
                CounterSnapshot {
                    engine: read_counter_array(self.engine, PDH_FMT_DOUBLE),
                    dedicated: read_counter_array(self.dedicated, PDH_FMT_LARGE),
                    shared: read_counter_array(self.shared, PDH_FMT_LARGE),
                }
            }
        }
    }

    unsafe fn read_counter_array(counter: PDH_HCOUNTER, format: PDH_FMT) -> Vec<(String, f64)> {
        // Instances come and go with processes, so the size can change between calls.
        for _ in 0..3 {
            let mut size = 0u32;
            let mut count = 0u32;
            let status = PdhGetFormattedCounterArrayW(counter, format, &mut size, &mut count, None);
            if status != PDH_MORE_DATA || size == 0 {
                return Vec::new();
            }
            // u64 storage keeps the item array 8-byte aligned.
            let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
            let items = buffer.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            let status =
                PdhGetFormattedCounterArrayW(counter, format, &mut size, &mut count, Some(items));
            if status == PDH_MORE_DATA {
                continue;
            }
            if status != 0 {
                return Vec::new();
            }
            return std::slice::from_raw_parts(items, count as usize)
                .iter()
                .filter(|item| {
                    matches!(
                        item.FmtValue.CStatus,
                        PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA
                    )
                })
                .map(|item| {
                    let value = if format == PDH_FMT_LARGE {
                        item.FmtValue.Anonymous.largeValue as f64
                    } else {
                        item.FmtValue.Anonymous.doubleValue
                    };
                    (item.szName.to_string().unwrap_or_default(), value)
                })
                .collect();
        }
        Vec::new()
    }

    fn read_temperature(adapter: &GpuAdapter) -> f64 {
        unsafe {
            let mut open = D3DKMT_OPENADAPTERFROMLUID {
                AdapterLuid: LUID {
                    LowPart: adapter.luid_low,
                    HighPart: adapter.luid_high,
                },
                hAdapter: 0,
            };
            if D3DKMTOpenAdapterFromLuid(&mut open).is_err() {
                return 0.0;
            }
            let mut perf = D3DKMT_ADAPTER_PERFDATA::default();
            let mut query = D3DKMT_QUERYADAPTERINFO {
                hAdapter: open.hAdapter,
                Type: KMTQAITYPE_ADAPTERPERFDATA,
                pPrivateDriverData: &mut perf as *mut _ as *mut std::ffi::c_void,
                PrivateDriverDataSize: std::mem::size_of::<D3DKMT_ADAPTER_PERFDATA>() as u32,
            };
            let ok = D3DKMTQueryAdapterInfo(&mut query).is_ok();
            let _ = D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER {
                hAdapter: open.hAdapter,
            });
            if ok {
                temperature_from_deci_celsius(perf.Temperature)
            } else {
                0.0
            }
        }
    }

    fn fill_nvidia_temps_from_smi(adapters: &[GpuAdapter], temps: &mut HashMap<String, f64>) {
        let missing: Vec<&GpuAdapter> = adapters
            .iter()
            .filter(|a| a.vendor_id == 0x10DE && temps.get(&a.key).copied().unwrap_or(0.0) <= 0.0)
            .collect();
        if missing.is_empty() {
            return;
        }

        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let Ok(out) = std::process::Command::new("nvidia-smi")
            .args([
                "--query-gpu=name,temperature.gpu",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            return;
        };
        if !out.status.success() {
            return;
        }
        let rows = parse_nvidia_smi_temps(&String::from_utf8_lossy(&out.stdout));
        for adapter in missing {
            let by_name = rows
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case(&adapter.name));
            let single = (rows.len() == 1).then(|| &rows[0]);
            if let Some((_, temp)) = by_name.or(single) {
                temps.insert(adapter.key.clone(), *temp);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn adapter(
        key: &str,
        name: &str,
        vendor_id: u32,
        dedicated_mb: u64,
        shared_mb: u64,
    ) -> GpuAdapter {
        GpuAdapter {
            key: key.to_string(),
            luid_low: 0,
            luid_high: 0,
            name: name.to_string(),
            vendor_id,
            dedicated_bytes: dedicated_mb * 1024 * 1024,
            shared_bytes: shared_mb * 1024 * 1024,
        }
    }

    #[test]
    fn luid_key_matches_counter_instance_format() {
        assert_eq!(luid_key(0, 0xD1F2), "luid_0x00000000_0x0000d1f2");
        assert_eq!(
            adapter_key_from_instance("pid_42_luid_0x00000000_0x0000D1F2_phys_0_eng_3_engtype_3D"),
            Some("luid_0x00000000_0x0000d1f2".to_string())
        );
        assert_eq!(
            adapter_key_from_instance("luid_0x00000000_0x0000D1F2_phys_0"),
            Some("luid_0x00000000_0x0000d1f2".to_string())
        );
        assert_eq!(adapter_key_from_instance("_Total"), None);
    }

    #[test]
    fn engine_usage_sums_processes_and_takes_busiest_engine() {
        let samples = vec![
            (
                "pid_1_luid_0x00000000_0x0000AAAA_phys_0_eng_0_engtype_3D".to_string(),
                30.0,
            ),
            (
                "pid_2_luid_0x00000000_0x0000AAAA_phys_0_eng_0_engtype_3D".to_string(),
                25.0,
            ),
            (
                "pid_3_luid_0x00000000_0x0000AAAA_phys_0_eng_4_engtype_VideoDecode".to_string(),
                40.0,
            ),
            (
                "pid_1_luid_0x00000000_0x0000BBBB_phys_0_eng_0_engtype_3D".to_string(),
                7.5,
            ),
        ];
        let usage = aggregate_engine_usage(&samples);
        assert_eq!(usage["luid_0x00000000_0x0000aaaa"], 55.0);
        assert_eq!(usage["luid_0x00000000_0x0000bbbb"], 7.5);
    }

    #[test]
    fn engine_usage_is_capped_at_100() {
        let samples = vec![
            (
                "pid_1_luid_0x00000000_0x0000AAAA_phys_0_eng_0_engtype_3D".to_string(),
                80.0,
            ),
            (
                "pid_2_luid_0x00000000_0x0000AAAA_phys_0_eng_0_engtype_3D".to_string(),
                60.0,
            ),
        ];
        assert_eq!(
            aggregate_engine_usage(&samples)["luid_0x00000000_0x0000aaaa"],
            100.0
        );
    }

    #[test]
    fn devices_cover_intel_amd_and_nvidia_with_discrete_first() {
        let adapters = vec![
            adapter(
                "luid_0x00000000_0x0000aaaa",
                "Intel(R) UHD Graphics 770",
                0x8086,
                128,
                16384,
            ),
            adapter(
                "luid_0x00000000_0x0000bbbb",
                "AMD Radeon RX 7800 XT",
                0x1002,
                16368,
                16384,
            ),
            adapter(
                "luid_0x00000000_0x0000cccc",
                "NVIDIA GeForce RTX 4070",
                0x10DE,
                12282,
                16384,
            ),
        ];
        let counters = CounterSnapshot {
            engine: vec![
                (
                    "pid_1_luid_0x00000000_0x0000AAAA_phys_0_eng_0_engtype_3D".to_string(),
                    12.0,
                ),
                (
                    "pid_1_luid_0x00000000_0x0000BBBB_phys_0_eng_0_engtype_3D".to_string(),
                    64.0,
                ),
            ],
            dedicated: vec![
                ("luid_0x00000000_0x0000AAAA_phys_0".to_string(), 64.0 * MB),
                ("luid_0x00000000_0x0000BBBB_phys_0".to_string(), 4096.0 * MB),
                ("luid_0x00000000_0x0000CCCC_phys_0".to_string(), 0.0),
            ],
            shared: vec![
                ("luid_0x00000000_0x0000AAAA_phys_0".to_string(), 960.0 * MB),
                ("luid_0x00000000_0x0000BBBB_phys_0".to_string(), 100.0 * MB),
            ],
        };
        let temps = HashMap::from([("luid_0x00000000_0x0000bbbb".to_string(), 58.0)]);

        let devices = build_devices(&adapters, &counters, &temps);
        let names: Vec<&str> = devices.iter().map(|d| d.vendor.as_str()).collect();
        assert_eq!(names, ["AMD", "NVIDIA", "Intel"]);

        let amd = &devices[0];
        assert_eq!(amd.usage, 64.0);
        assert_eq!(amd.temp, 58.0);
        assert_eq!(amd.vram_used_mb, 4096);
        assert_eq!(amd.vram_total_mb, 16368);
        assert!(!amd.integrated);

        let intel = &devices[2];
        assert!(intel.integrated);
        assert_eq!(intel.usage, 12.0);
        assert_eq!(intel.temp, 0.0);
        assert_eq!(intel.vram_used_mb, 1024);
        assert_eq!(intel.vram_total_mb, 128 + 16384);

        let idle_nvidia = &devices[1];
        assert_eq!(idle_nvidia.usage, 0.0);
        assert_eq!(idle_nvidia.vram_used_mb, 0);
    }

    #[test]
    fn indirect_display_copies_without_counters_are_dropped() {
        let adapters = vec![
            adapter(
                "luid_0x00000000_0x0010960f",
                "NVIDIA GeForce RTX 4070 SUPER",
                0x10DE,
                12000,
                16000,
            ),
            adapter(
                "luid_0x00000000_0x0004a48d",
                "NVIDIA GeForce RTX 4070 SUPER",
                0x10DE,
                12000,
                16000,
            ),
            adapter(
                "luid_0x00000000_0x00044e66",
                "NVIDIA GeForce RTX 4070 SUPER",
                0x10DE,
                12000,
                16000,
            ),
        ];
        let counters = CounterSnapshot {
            engine: vec![],
            dedicated: vec![("luid_0x00000000_0x0010960F_phys_0".to_string(), 1800.0 * MB)],
            shared: vec![],
        };
        let kept = adapters_with_counters(&adapters, &counters);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].key, "luid_0x00000000_0x0010960f");

        let no_counters = CounterSnapshot {
            engine: vec![],
            dedicated: vec![],
            shared: vec![],
        };
        assert_eq!(adapters_with_counters(&adapters, &no_counters).len(), 3);
    }

    #[test]
    fn deci_celsius_conversion_rejects_missing_sensor() {
        assert_eq!(temperature_from_deci_celsius(0), 0.0);
        assert_eq!(temperature_from_deci_celsius(455), 45.5);
        assert_eq!(temperature_from_deci_celsius(65535), 0.0);
    }

    #[test]
    fn nvidia_smi_temps_parse_names_with_commas() {
        let rows = parse_nvidia_smi_temps("NVIDIA GeForce RTX 4070 SUPER, 41\nbroken line\n");
        assert_eq!(
            rows,
            vec![("NVIDIA GeForce RTX 4070 SUPER".to_string(), 41.0)]
        );
    }

    #[test]
    fn sample_gpus_reads_this_machine() {
        // The first sample only primes the utilization rate counter.
        sample_gpus();
        std::thread::sleep(std::time::Duration::from_millis(500));
        let devices = sample_gpus();
        println!("Detected GPUs: {:#?}", devices);
        for device in &devices {
            assert!(!device.name.is_empty());
            assert!((0.0..=100.0).contains(&device.usage));
        }
    }

    #[test]
    fn vendor_names_cover_common_gpu_vendors() {
        assert_eq!(vendor_name(0x10DE), "NVIDIA");
        assert_eq!(vendor_name(0x1002), "AMD");
        assert_eq!(vendor_name(0x8086), "Intel");
        assert_eq!(vendor_name(0xFFFF), "Unbekannt");
    }
}
