import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseManagedPolicy } from "../../../desktop/src/lib/managedPolicy";

const dir = mkdtempSync(join(tmpdir(), "v19-policy-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const parse = (file: string) => parseManagedPolicy({ status: "found", path: file, contents: readFileSync(file, "utf8") });
const hasPwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"]).status === 0;

describe.each(["macos", "linux"])("v19-policy-%s.sh", (os) => {
  const script = `public/enterprise/v19-policy-${os}.sh`;
  const run = (name: string, args: string[]) => {
    const file = join(dir, `${os}-${name}.json`);
    const r = spawnSync("bash", [script, ...args], { env: { ...process.env, V19_POLICY_FILE: file }, encoding: "utf8" });
    return { file, status: r.status, stderr: r.stderr };
  };
  it("writes a file the app accepts", () => {
    const r = run("full", ["Example Health IT", "org_abc, org-2", "false"]);
    expect(r.status).toBe(0);
    expect(parse(r.file)).toEqual({ kind: "ok", path: r.file, policy: { managedBy: "Example Health IT", allowedWorkspaceIds: ["org_abc", "org-2"], updateNotices: false, serverUrl: null, companySignIn: false } });
    const empty = run("empty", ["", "", ""]);
    expect(parse(empty.file)).toMatchObject({ kind: "ok", policy: { managedBy: null, allowedWorkspaceIds: null, updateNotices: true } });
  });
  it("sets the company's own V19 server and refuses a non-HTTPS one", () => {
    const r = run("server", ["", "", "", "https://v19.corp.example:8443/"]);
    expect(parse(r.file)).toMatchObject({ kind: "ok", policy: { serverUrl: "https://v19.corp.example:8443" } });
    expect(run("server-bad", ["", "", "", "http://v19.corp.example"]).status).not.toBe(0);
  });
  it("accepts Jamf-style parameters 4 to 6", () => {
    const r = run("jamf", ["/", "host", "user", "Acme", "org_x", "true"]);
    expect(parse(r.file)).toMatchObject({ kind: "ok", policy: { managedBy: "Acme", allowedWorkspaceIds: ["org_x"], updateNotices: true } });
  });
  it("turns on company sign-in, including as Jamf parameter 8", () => {
    expect(parse(run("sso", ["", "", "", "", "true"]).file)).toMatchObject({ kind: "ok", policy: { companySignIn: true } });
    expect(parse(run("sso-jamf", ["/", "host", "user", "Acme", "", "", "", "true"]).file)).toMatchObject({ kind: "ok", policy: { managedBy: "Acme", companySignIn: true } });
    expect(run("sso-bad", ["", "", "", "", "yes"]).status).not.toBe(0);
  });
  it("refuses values that would make an invalid or misleading file", () => {
    for (const args of [['Bad "name"', "", ""], ["ok", "org one", ""], ["ok", "", "maybe"], ["x".repeat(81), "", ""]]) {
      expect(run("bad", args).status).not.toBe(0);
    }
  });
});

describe.skipIf(!hasPwsh)("v19-policy-windows.ps1", () => {
  it("writes a UTF-8 file without a byte-order mark that the app accepts, keeping one ID as a list", () => {
    const file = join(dir, "win.json");
    execFileSync("pwsh", ["-NoProfile", "-File", "public/enterprise/v19-policy-windows.ps1", "-ManagedBy", "Example Health IT", "-AllowedWorkspaceIds", "org_abc", "-UpdateNotices:$false", "-Path", file]);
    expect(readFileSync(file)[0]).toBe(0x7b);
    expect(parse(file)).toMatchObject({ kind: "ok", policy: { managedBy: "Example Health IT", allowedWorkspaceIds: ["org_abc"], updateNotices: false } });
    // A cold PowerShell start alone can take several seconds on a busy CI runner, past the 5s default.
  }, 30_000);
});

describe("MDM templates match what the app accepts", () => {
  const app = ["managedBy", "allowedWorkspaceIds", "updateNotices", "serverUrl", "companySignIn"];
  it("the ADMX template writes exactly the value names the app reads, under the policies key", () => {
    const admx = readFileSync("public/enterprise/admx/V19.admx", "utf8");
    const names = [...admx.matchAll(/valueName="([^"]+)"/g)].map((m) => m[1].toLowerCase());
    expect(new Set(names)).toEqual(new Set(app.map((k) => k.toLowerCase())));
    expect([...admx.matchAll(/key="([^"]+)"/g)].every((m) => m[1] === "Software\\Policies\\VisionXIXLabs\\V19")).toBe(true);
    const adml = readFileSync("public/enterprise/admx/en-US/V19.adml", "utf8");
    for (const ref of admx.matchAll(/\$\((string|presentation)\.([A-Za-z0-9_]+)\)/g)) expect(adml).toContain(`id="${ref[2]}"`);
  });
  it("the sample configuration profile uses the app's preference domain and only known settings", () => {
    const profile = readFileSync("public/enterprise/v19-settings.mobileconfig", "utf8");
    const inner = profile.slice(profile.indexOf("<array>"), profile.indexOf("</array>\n  <key>PayloadDisplayName"));
    expect(inner).toContain("<string>com.visionxixlabs.axiom</string>");
    const keys = [...inner.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]).filter((k) => !k.startsWith("Payload"));
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(app).toContain(k);
    const identifier = JSON.parse(readFileSync("desktop/src-tauri/tauri.conf.json", "utf8")).identifier;
    expect(identifier).toBe("com.visionxixlabs.axiom");
  });
});
