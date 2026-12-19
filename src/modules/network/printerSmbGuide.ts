/**
 * @file printerSmbGuide.ts - Printer Scan-to-SMB Configuration Calculator
 *
 * Generates exact manufacturer-specific input values for MFP web interfaces
 * (Kyocera, Develop / Konica Minolta, Brother, OKI, Universal).
 */

export interface PrinterConfigResult {
  brand: string;
  brandName: string;
  webInterfaceName: string;
  serverAddress: string;
  port: number;
  folderPath: string;
  loginUser: string;
  passwordPlaceholder: string;
  brandSpecificHint: string;
}

export interface PrinterInputParams {
  server: string;
  share: string;
  subfolder?: string;
  domain?: string;
  username: string;
  password?: string;
}

/**
 * Parses a UNC path (e.g. "\\192.168.1.100\Scans\Abt1") into server, share, and subfolder components.
 */
export function parseUncForPrinter(unc: string): {
  server: string;
  share: string;
  subfolder: string;
} {
  const clean = unc.trim().replace(/^[/\\\\]+/, "");
  const parts = clean.split(/[/\\\\]+/);
  const server = parts[0] || "";
  const share = parts[1] || "";
  const subfolder = parts.slice(2).join("\\");
  return { server, share, subfolder };
}

/**
 * Generates brand-tailored Scan-to-SMB configuration parameters.
 */
export function generatePrinterConfigs(
  params: PrinterInputParams
): Record<string, PrinterConfigResult> {
  const server = params.server.trim();
  const share = params.share.trim().replace(/^[/\\\\]+|[/\\\\]+$/g, "");
  const subfolder = (params.subfolder || "").trim().replace(/^[/\\\\]+|[/\\\\]+$/g, "");
  const username = params.username.trim();
  const domain = (params.domain || "").trim();
  const password = params.password || "";

  // Combine share + subfolder with standard backslash
  const combinedRelPath = subfolder ? `${share}\\${subfolder}` : share;
  const userWithDomain = domain ? `${domain}\\${username}` : username;

  return {
    kyocera: {
      brand: "kyocera",
      brandName: "Kyocera (TASKalfa / ECOSYS)",
      webInterfaceName: "Command Center RX (Adressbuch > Hinzufügen > SMB)",
      serverAddress: server,
      port: 445,
      folderPath: combinedRelPath,
      loginUser: userWithDomain,
      passwordPlaceholder: password ? "********" : "(Passwort des Scan-Users)",
      brandSpecificHint:
        "Wichtig bei Kyocera: Pfad OHNE führenden Backslash eintragen (z.B. Scans\\Abteilung). Port auf 445 setzen.",
    },
    develop: {
      brand: "develop",
      brandName: "Develop (ineo) / Konica Minolta (bizhub)",
      webInterfaceName: "PageScope Web Connection (Zielverwaltung / Adressbuch > SMB)",
      serverAddress: server,
      port: 445,
      folderPath: combinedRelPath,
      loginUser: userWithDomain,
      passwordPlaceholder: password ? "********" : "(Passwort des Scan-Users)",
      brandSpecificHint:
        "Wichtig bei Develop/Konica: 'Host-Adresse' ist nur die IP/DNS. 'Dateipfad' ist der Freigabename ohne führenden Slash (z.B. Freigabe\\Ordner).",
    },
    brother: {
      brand: "brother",
      brandName: "Brother (MFC / DCP Series)",
      webInterfaceName: "Web Based Management (Scannen > Scan to FTP/SFTP/Netzwerk > Netzwerk)",
      serverAddress: server,
      port: 445,
      folderPath: `\\\\${server}\\${combinedRelPath}`,
      loginUser: userWithDomain,
      passwordPlaceholder: password ? "********" : "(Passwort des Scan-Users)",
      brandSpecificHint:
        "Bei Brother-Modellen akzeptiert 'Netzwerkordnerpfad' meist den vollständigen UNC-Pfad (\\\\Server\\Freigabe) oder getrennt je nach Firmware.",
    },
    oki: {
      brand: "oki",
      brandName: "OKI (MC / MB Multifunktionsdrucker)",
      webInterfaceName: "OKI Admin Web Interface (Profile / Adressbuch > Freigegebener Ordner)",
      serverAddress: server,
      port: 445,
      folderPath: combinedRelPath,
      loginUser: userWithDomain,
      passwordPlaceholder: password ? "********" : "(Passwort des Scan-Users)",
      brandSpecificHint:
        "Port 445 aktivieren. Serveradresse als reine IP ohne führende Schrägstriche eingeben.",
    },
    universal: {
      brand: "universal",
      brandName: "Universell (Canon / HP / Ricoh / Lexmark)",
      webInterfaceName: "Hersteller-Weboberfläche (Adressbuch > Scan-to-Folder)",
      serverAddress: server,
      port: 445,
      folderPath: combinedRelPath,
      loginUser: userWithDomain,
      passwordPlaceholder: password ? "********" : "(Passwort des Scan-Users)",
      brandSpecificHint:
        "Bei modernen Geräten SMBv2/v3 erzwingen. Freigabename und Unterordner trennen, falls das Gerät separate Felder verlangt.",
    },
  };
}

/**
 * Updates the UI display elements of the printer configuration calculator.
 */
export function updatePrinterCalculatorUI(): void {
  const server =
    (document.getElementById("smb-printer-calc-server") as HTMLInputElement | null)?.value || "";
  const share =
    (document.getElementById("smb-printer-calc-share") as HTMLInputElement | null)?.value || "";
  const subfolder =
    (document.getElementById("smb-printer-calc-subfolder") as HTMLInputElement | null)?.value || "";
  const domain =
    (document.getElementById("smb-printer-calc-domain") as HTMLInputElement | null)?.value || "";
  const username =
    (document.getElementById("smb-printer-calc-user") as HTMLInputElement | null)?.value || "";
  const password =
    (document.getElementById("smb-printer-calc-pass") as HTMLInputElement | null)?.value || "";

  const brandSelect = document.getElementById("smb-printer-calc-brand") as HTMLSelectElement | null;
  const brand = brandSelect ? brandSelect.value : "kyocera";

  const configs = generatePrinterConfigs({
    server: server || "192.168.1.100",
    share: share || "Scans",
    subfolder,
    domain,
    username: username || "scanuser",
    password,
  });

  const selected = configs[brand] || configs["kyocera"];

  const outWeb = document.getElementById("smb-printer-out-web");
  const outServer = document.getElementById("smb-printer-out-server");
  const outPort = document.getElementById("smb-printer-out-port");
  const outPath = document.getElementById("smb-printer-out-path");
  const outUser = document.getElementById("smb-printer-out-user");
  const outPass = document.getElementById("smb-printer-out-pass");
  const outHint = document.getElementById("smb-printer-out-hint");

  if (outWeb) outWeb.textContent = selected.webInterfaceName;
  if (outServer) outServer.textContent = selected.serverAddress;
  if (outPort) outPort.textContent = String(selected.port);
  if (outPath) outPath.textContent = selected.folderPath;
  if (outUser) outUser.textContent = selected.loginUser;
  if (outPass) outPass.textContent = password ? password : "(Eingegebenes Kennwort)";
  if (outHint) outHint.textContent = selected.brandSpecificHint;
}

/**
 * Copies a text value to clipboard and shows quick feedback.
 */
function copyToClipboard(text: string, buttonEl?: HTMLElement | null): void {
  if (!text) return;
  navigator.clipboard.writeText(text);
  if (buttonEl) {
    const orig = buttonEl.innerHTML;
    buttonEl.innerHTML = `<i data-lucide="check" style="width:14px; height:14px;"></i>`;
    setTimeout(() => {
      buttonEl.innerHTML = orig;
    }, 1500);
  }
}

/**
 * Initializes and binds interactive controls for the printer scan calculator.
 */
export function bindPrinterGuideControls(): void {
  const inputIds = [
    "smb-printer-calc-server",
    "smb-printer-calc-share",
    "smb-printer-calc-subfolder",
    "smb-printer-calc-domain",
    "smb-printer-calc-user",
    "smb-printer-calc-pass",
    "smb-printer-calc-brand",
  ];

  inputIds.forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener("input", updatePrinterCalculatorUI);
    el?.addEventListener("change", updatePrinterCalculatorUI);
  });

  // Copy buttons for generated fields
  document.getElementById("smb-btn-copy-server")?.addEventListener("click", (e) => {
    const text = document.getElementById("smb-printer-out-server")?.textContent || "";
    copyToClipboard(text, e.currentTarget as HTMLElement);
  });
  document.getElementById("smb-btn-copy-port")?.addEventListener("click", (e) => {
    const text = document.getElementById("smb-printer-out-port")?.textContent || "";
    copyToClipboard(text, e.currentTarget as HTMLElement);
  });
  document.getElementById("smb-btn-copy-path")?.addEventListener("click", (e) => {
    const text = document.getElementById("smb-printer-out-path")?.textContent || "";
    copyToClipboard(text, e.currentTarget as HTMLElement);
  });
  document.getElementById("smb-btn-copy-user")?.addEventListener("click", (e) => {
    const text = document.getElementById("smb-printer-out-user")?.textContent || "";
    copyToClipboard(text, e.currentTarget as HTMLElement);
  });
  document.getElementById("smb-btn-copy-pass")?.addEventListener("click", (e) => {
    const passInput = document.getElementById("smb-printer-calc-pass") as HTMLInputElement | null;
    const text = passInput?.value || "";
    copyToClipboard(text, e.currentTarget as HTMLElement);
  });

  // Transfer from SMB Test button
  document.getElementById("smb-btn-sync-from-test")?.addEventListener("click", () => {
    const uncInput = document.getElementById("smb-input-unc") as HTMLInputElement | null;
    const unc = uncInput?.value || "";
    const parsed = parseUncForPrinter(unc);

    const srvInput = document.getElementById("smb-printer-calc-server") as HTMLInputElement | null;
    const shareInput = document.getElementById("smb-printer-calc-share") as HTMLInputElement | null;
    const subInput = document.getElementById(
      "smb-printer-calc-subfolder"
    ) as HTMLInputElement | null;
    const domInput = document.getElementById("smb-printer-calc-domain") as HTMLInputElement | null;
    const userInput = document.getElementById("smb-printer-calc-user") as HTMLInputElement | null;
    const passInput = document.getElementById("smb-printer-calc-pass") as HTMLInputElement | null;

    if (srvInput) srvInput.value = parsed.server;
    if (shareInput) shareInput.value = parsed.share;
    if (subInput) subInput.value = parsed.subfolder;

    const smbUser =
      (document.getElementById("smb-input-user") as HTMLInputElement | null)?.value || "";
    const smbDom =
      (document.getElementById("smb-input-domain") as HTMLInputElement | null)?.value || "";
    const smbPass =
      (document.getElementById("smb-input-pass") as HTMLInputElement | null)?.value || "";

    if (userInput) userInput.value = smbUser;
    if (domInput) domInput.value = smbDom;
    if (passInput) passInput.value = smbPass;

    updatePrinterCalculatorUI();
  });

  // Initial calculation
  updatePrinterCalculatorUI();
}
