import { describe, expect, it } from "vitest";
import {
  buildDeploymentKit,
  EMPTY_KIT_SETTINGS,
  KIT_TOOLS,
  macosProfile,
  policyJson,
  validateKitSettings,
  versionFromTag,
  windowsRegistryScript,
  type KitRelease,
} from "../deploymentKit";

const uuids = { profile: "11111111-1111-4111-8111-111111111111", payload: "22222222-2222-4222-8222-222222222222" };
const digest = "a".repeat(64);
const release: KitRelease = {
  tag: "desktop-v0.1.40",
  assets: {
    "windows-x64": { fileName: "V19_0.1.40_x64_en-US.msi", digest: `sha256:${digest}` },
    "macos-arm": { fileName: "V19_0.1.40_aarch64.dmg", digest: null },
    "macos-intel": { fileName: "V19_0.1.40_x64.dmg", digest: null },
    "linux-x64": { fileName: "V19_0.1.40_amd64.deb", digest: null },
  },
};

describe("versionFromTag", () => {
  it("reads plain desktop tags only", () => {
    expect(versionFromTag("desktop-v0.1.40")).toBe("0.1.40");
    expect(versionFromTag("v0.1.40")).toBeNull();
    expect(versionFromTag("desktop-v0.1.40-rc1")).toBeNull();
    expect(versionFromTag(undefined)).toBeNull();
  });
});

describe("validateKitSettings", () => {
  it("accepts an empty form as zero settings", () => {
    expect(validateKitSettings(EMPTY_KIT_SETTINGS)).toEqual({ clean: {}, errors: {} });
  });
  it("applies the shipped script limits", () => {
    const { errors } = validateKitSettings({ ...EMPTY_KIT_SETTINGS, managedBy: "x".repeat(81), workspaceIds: "org_ok, bad id!", serverUrl: "http://plain" });
    expect(errors.managedBy).toMatch(/80/);
    expect(errors.workspaceIds).toMatch(/not a workspace ID/);
    expect(errors.serverUrl).toMatch(/https/);
    expect(validateKitSettings({ ...EMPTY_KIT_SETTINGS, managedBy: 'Acme "IT"' }).errors.managedBy).toMatch(/quotes/);
    const many = Array.from({ length: 51 }, (_, i) => `org_${i}`).join(",");
    expect(validateKitSettings({ ...EMPTY_KIT_SETTINGS, workspaceIds: many }).errors.workspaceIds).toMatch(/50/);
  });
  it("deduplicates IDs and trims the server address", () => {
    const { clean } = validateKitSettings({ ...EMPTY_KIT_SETTINGS, workspaceIds: "org_a org_b\norg_a", serverUrl: "https://v19.example.com:8443/", updateNotices: "off", companySignIn: "on" });
    expect(clean).toEqual({ workspaceIds: ["org_a", "org_b"], serverUrl: "https://v19.example.com:8443", updateNotices: false, companySignIn: true });
  });
});

describe("settings payloads", () => {
  const clean = { managedBy: "O'Neil & Co <IT>", workspaceIds: ["org_a", "org_b"], updateNotices: false, companySignIn: true };
  it("writes the ADMX registry values and removes unchosen ones", () => {
    const script = windowsRegistryScript(clean);
    expect(script).toContain("HKLM:\\SOFTWARE\\Policies\\VisionXIXLabs\\V19");
    expect(script).toContain("-Name ManagedBy -PropertyType String -Value 'O''Neil & Co <IT>'");
    expect(script).toContain("-Name AllowedWorkspaceIds -PropertyType MultiString -Value @('org_a', 'org_b')");
    expect(script).toContain("-Name UpdateNotices -PropertyType DWord -Value 0");
    expect(script).toContain("-Name CompanySignIn -PropertyType DWord -Value 1");
    expect(script).toContain("Remove-ItemProperty -Path $key -Name ServerUrl");
  });
  it("builds a well-formed profile with escaped text and the given UUIDs", () => {
    const xml = macosProfile(clean, uuids);
    expect(xml).toContain("<string>O'Neil &amp; Co &lt;IT&gt;</string>");
    expect(xml).toContain(uuids.profile);
    expect(xml).toContain(uuids.payload);
    expect(xml).toContain("<key>updateNotices</key>\n      <false/>");
    expect(xml).not.toContain("serverUrl");
    expect(xml.match(/<dict>/g)?.length).toBe(xml.match(/<\/dict>/g)?.length);
  });
  it("writes only chosen keys to policy.json", () => {
    expect(JSON.parse(policyJson(clean))).toEqual({ managedBy: clean.managedBy, allowedWorkspaceIds: ["org_a", "org_b"], updateNotices: false, companySignIn: true });
    expect(policyJson({})).toBe("{}\n");
  });
});

describe("buildDeploymentKit", () => {
  it("uses the live release file names and its published checksum", () => {
    const kit = buildDeploymentKit({ tool: "configmgr", chip: "apple-silicon", settings: EMPTY_KIT_SETTINGS, release, uuids });
    expect(kit.versionKnown).toBe(true);
    expect(kit.version).toBe("0.1.40");
    const install = kit.steps.find((s) => s.id === "install")!;
    expect(install.code).toContain("msiexec /i V19_0.1.40_x64_en-US.msi");
    const verify = kit.steps.find((s) => s.id === "verify")!;
    expect(verify.code).toContain(`echo "${digest}  V19_0.1.40_x64_en-US.msi"`);
  });
  it("keeps a <version> placeholder and never guesses without a release", () => {
    const kit = buildDeploymentKit({ tool: "linux", chip: "apple-silicon", settings: EMPTY_KIT_SETTINGS, release: null, uuids });
    expect(kit.versionKnown).toBe(false);
    expect(kit.steps[0].code).toContain("V19_<version>_amd64.deb");
    expect(kit.steps.find((s) => s.id === "verify")!.code).toContain("SHA256SUMS");
  });
  it("picks the disk image for the chosen chip and adds macOS signature checks", () => {
    const intel = buildDeploymentKit({ tool: "jamf", chip: "intel", settings: EMPTY_KIT_SETTINGS, release, uuids });
    expect(intel.steps[0].code).toContain("V19_0.1.40_x64.dmg");
    const verify = intel.steps.find((s) => s.id === "verify")!.code;
    expect(verify).toContain("xcrun stapler validate V19_0.1.40_x64.dmg");
    expect(intel.steps.find((s) => s.id === "settings")!.file?.name).toBe("v19-settings.mobileconfig");
  });
  it("gives every tool the same four steps in order", () => {
    for (const { id } of KIT_TOOLS) {
      const kit = buildDeploymentKit({ tool: id, chip: "apple-silicon", settings: { ...EMPTY_KIT_SETTINGS, managedBy: "Acme" }, release, uuids });
      expect(kit.steps.map((s) => s.id)).toEqual(["install", "settings", "detect", "verify"]);
      expect(kit.settingCount).toBe(1);
      expect(kit.steps.every((s) => s.code.length > 0 && s.where.length > 0)).toBe(true);
    }
  });
});
