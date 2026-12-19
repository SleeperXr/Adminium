// @vitest-environment jsdom
/**
 * @file printerSmbGuide.test.ts - Unit tests for Printer Scan-to-SMB Configuration Calculator
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  parseUncForPrinter,
  generatePrinterConfigs,
  updatePrinterCalculatorUI,
} from "./printerSmbGuide";

describe("printerSmbGuide module", () => {
  it("parses UNC paths into server, share, and subfolder components", () => {
    const p1 = parseUncForPrinter("\\\\192.168.1.100\\Scans\\Buchhaltung");
    expect(p1.server).toBe("192.168.1.100");
    expect(p1.share).toBe("Scans");
    expect(p1.subfolder).toBe("Buchhaltung");

    const p2 = parseUncForPrinter("//nas.local/scan/team1/inbox");
    expect(p2.server).toBe("nas.local");
    expect(p2.share).toBe("scan");
    expect(p2.subfolder).toBe("team1\\inbox");

    const p3 = parseUncForPrinter("\\\\SERVER\\SimpleShare");
    expect(p3.server).toBe("SERVER");
    expect(p3.share).toBe("SimpleShare");
    expect(p3.subfolder).toBe("");
  });

  it("generates correct brand-specific configuration profiles", () => {
    const configs = generatePrinterConfigs({
      server: "192.168.1.200",
      share: "Scanner",
      subfolder: "Office",
      domain: "CORP",
      username: "scanneruser",
      password: "secretpassword",
    });

    // Kyocera
    expect(configs.kyocera.serverAddress).toBe("192.168.1.200");
    expect(configs.kyocera.port).toBe(445);
    expect(configs.kyocera.folderPath).toBe("Scanner\\Office");
    expect(configs.kyocera.loginUser).toBe("CORP\\scanneruser");
    expect(configs.kyocera.webInterfaceName).toContain("Command Center RX");

    // Develop / Konica Minolta
    expect(configs.develop.serverAddress).toBe("192.168.1.200");
    expect(configs.develop.folderPath).toBe("Scanner\\Office");
    expect(configs.develop.loginUser).toBe("CORP\\scanneruser");
    expect(configs.develop.webInterfaceName).toContain("PageScope");

    // Brother
    expect(configs.brother.serverAddress).toBe("192.168.1.200");
    expect(configs.brother.folderPath).toBe("\\\\192.168.1.200\\Scanner\\Office");
    expect(configs.brother.loginUser).toBe("CORP\\scanneruser");

    // OKI
    expect(configs.oki.serverAddress).toBe("192.168.1.200");
    expect(configs.oki.folderPath).toBe("Scanner\\Office");
  });

  describe("UI updating in DOM", () => {
    beforeEach(() => {
      document.body.innerHTML = `
        <input id="smb-printer-calc-server" value="192.168.10.50" />
        <input id="smb-printer-calc-share" value="Freigabe" />
        <input id="smb-printer-calc-subfolder" value="Scans" />
        <input id="smb-printer-calc-domain" value="FIRMA" />
        <input id="smb-printer-calc-user" value="copier" />
        <input id="smb-printer-calc-pass" value="geheim" />
        <select id="smb-printer-calc-brand">
          <option value="kyocera" selected>Kyocera</option>
          <option value="develop">Develop</option>
        </select>

        <span id="smb-printer-out-web"></span>
        <span id="smb-printer-out-server"></span>
        <span id="smb-printer-out-port"></span>
        <span id="smb-printer-out-path"></span>
        <span id="smb-printer-out-user"></span>
        <span id="smb-printer-out-pass"></span>
        <span id="smb-printer-out-hint"></span>
      `;
    });

    it("updates DOM elements with calculated printer parameters", () => {
      updatePrinterCalculatorUI();

      expect(document.getElementById("smb-printer-out-web")?.textContent).toContain(
        "Command Center RX"
      );
      expect(document.getElementById("smb-printer-out-server")?.textContent).toBe("192.168.10.50");
      expect(document.getElementById("smb-printer-out-port")?.textContent).toBe("445");
      expect(document.getElementById("smb-printer-out-path")?.textContent).toBe("Freigabe\\Scans");
      expect(document.getElementById("smb-printer-out-user")?.textContent).toBe("FIRMA\\copier");
      expect(document.getElementById("smb-printer-out-pass")?.textContent).toBe("geheim");
    });
  });
});
