//! # BitLocker Key Recovery Engine

use super::runner::run_powershell;
use super::scripts::BITLOCKER_KEY_SCRIPT;
use super::types::BitLockerKey;

pub async fn get_bitlocker_keys() -> Result<Vec<BitLockerKey>, String> {
    let raw = run_powershell(BITLOCKER_KEY_SCRIPT).await?;
    if raw.is_empty() || raw == "null" {
        return Ok(vec![]);
    }

    let v: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let arr = match v.as_array() {
        Some(a) => a.clone(),
        None => vec![v],
    };

    let keys = arr
        .iter()
        .map(|item| BitLockerKey {
            drive: item["drive"].as_str().unwrap_or("").to_string(),
            key_id: item["key_id"].as_str().unwrap_or("").to_string(),
            recovery_key: item["recovery_key"].as_str().unwrap_or("").to_string(),
        })
        .collect();

    Ok(keys)
}
