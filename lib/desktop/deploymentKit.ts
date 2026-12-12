/**
 * Deployment kit builder kernel (pure, no I/O).
 *
 * Turns "which tool do you deploy with" + "which organization settings do you
 * want" + the latest published release into the exact commands and files an IT
 * admin pastes into Intune, Configuration Manager, Jamf, Kandji or Linux
 * tooling. Used by /docs/enterprise-deployment (components/docs/DeploymentKitBuilder.tsx).
 *
 * Rules kept here so the page never drifts from the app:
 *  - Settings are validated with the same limits as the shipped policy scripts
 *    (public/enterprise/v19-policy-*.sh|ps1) and V19.admx.
 *  - Windows settings are written as the same registry policy values the ADMX
 *    writes, and values the admin did not choose are removed, so an older value
 *    can never linger.
 *  - Without a known release the commands keep a literal `<version>` and say so;
 *    nothing guesses a version.
 */

export type KitTool = "intune-windows" | "configmgr" | "jamf" | "kandji" | "intune-macos" | "linux";
export type KitChip = "apple-silicon" | "intel";
export type KitToggle = "unset" | "on" | "off";

export interface KitSettings {
  managedBy: string;
  /** Comma, space or newline separated. */
  workspaceIds: string;
  updateNotices: KitToggle;
  companySignIn: KitToggle;
  serverUrl: string;
}

/** The subset of the public release manifest the kit needs. */
export interface KitRelease {
  tag?: string;
  publishedAt?: string;
  htmlUrl?: string;
  assets?: Partial<Record<"macos-arm" | "macos-intel" | "windows-x64" | "linux-x64", { fileName: string; digest: string | null } | null>>;
}

export interface KitFile { name: string; mime: string; content: string }

export interface KitStep {
  id: "install" | "settings" | "detect" | "verify";
  title: string;
  /** One plain sentence on where this goes. */
  where: string;
  language: string;
  code: string;
  /** Present when the step's output is a file the admin uploads. */
  file?: KitFile;
}

export interface KitResult {
  /** "0.1.40", or "<version>" when no release is known. */
  version: string;
  versionKnown: boolean;
  /** Field → plain-language problem. Empty when every value is usable. */
  errors: Partial<Record<keyof KitSettings, string>>;
  /** Number of settings that will be pushed. */
  settingCount: number;
  steps: KitStep[];
}

export const KIT_TOOLS: ReadonlyArray<{ id: KitTool; label: string; platform: "Windows" | "macOS" | "Linux" }> = [
  { id: "intune-windows", label: "Intune", platform: "Windows" },
  { id: "configmgr", label: "Configuration Manager", platform: "Windows" },
  { id: "jamf", label: "Jamf Pro", platform: "macOS" },
  { id: "kandji", label: "Kandji", platform: "macOS" },
  { id: "intune-macos", label: "Intune", platform: "macOS" },
  { id: "linux", label: "Ansible, apt or dnf", platform: "Linux" },
];

export const EMPTY_KIT_SETTINGS: KitSettings = { managedBy: "", workspaceIds: "", updateNotices: "unset", companySignIn: "unset", serverUrl: "" };

const PLACEHOLDER = "<version>";
const RELEASE_KEY_FINGERPRINT = "857B 2A06 984C D231 559F 4BB4 7A96 19F5 9D35 D120";
const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SERVER_URL = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?\/?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** "desktop-v0.1.40" → "0.1.40"; anything that isn't a plain version → null. */
export function versionFromTag(tag: string | undefined): string | null {
  const m = /^desktop-v(\d+\.\d+\.\d+)$/.exec(tag ?? "");
  return m ? m[1] : null;
}

export function parseWorkspaceIds(raw: string): string[] {
  return Array.from(new Set(raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)));
}

interface CleanSettings {
  managedBy?: string;
  workspaceIds?: string[];
  updateNotices?: boolean;
  companySignIn?: boolean;
  serverUrl?: string;
}

export function validateKitSettings(s: KitSettings): { clean: CleanSettings; errors: KitResult["errors"] } {
  const errors: KitResult["errors"] = {};
  const clean: CleanSettings = {};
  const managedBy = s.managedBy.trim();
  if (managedBy) {
    if (managedBy.length > 80) errors.managedBy = "Keep the organization name to 80 characters or fewer.";
    else if (CONTROL.test(managedBy)) errors.managedBy = "Keep the organization name on one line.";
    else if (/["\\]/.test(managedBy)) errors.managedBy = "Leave out quotes and backslashes; the macOS script refuses them.";
    else clean.managedBy = managedBy;
  }
  const ids = parseWorkspaceIds(s.workspaceIds);
  if (ids.length > 0) {
    const bad = ids.find((id) => !WORKSPACE_ID.test(id));
    if (bad) errors.workspaceIds = `“${bad.slice(0, 70)}” is not a workspace ID. IDs use letters, numbers, - and _ (find yours in the cockpit under Settings → Security).`;
    else if (ids.length > 50) errors.workspaceIds = "Give at most 50 workspace IDs.";
    else clean.workspaceIds = ids;
  }
  if (s.updateNotices !== "unset") clean.updateNotices = s.updateNotices === "on";
  if (s.companySignIn !== "unset") clean.companySignIn = s.companySignIn === "on";
  const serverUrl = s.serverUrl.trim();
  if (serverUrl) {
    if (!SERVER_URL.test(serverUrl) || serverUrl.length > 255) errors.serverUrl = "Use https://host or https://host:port, with nothing after it.";
    else clean.serverUrl = serverUrl.replace(/\/$/, "");
  }
  return { clean, errors };
}

function countSettings(c: CleanSettings): number {
  return Object.values(c).filter((v) => v !== undefined).length;
}

// ---------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------

interface Names { msi: string; dmg: string; pkg: string; deb: string; rpm: string }

function fileNames(v: string, chip: KitChip, release: KitRelease | null): Names {
  const known = (platform: keyof NonNullable<KitRelease["assets"]>, suffix: string) => {
    const asset = release?.assets?.[platform];
    return asset && asset.fileName.toLowerCase().endsWith(suffix) ? asset.fileName : null;
  };
  return {
    msi: known("windows-x64", ".msi") ?? `V19_${v}_x64_en-US.msi`,
    dmg: chip === "intel" ? known("macos-intel", ".dmg") ?? `V19_${v}_x64.dmg` : known("macos-arm", ".dmg") ?? `V19_${v}_aarch64.dmg`,
    pkg: `V19-${v}.pkg`,
    deb: known("linux-x64", ".deb") ?? `V19_${v}_amd64.deb`,
    rpm: known("linux-x64", ".rpm") ?? `V19-${v}-1.x86_64.rpm`,
  };
}

function sha256For(fileName: string, release: KitRelease | null): string | null {
  for (const asset of Object.values(release?.assets ?? {})) {
    if (asset && asset.fileName === fileName && asset.digest && /^sha256:[0-9a-f]{64}$/i.test(asset.digest)) return asset.digest.slice(7).toLowerCase();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Settings payloads
// ---------------------------------------------------------------------------

const ps = (s: string) => `'${s.replace(/'/g, "''")}'`;
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function windowsRegistryScript(c: CleanSettings): string {
  const key = "HKLM:\\SOFTWARE\\Policies\\VisionXIXLabs\\V19";
  const lines = [
    "# V19 organization settings: the same registry policy values V19.admx writes.",
    "# Run as SYSTEM or an administrator. Values you did not choose are removed so an old one never lingers.",
    "# Use this OR the policy.json file on a computer, never both (V19 locks when it finds two).",
    "$ErrorActionPreference = 'Stop'",
    `$key = '${key}'`,
    "New-Item -Path $key -Force | Out-Null",
  ];
  const set = (name: string, type: string, value: string) => lines.push(`New-ItemProperty -Path $key -Name ${name} -PropertyType ${type} -Value ${value} -Force | Out-Null`);
  const remove = (name: string) => lines.push(`Remove-ItemProperty -Path $key -Name ${name} -ErrorAction SilentlyContinue`);
  if (c.managedBy !== undefined) set("ManagedBy", "String", ps(c.managedBy)); else remove("ManagedBy");
  if (c.workspaceIds !== undefined) set("AllowedWorkspaceIds", "MultiString", `@(${c.workspaceIds.map(ps).join(", ")})`); else remove("AllowedWorkspaceIds");
  if (c.updateNotices !== undefined) set("UpdateNotices", "DWord", c.updateNotices ? "1" : "0"); else remove("UpdateNotices");
  if (c.companySignIn !== undefined) set("CompanySignIn", "DWord", c.companySignIn ? "1" : "0"); else remove("CompanySignIn");
  if (c.serverUrl !== undefined) set("ServerUrl", "String", ps(c.serverUrl)); else remove("ServerUrl");
  lines.push("Write-Output 'V19 settings applied'");
  return lines.join("\n") + "\n";
}

export function macosProfile(c: CleanSettings, uuids: { profile: string; payload: string }): string {
  const inner: string[] = [];
  const org = c.managedBy ?? "Your organization";
  if (c.managedBy !== undefined) inner.push("      <key>managedBy</key>", `      <string>${xml(c.managedBy)}</string>`);
  if (c.workspaceIds !== undefined) inner.push("      <key>allowedWorkspaceIds</key>", "      <array>", ...c.workspaceIds.map((id) => `        <string>${id}</string>`), "      </array>");
  if (c.updateNotices !== undefined) inner.push("      <key>updateNotices</key>", `      <${c.updateNotices}/>`);
  if (c.companySignIn !== undefined) inner.push("      <key>companySignIn</key>", `      <${c.companySignIn}/>`);
  if (c.serverUrl !== undefined) inner.push("      <key>serverUrl</key>", `      <string>${xml(c.serverUrl)}</string>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>PayloadContent</key>",
    "  <array>",
    "    <dict>",
    "      <key>PayloadType</key>",
    "      <string>com.visionxixlabs.axiom</string>",
    "      <key>PayloadIdentifier</key>",
    "      <string>com.visionxixlabs.axiom.settings</string>",
    "      <key>PayloadUUID</key>",
    `      <string>${uuids.payload}</string>`,
    "      <key>PayloadVersion</key>",
    "      <integer>1</integer>",
    "      <key>PayloadDisplayName</key>",
    "      <string>V19 settings</string>",
    ...inner,
    "    </dict>",
    "  </array>",
    "  <key>PayloadDisplayName</key>",
    "  <string>V19 organization settings</string>",
    "  <key>PayloadDescription</key>",
    "  <string>Settings for the V19 desktop app by Vision XIX Labs.</string>",
    "  <key>PayloadIdentifier</key>",
    "  <string>com.visionxixlabs.axiom.profile</string>",
    "  <key>PayloadOrganization</key>",
    `  <string>${xml(org)}</string>`,
    "  <key>PayloadScope</key>",
    "  <string>System</string>",
    "  <key>PayloadType</key>",
    "  <string>Configuration</string>",
    "  <key>PayloadUUID</key>",
    `  <string>${uuids.profile}</string>`,
    "  <key>PayloadVersion</key>",
    "  <integer>1</integer>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

export function policyJson(c: CleanSettings): string {
  const out: Record<string, unknown> = {};
  if (c.managedBy !== undefined) out.managedBy = c.managedBy;
  if (c.workspaceIds !== undefined) out.allowedWorkspaceIds = c.workspaceIds;
  if (c.updateNotices !== undefined) out.updateNotices = c.updateNotices;
  if (c.companySignIn !== undefined) out.companySignIn = c.companySignIn;
  if (c.serverUrl !== undefined) out.serverUrl = c.serverUrl;
  return JSON.stringify(out, null, 2) + "\n";
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

const WINDOWS_DETECT = `$keys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
        'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$app = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'V19' | Select-Object -First 1
if ($app) { Write-Output $app.DisplayVersion; exit 0 } else { exit 1 }`;

function verifyStep(file: string, release: KitRelease | null, mac: boolean): KitStep {
  const digest = sha256For(file, release);
  const lines = [
    `# Once: import the release key and confirm the fingerprint is ${RELEASE_KEY_FINGERPRINT}`,
    "gpg --import axiom-public-key.asc",
    `gpg --verify ${file}.asc ${file}`,
  ];
  if (digest) lines.push("", "# The checksum this release published for this file", `echo "${digest}  ${file}" | shasum -a 256 -c`);
  else lines.push("", "# Checksums for every file in the release", "gpg --verify SHA256SUMS.asc SHA256SUMS && sha256sum -c SHA256SUMS --ignore-missing");
  lines.push("", "# Built by the V19 release workflow (build provenance)", `gh attestation verify ${file} --repo sahme209/visionxixlabs`);
  if (mac) lines.push("", "# Developer ID signature and stapled notarization", `codesign --verify --verbose=2 ${file}`, `xcrun stapler validate ${file}`);
  return {
    id: "verify",
    title: "Check the file before it enters your catalog",
    where: digest ? "Run where you downloaded it. The checksum below is the one published with this release." : "Run where you downloaded it, next to the release's .asc signature and SHA256SUMS files.",
    language: "bash",
    code: lines.join("\n"),
  };
}

export function buildDeploymentKit(input: {
  tool: KitTool;
  chip: KitChip;
  settings: KitSettings;
  release: KitRelease | null;
  /** Two UUIDs for the macOS profile, generated by the caller (crypto.randomUUID). */
  uuids: { profile: string; payload: string };
}): KitResult {
  const known = versionFromTag(input.release?.tag);
  const v = known ?? PLACEHOLDER;
  const n = fileNames(v, input.chip, known ? input.release : null);
  const { clean, errors } = validateKitSettings(input.settings);
  const steps: KitStep[] = [];
  const winSettings: KitStep = {
    id: "settings",
    title: "Push your settings",
    where: input.tool === "intune-windows"
      ? "Devices → Scripts and remediations → Platform scripts → Add (Windows 10 and later), run as system, 64-bit PowerShell. Or import V19.admx and set the same values in a Templates profile."
      : "Software Library → Scripts → Create Script, then run it on your collection. Or deploy V19.admx with Group Policy and set the same values.",
    language: "powershell",
    code: windowsRegistryScript(clean),
    file: { name: "v19-settings.ps1", mime: "text/plain", content: windowsRegistryScript(clean) },
  };
  const profile = macosProfile(clean, input.uuids);
  const macSettings = (where: string): KitStep => ({ id: "settings", title: "Push your settings", where, language: "xml", code: profile, file: { name: "v19-settings.mobileconfig", mime: "application/x-apple-aspen-config", content: profile } });
  const macDetect = (where: string): KitStep => ({
    id: "detect",
    title: "Report the installed version",
    where,
    language: "bash",
    code: `#!/bin/sh\nv=$(defaults read /Applications/V19.app/Contents/Info.plist CFBundleShortVersionString 2>/dev/null)\necho "<result>\${v:-Not installed}</result>"`,
  });
  const pkgWrap = `hdiutil attach ${n.dmg} -nobrowse -mountpoint /tmp/v19\npkgbuild --component /tmp/v19/V19.app --install-location /Applications ${n.pkg}\nhdiutil detach /tmp/v19`;

  switch (input.tool) {
    case "intune-windows":
      steps.push({
        id: "install",
        title: "Install V19",
        where: "Apps → Windows → Add → Microsoft Store app (new), search “V19 Studio”, assign as required. Microsoft signs it and keeps it current. For the MSI instead, add a line-of-business app with this file.",
        language: "powershell",
        code: `# Microsoft Store edition (recommended), also usable from any script\nwinget install --id 9NT5CQGD24GL --source msstore --accept-package-agreements --accept-source-agreements --silent\n\n# MSI edition (line-of-business app)\nmsiexec /i ${n.msi} /qn /norestart`,
      }, winSettings, {
        id: "detect",
        title: "Detect and report the version (MSI edition)",
        where: "Use as the custom detection rule. It prints the version and exits 0 when V19 is installed. The Store edition is tracked by Intune itself.",
        language: "powershell",
        code: WINDOWS_DETECT,
      }, verifyStep(n.msi, known ? input.release : null, false));
      break;
    case "configmgr":
      steps.push({
        id: "install",
        title: "Install V19",
        where: "Create an application with a Windows Installer deployment type. The upgrade code stays the same in every release, so a newer MSI replaces the older one.",
        language: "cmd",
        code: `msiexec /i ${n.msi} /qn /norestart /l*v %TEMP%\\v19-install.log\nmsiexec /x ${n.msi} /qn /norestart`,
      }, winSettings, {
        id: "detect",
        title: "Detect and report the version",
        where: "Use the MSI product code, the upgrade code {A3C7DA37-1792-51F2-8B3A-8848B1B33F88}, or this script as the detection method.",
        language: "powershell",
        code: WINDOWS_DETECT,
      }, verifyStep(n.msi, known ? input.release : null, false));
      break;
    case "jamf":
      steps.push({
        id: "install",
        title: "Install V19",
        where: "Upload the disk image to Jamf Pro as a package, or wrap the app in a .pkg first. The app inside stays signed and notarized.",
        language: "bash",
        code: pkgWrap,
      }, macSettings("Computers → Configuration Profiles → Upload, then scope it. Or use Application & Custom Settings with the preference domain com.visionxixlabs.axiom."), macDetect("Settings → Computer management → Extension attributes → New, input type Script."), verifyStep(n.dmg, known ? input.release : null, true));
      break;
    case "kandji":
      steps.push({
        id: "install",
        title: "Install V19",
        where: "Library → Add new → Custom App, upload the disk image (or the wrapped .pkg) and set install to Audit and enforce.",
        language: "bash",
        code: pkgWrap,
      }, macSettings("Library → Add new → Custom Profile, upload this file and assign it to your Blueprint."), macDetect("Use as the Custom App audit script, or in a Custom Script library item to report the version."), verifyStep(n.dmg, known ? input.release : null, true));
      break;
    case "intune-macos":
      steps.push({
        id: "install",
        title: "Install V19",
        where: `Apps → macOS → Add → macOS app (DMG), upload ${n.dmg}. Detection: bundle ID com.visionxixlabs.axiom with the version ${known ?? "of this release"}.`,
        language: "bash",
        code: `# Bundle ID for the detection rule\ncom.visionxixlabs.axiom\n\n# Need a .pkg instead (macOS LOB app)? Wrap it, then sign the wrapper with your installer certificate\n${pkgWrap}`,
      }, macSettings("Devices → Configuration → Create → macOS → Templates → Custom, upload this file."), macDetect("Devices → Scripts → Add (macOS) to log the installed version."), verifyStep(n.dmg, known ? input.release : null, true));
      break;
    case "linux": {
      const json = policyJson(clean);
      steps.push({
        id: "install",
        title: "Install V19",
        where: "Add the package to your internal repository, or install it directly with your configuration tooling.",
        language: "bash",
        code: `sudo apt install ./${n.deb}\n# or\nsudo dnf install ./${n.rpm}`,
      }, {
        id: "settings",
        title: "Push your settings",
        where: "Ship this file as /etc/v19/policy.json, owned by root and readable by everyone (for example an Ansible copy task with mode 0644).",
        language: "json",
        code: `${json}\n# then\nsudo install -d -m 755 /etc/v19 && sudo install -m 644 policy.json /etc/v19/policy.json`,
        file: { name: "policy.json", mime: "application/json", content: json },
      }, {
        id: "detect",
        title: "Report the installed version",
        where: "Run on the computer, or from your inventory tooling.",
        language: "bash",
        code: `dpkg-query -W -f='\${Version}\\n' v19 2>/dev/null || rpm -qa --qf '%{NAME} %{VERSION}\\n' 2>/dev/null | awk 'tolower($1)=="v19"{print $2}'`,
      }, verifyStep(n.deb, known ? input.release : null, false));
      break;
    }
  }
  return { version: v, versionKnown: Boolean(known), errors, settingCount: countSettings(clean), steps };
}
