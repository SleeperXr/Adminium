#!/usr/bin/env node
/**
 * Builds src-tauri/src/network/oui_table.tsv from the IEEE registries.
 *
 * The table is compiled into the EXE (include_str!) so the subnet scanner names
 * hardware vendors offline, the way Advanced IP Scanner does, instead of only
 * knowing ~50 hard-coded OUIs or asking macvendors.com.
 *
 * Usage: node scripts/build-oui-table.cjs <oui.csv> [mam.csv] [oui36.csv]
 * Sources (public): https://standards-oui.ieee.org/oui/oui.csv,
 *   .../oui28/mam.csv, .../oui36/oui36.csv
 *   (the IEEE site rejects curl's default client; a browser user agent works)
 *
 * Output: one "PREFIX<TAB>Organization" line per assignment, sorted. PREFIX is
 * 6 hex digits for MA-L, 7 for MA-M and 9 for MA-S; the lookup tries the
 * longest prefix first because MA-M/MA-S blocks sit inside an MA-L owned by
 * the IEEE itself.
 */
const fs = require("fs");
const path = require("path");

function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
  console.error("Usage: node scripts/build-oui-table.cjs <oui.csv> [mam.csv] [oui36.csv]");
  process.exit(1);
}

const entries = new Map();
for (const file of inputs) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const [registry, assignment, organization] = parseCsvLine(line);
    const prefix = (assignment || "").trim().toUpperCase();
    const name = (organization || "").replace(/\s+/g, " ").trim();
    if (!/^[0-9A-F]{6,9}$/.test(prefix) || !name || !registry) continue;
    entries.set(prefix, name);
  }
}

const out = Array.from(entries.entries())
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([prefix, name]) => `${prefix}\t${name}`)
  .join("\n");

const target = path.join(__dirname, "..", "src-tauri", "src", "network", "oui_table.tsv");
fs.writeFileSync(target, `${out}\n`);
console.log(`${entries.size} assignments -> ${path.relative(process.cwd(), target)}`);
