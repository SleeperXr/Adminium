//! # Diagnostic & Repair Command Catalog Module
//!
//! Declarative catalog of 79 Windows maintenance commands categorized across 12 functional areas.
//!
//! ## Execution Modes
//! - **`AppOutput`**: Real-time stdout/stderr streaming into frontend console logs.
//! - **`Terminal`**: Spawns external Windows Command Prompt / PowerShell window.
//! - **`DirectLaunch`**: Native Microsoft Management Console (MMC) applet launcher.
//! - **`CopyOnly`**: Command string preparation for Windows PE / Recovery Environment.

pub mod data;
pub mod runner;
pub mod types;

#[allow(unused_imports)]
pub use data::CATALOG;
#[allow(unused_imports)]
pub use runner::run_catalog_entry;
#[allow(unused_imports)]
pub use types::{CatalogEntry, Category, ExecutionMode, RiskLevel};

use tauri::{command, AppHandle};

#[command]
pub fn get_catalog() -> Vec<CatalogEntry> {
    CATALOG.to_vec()
}

#[command]
pub async fn execute_catalog_entry(app: AppHandle, id: String) -> Result<(), String> {
    run_catalog_entry(app, id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn test_catalog_integrity() {
        assert_eq!(
            CATALOG.len(),
            79,
            "Der Befehlskatalog muss exakt 79 Einträge enthalten."
        );

        let mut ids = HashSet::new();
        for entry in CATALOG {
            assert!(
                ids.insert(entry.id),
                "Doppelter ID-Eintrag im Katalog gefunden: {}",
                entry.id
            );
        }
    }
}
