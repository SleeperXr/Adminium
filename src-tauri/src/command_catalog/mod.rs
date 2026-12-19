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
pub fn get_catalog_by_category(category: String) -> Vec<CatalogEntry> {
    let cat = match category.as_str() {
        "Systemdateien" => Category::Systemdateien,
        "Datentraeger" => Category::Datentraeger,
        "WindowsUpdate" => Category::WindowsUpdate,
        "Netzwerk" => Category::Netzwerk,
        "EnergieAkku" => Category::EnergieAkku,
        "StoreApps" => Category::StoreApps,
        "BootWiederherstellung" => Category::BootWiederherstellung,
        "Diagnose" => Category::Diagnose,
        "StabilitaetHardware" => Category::StabilitaetHardware,
        "SchnellzugriffWartung" => Category::SchnellzugriffWartung,
        "ErweiterteWartung" => Category::ErweiterteWartung,
        "Systemwerkzeuge" => Category::Systemwerkzeuge,
        _ => return Vec::new(),
    };

    CATALOG
        .iter()
        .filter(|e| e.category == cat)
        .cloned()
        .collect()
}

#[command]
pub fn get_catalog_entry(id: String) -> Result<CatalogEntry, String> {
    CATALOG
        .iter()
        .find(|e| e.id == id)
        .cloned()
        .ok_or_else(|| format!("Befehl mit ID {} nicht gefunden.", id))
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

    #[test]
    fn test_get_catalog_by_category() {
        let system_entries = get_catalog_by_category("Systemdateien".to_string());
        assert_eq!(system_entries.len(), 8);
    }

    #[test]
    fn test_get_catalog_entry() {
        let entry = get_catalog_entry("dism_check".to_string()).unwrap();
        assert_eq!(entry.name, "DISM Schnellprüfung");
        assert_eq!(entry.category, Category::Systemdateien);

        let missing = get_catalog_entry("non_existent_id".to_string());
        assert!(missing.is_err());
    }
}
