//! # System Security Telemetry Probes

use super::cache::TimedCache;
use super::powershell::run_powershell;
use super::types::SecurityInfoResponse;
use std::time::Duration;

static SECURITY_INFO_CACHE: TimedCache<SecurityInfoResponse> =
    TimedCache::new(Duration::from_secs(60));

pub async fn get_security_info(force: Option<bool>) -> Result<SecurityInfoResponse, String> {
    SECURITY_INFO_CACHE
        .get_or_refresh(force.unwrap_or(false), || async {
            let script = include_str!("../scripts/get_security_info.ps1");
            let json_str = run_powershell(script).await?;
            serde_json::from_str::<SecurityInfoResponse>(&json_str).map_err(|e| {
                format!(
                    "Failed to parse SecurityInfo JSON: {}, Raw: {}",
                    e, json_str
                )
            })
        })
        .await
}
