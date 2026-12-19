/**
 * @file types.ts - Command Catalog Types and Constants
 */

export interface CatalogEntry {
  id: string;
  category: string;
  name: string;
  short_description: string;
  risk: "Low" | "Medium" | "High";
  requires_admin: boolean;
  estimated_duration: string;
  command: string;
  execution_mode: "AppOutput" | "Terminal" | "CopyOnly" | "DirectLaunch";
  expert_only: boolean;
  purpose: string;
  use_case: string;
  output_hint: string;
  limitations: string;
  next_step: string;
}

export const categoryDisplayNames: { [key: string]: string } = {
  All: "Alle Befehle",
  Systemdateien: "Systemdateien",
  Datentraeger: "Datenträger",
  WindowsUpdate: "Windows Update",
  Netzwerk: "Netzwerk",
  EnergieAkku: "Energie & Akku",
  StoreApps: "Store & Apps",
  BootWiederherstellung: "Boot & Wiederherstellung",
  Diagnose: "Diagnose",
  StabilitaetHardware: "Stabilität & Hardware",
  SchnellzugriffWartung: "Schnellzugriff & Wartung",
  Systemwerkzeuge: "Systemwerkzeuge",
  ErweiterteWartung: "Erweiterte Wartung",
};
