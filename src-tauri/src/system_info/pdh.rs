//! # Performance Counter Helpers
//!
//! Thin wrappers around the PDH API shared by the GPU and disk telemetry.

use windows::core::PCWSTR;
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhGetFormattedCounterArrayW, PdhOpenQueryW, PDH_CSTATUS_NEW_DATA,
    PDH_CSTATUS_VALID_DATA, PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_LARGE, PDH_HCOUNTER,
    PDH_HQUERY, PDH_MORE_DATA,
};

pub fn open_query() -> Option<PDH_HQUERY> {
    let mut query = PDH_HQUERY::default();
    // SAFETY: `query` is a valid out pointer.
    (unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) } == 0).then_some(query)
}

/// Adds a counter by its English path, which works on every Windows language.
///
/// # Safety
/// `query` must be an open query.
pub unsafe fn add_counter(query: PDH_HQUERY, path: &str) -> Option<PDH_HCOUNTER> {
    let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    let mut counter = PDH_HCOUNTER::default();
    (PdhAddEnglishCounterW(query, PCWSTR(wide.as_ptr()), 0, &mut counter) == 0).then_some(counter)
}

/// Reads every instance of a wildcard counter as `(instance name, value)`.
///
/// # Safety
/// `counter` must belong to an open query.
pub unsafe fn read_counter_array(counter: PDH_HCOUNTER, format: PDH_FMT) -> Vec<(String, f64)> {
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
