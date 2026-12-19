/**
 * @file exportHandlers.ts - Clipboard system report
 */

import { buildSystemReportText } from "./reportBuilder";

export { buildSystemReportText } from "./reportBuilder";

import { showStatusMsg } from "../../utils/status";
export { showStatusMsg };

export async function copySystemReport(
  globalSystemInfoGetter: (() => any) | null,
  globalSecurityGetter: (() => any) | null
): Promise<void> {
  const sys = globalSystemInfoGetter ? globalSystemInfoGetter() : null;
  const sec = globalSecurityGetter ? globalSecurityGetter() : null;

  if (!sys) {
    alert("Systeminformationen sind noch nicht geladen.");
    return;
  }

  const reportText = buildSystemReportText(sys, sec);

  try {
    await navigator.clipboard.writeText(reportText);
    showStatusMsg("System-Report in Zwischenablage kopiert!");
  } catch (err) {
    alert(`Fehler beim Kopieren: ${err}`);
  }
}
