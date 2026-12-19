//! # Command Catalog Types & Models
//!
//! Enums and structures defining catalog commands, execution modes, risk tiers, and categories.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum RiskLevel {
    Low,
    Medium,
    High,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Category {
    Systemdateien,
    Datentraeger,
    WindowsUpdate,
    Netzwerk,
    EnergieAkku,
    StoreApps,
    BootWiederherstellung,
    Diagnose,
    StabilitaetHardware,
    SchnellzugriffWartung,
    ErweiterteWartung,
    Systemwerkzeuge,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExecutionMode {
    AppOutput,
    Terminal,
    CopyOnly,
    DirectLaunch,
}

#[derive(Serialize, Clone, Debug)]
pub struct CatalogEntry {
    pub id: &'static str,
    pub category: Category,
    pub name: &'static str,
    pub short_description: &'static str,
    pub risk: RiskLevel,
    pub requires_admin: bool,
    pub estimated_duration: &'static str,
    pub command: &'static str,
    pub execution_mode: ExecutionMode,
    pub expert_only: bool,
    pub purpose: &'static str,
    pub use_case: &'static str,
    pub output_hint: &'static str,
    pub limitations: &'static str,
    pub next_step: &'static str,
}
