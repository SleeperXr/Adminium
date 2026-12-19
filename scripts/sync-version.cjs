/**
 * @file sync-version.cjs - Release Version Synchronization Script
 *
 * Synchronizes the canonical version defined in `src-tauri/Cargo.toml` into `package.json`.
 * Used during automated CI/CD release builds to maintain single-source-of-truth versioning.
 *
 * @usage `node scripts/sync-version.cjs`
 */

const fs = require("fs");
const path = require("path");

const cargoTomlPath = path.join(__dirname, "..", "src-tauri", "Cargo.toml");
const cargoToml = fs.readFileSync(cargoTomlPath, "utf8");

const versionMatch = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
if (!versionMatch) {
  throw new Error("Version string not found in Cargo.toml");
}

const version = versionMatch[1];

// Validate semantic versioning format (e.g., 0.5.1 or 1.0.0-beta.1)
const semverRegex = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
if (!semverRegex.test(version)) {
  throw new Error(`Invalid semver format extracted from Cargo.toml: "${version}"`);
}

const pkgPath = path.join(__dirname, "..", "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.version = version;

fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
console.log(`✓ package.json version successfully synced to ${version}`);
