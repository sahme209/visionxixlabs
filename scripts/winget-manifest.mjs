#!/usr/bin/env node
// Writes the three winget manifests (version, installer, default locale) for the direct V19 MSI,
// ready for `winget validate` and a pull request to microsoft/winget-pkgs.
//
//   node scripts/winget-manifest.mjs <version> <msi-sha256> [output-dir]
//
// The Microsoft Store edition (9NT5CQGD24GL) is already installable with winget from the msstore
// source; this package covers organizations that deploy the MSI from the community repository.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_ID = "VisionXIXLabs.V19";
export const UPGRADE_CODE = "{A3C7DA37-1792-51F2-8B3A-8848B1B33F88}";
const MANIFEST_VERSION = "1.6.0";
const SCHEMA = (kind) => `https://aka.ms/winget-manifest.${kind}.${MANIFEST_VERSION}.schema.json`;

export function wingetManifests(version, sha256) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must look like 1.2.3, got "${version}"`);
  if (!/^[0-9a-fA-F]{64}$/.test(sha256)) throw new Error("sha256 must be 64 hex characters");
  const url = `https://github.com/sahme209/axiom-releases/releases/download/desktop-v${version}/V19_${version}_x64_en-US.msi`;
  const header = (kind) => `# yaml-language-server: $schema=${SCHEMA(kind)}\n`;
  const common = `PackageIdentifier: ${PACKAGE_ID}\nPackageVersion: ${version}\n`;
  return {
    [`${PACKAGE_ID}.yaml`]: `${header("version")}${common}DefaultLocale: en-US\nManifestType: version\nManifestVersion: ${MANIFEST_VERSION}\n`,
    [`${PACKAGE_ID}.installer.yaml`]:
      `${header("installer")}${common}` +
      `MinimumOSVersion: 10.0.17763.0\n` +
      `InstallerType: wix\nScope: machine\n` +
      `InstallModes:\n- interactive\n- silent\n- silentWithProgress\n` +
      `UpgradeBehavior: install\n` +
      `Protocols:\n- axiom-agent\n` +
      `AppsAndFeaturesEntries:\n- DisplayName: V19\n  Publisher: visionxixlabs\n  UpgradeCode: '${UPGRADE_CODE}'\n` +
      `Installers:\n- Architecture: x64\n  InstallerUrl: ${url}\n  InstallerSha256: ${sha256.toUpperCase()}\n` +
      `ManifestType: installer\nManifestVersion: ${MANIFEST_VERSION}\n`,
    [`${PACKAGE_ID}.locale.en-US.yaml`]:
      `${header("defaultLocale")}${common}PackageLocale: en-US\n` +
      `Publisher: Vision XIX Labs LLC\nPublisherUrl: https://visionxixlabs.com\nPublisherSupportUrl: https://visionxixlabs.com/support\n` +
      `PrivacyUrl: https://visionxixlabs.com/privacy\nAuthor: Vision XIX Labs LLC\n` +
      `PackageName: V19\nPackageUrl: https://visionxixlabs.com/download\nLicense: Proprietary\nLicenseUrl: https://visionxixlabs.com/terms\n` +
      `ShortDescription: Deployment governance desktop app for engineering and IT teams.\n` +
      `Description: V19 plans, reviews and records software deployments with approvals, policy checks and audit evidence.\n` +
      `Tags:\n- deployment\n- devops\n- governance\n- release-management\n` +
      `ReleaseNotesUrl: https://github.com/sahme209/axiom-releases/releases/tag/desktop-v${version}\n` +
      `ManifestType: defaultLocale\nManifestVersion: ${MANIFEST_VERSION}\n`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [version, sha256, out = `winget/manifests/v/VisionXIXLabs/V19/${process.argv[2]}`] = process.argv.slice(2);
  const files = wingetManifests(version ?? "", sha256 ?? "");
  mkdirSync(out, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(out, name), body);
  console.log(`winget manifests for ${PACKAGE_ID} ${version} written to ${out}`);
}
