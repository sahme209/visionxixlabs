import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { wingetManifests, PACKAGE_ID, UPGRADE_CODE } from "../../../scripts/winget-manifest.mjs";

const hash = "ab".repeat(32);

describe("winget manifests for the direct MSI", () => {
  it("describes the published MSI, its silent install and its upgrade code", () => {
    const files = wingetManifests("0.1.31", hash) as Record<string, string>;
    expect(Object.keys(files).sort()).toEqual([`${PACKAGE_ID}.installer.yaml`, `${PACKAGE_ID}.locale.en-US.yaml`, `${PACKAGE_ID}.yaml`]);
    const installer = files[`${PACKAGE_ID}.installer.yaml`];
    expect(installer).toContain("InstallerUrl: https://github.com/sahme209/axiom-releases/releases/download/desktop-v0.1.31/V19_0.1.31_x64_en-US.msi");
    expect(installer).toContain(`InstallerSha256: ${hash.toUpperCase()}`);
    expect(installer).toContain("InstallerType: wix");
    expect(installer).toContain("- silent");
    for (const body of Object.values(files)) expect(body).toContain("PackageVersion: 0.1.31");
  });

  it("uses the upgrade code and URL scheme the MSI actually ships", () => {
    const conf = JSON.parse(readFileSync("desktop/src-tauri/tauri.conf.json", "utf8"));
    expect(UPGRADE_CODE).toBe(`{${conf.bundle.windows.wix.upgradeCode.toUpperCase()}}`);
    const installer = (wingetManifests("0.1.31", hash) as Record<string, string>)[`${PACKAGE_ID}.installer.yaml`];
    for (const scheme of conf.plugins["deep-link"].desktop.schemes) expect(installer).toContain(`- ${scheme}`);
  });

  it("refuses a malformed version or checksum", () => {
    expect(() => wingetManifests("v0.1", hash)).toThrow(/version/);
    expect(() => wingetManifests("0.1.31", "abc")).toThrow(/sha256/);
  });
});
