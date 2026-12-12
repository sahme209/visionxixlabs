import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseManagedPolicy } from "../../../desktop/src/lib/managedPolicy";

const dir = mkdtempSync(join(tmpdir(), "v19-check-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = join(dir, "policy.json");
const check = (contents: string | null, args: string[] = [], version = "0.1.43") => {
  if (contents === null) rmSync(file, { force: true }); else writeFileSync(file, contents);
  const r = spawnSync("bash", ["public/enterprise/v19-check.sh", ...args], { env: { ...process.env, V19_POLICY_FILE: file, V19_MANAGED_PREFS: "", V19_CHECK_VERSION: version }, encoding: "utf8" });
  return { status: r.status, out: r.stdout };
};
const app = (contents: string) => parseManagedPolicy({ status: "found", path: file, contents }).kind;

describe("v19-check.sh", () => {
  it("reports a healthy computer with and without settings", () => {
    expect(check(null)).toMatchObject({ status: 0, out: expect.stringContaining("RESULT: OK: V19 0.1.43, no organization settings") });
    const good = '{\n  "managedBy": "Acme IT",\n  "allowedWorkspaceIds": ["org_a", "org-2"],\n  "updateNotices": false,\n  "companySignIn": true,\n  "serverUrl": "https://v19.example.com:8443"\n}\n';
    expect(app(good)).toBe("ok");
    expect(check(good)).toMatchObject({ status: 0, out: expect.stringContaining("organization settings look valid") });
  });
  it.each([
    ['{"autoUpdate": true}', "does not know the setting 'autoUpdate'"],
    ['{"updateNotices": "no"}', "updateNotices must be true or false"],
    ['{"companySignIn": 1}', "companySignIn must be true or false"],
    ['{"serverUrl": "http://plain.example"}', "serverUrl must be https"],
    ['{"allowedWorkspaceIds": []}', "allowedWorkspaceIds must be a list"],
    ['{"allowedWorkspaceIds": ["bad id"]}', "allowedWorkspaceIds must be a list"],
    ['{"managedBy": ""}', "managedBy must be text"],
    ["not json", "not a JSON object"],
  ])("agrees with the app that %s locks", (contents, message) => {
    expect(app(contents)).toBe("invalid");
    const r = check(contents);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`PROBLEM:`);
    expect(r.out).toContain(message);
    expect(r.out).toContain("RESULT: V19 will lock");
  });
  it("says when V19 is not installed and gives Jamf one line", () => {
    const missing = spawnSync("bash", ["public/enterprise/v19-check.sh"], { env: { ...process.env, V19_POLICY_FILE: file + ".none", V19_MANAGED_PREFS: "", V19_APP_PLIST: file + ".none", PATH: "/usr/bin:/bin" }, encoding: "utf8" });
    if (!/V19 version: \d/.test(missing.stdout)) expect(missing.status).toBe(2);
    const jamf = check('{"managedBy": "Acme IT"}', ["--jamf"]);
    expect(jamf.status).toBe(0);
    expect(jamf.out.trim()).toBe("<result>OK: V19 0.1.43, organization settings look valid</result>");
  });
  it("never writes: the script has no write, move or delete commands", () => {
    const src = readFileSync("public/enterprise/v19-check.sh", "utf8").split("\n").filter((l) => !l.startsWith("#")).join("\n").replaceAll("2>/dev/null", "");
    expect(src).not.toMatch(/\b(rm|mv|cp|tee|chmod|chown|mkdir|install)\b |[^2<\w]>>?\s*["$\/]/);
    const win = readFileSync("public/enterprise/v19-check-windows.ps1", "utf8");
    expect(win).not.toMatch(/\b(Set-Item|New-Item|Remove-Item|Set-Content|Out-File|New-ItemProperty|Remove-ItemProperty|Set-ItemProperty)\b/);
  });
});
