import { describe, expect, it } from "vitest";
import { parseDeployProcess, deployProcessMessage } from "../runnerDeployKernel";
import { expandWindowsProcess, repoRelativePath, runnerPlatformMismatch, serverPlatform, windowsStepRun } from "../windowsSteps";

const decode = (run: string) => JSON.parse(Buffer.from(/-Spec '([A-Za-z0-9+/=]+)'$/.exec(run)![1], "base64").toString("utf8"));
const site = { site: "shop", source: "publish/site", bindings: [{ protocol: "http", port: 8080 }] };

describe("serverPlatform", () => {
  it("reads Windows from the facts the runner reports, Linux otherwise", () => {
    expect(serverPlatform({ os: "Microsoft Windows Server 2022 Datacenter 10.0.20348" })).toBe("windows");
    expect(serverPlatform({ os: "Windows 11 Pro 10.0.22631" })).toBe("windows");
    expect(serverPlatform({ os: "Ubuntu 24.04.1 LTS" })).toBe("linux");
    expect(serverPlatform({ os: "Debian with windows-tools" })).toBe("linux");
    expect(serverPlatform(null)).toBe("linux");
    expect(serverPlatform({})).toBe("linux");
  });
  it("says a mismatch plainly, and nothing when they match", () => {
    expect(runnerPlatformMismatch("windows", "windows")).toBeNull();
    expect(runnerPlatformMismatch("windows", "linux", "build-1")).toContain("build-1 is a Linux runner");
    expect(runnerPlatformMismatch("linux", "windows")).toContain('no "os": "windows"');
  });
});

describe("repoRelativePath", () => {
  it("keeps paths inside the commit only", () => {
    expect(repoRelativePath("publish/site")).toBe("publish\\site");
    expect(repoRelativePath("publish\\site\\")).toBe("publish\\site");
    expect(repoRelativePath(".")).toBe(".");
    for (const bad of ["../x", "a/../../b", "/abs", "C:\\Windows", "a//b", "a/./b", "", "a|b", "con<", 5]) expect(repoRelativePath(bad)).toBeNull();
    expect(repoRelativePath(".", { file: true })).toBeNull();
  });
});

describe("windowsStepRun", () => {
  it("makes one call with base64 settings, so no value can become code", () => {
    const made = windowsStepRun("iis_site", { ...site, site: "shop'; Remove-Item C:\\ -Recurse #" });
    expect(made).toEqual({ ok: false, error: "invalid_site" });
    const ok = windowsStepRun("iis_site", site);
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.run).toMatch(/^Invoke-V19IisSite -Spec '[A-Za-z0-9+/=]+'$/);
    expect(decode(ok.run)).toEqual({ site: "shop", source: "publish\\site", appPool: null, bindings: [{ protocol: "http", port: 8080, host: null, certificateThumbprint: null }], keepReleases: 3, check: null });
  });
  it("checks every IIS site setting before anything runs", () => {
    expect(windowsStepRun("iis_site", { ...site, bindings: [] })).toMatchObject({ ok: false, error: "invalid_bindings" });
    expect(windowsStepRun("iis_site", { ...site, bindings: [{ protocol: "https", port: 443 }] })).toMatchObject({ ok: false, error: "https_needs_certificate_thumbprint" });
    expect(windowsStepRun("iis_site", { ...site, bindings: [{ protocol: "http", port: 80, certificateThumbprint: "A".repeat(40) }] })).toMatchObject({ ok: false, error: "invalid_bindings" });
    expect(windowsStepRun("iis_site", { ...site, bindings: [{ port: 80 }, { port: 80 }] })).toMatchObject({ ok: false, error: "duplicate_binding" });
    expect(windowsStepRun("iis_site", { ...site, source: "../secrets" })).toMatchObject({ ok: false, error: "invalid_source" });
    expect(windowsStepRun("iis_site", { ...site, check: { path: "health" } })).toMatchObject({ ok: false, error: "invalid_check" });
    expect(windowsStepRun("iis_site", { ...site, physicalPath: "C:\\inetpub" })).toMatchObject({ ok: false, error: "unknown_setting_physicalPath" });
    const https = windowsStepRun("iis_site", { ...site, bindings: [{ protocol: "https", host: "Shop.Example.com", certificateThumbprint: "ab".repeat(20) }], check: { path: "/health", contains: "ok" } });
    if (!https.ok) throw new Error(https.error);
    expect(decode(https.run).bindings[0]).toEqual({ protocol: "https", port: 443, host: "shop.example.com", certificateThumbprint: "AB".repeat(20) });
    expect(decode(https.run).check).toEqual({ path: "/health", status: 200, timeoutSeconds: 60, contains: "ok" });
  });
  it("takes no passwords: app pools and services run as built-in accounts or group managed service accounts", () => {
    expect(windowsStepRun("iis_app_pool", { name: "shop", identity: "SpecificUser", password: "x" })).toMatchObject({ ok: false });
    expect(windowsStepRun("iis_app_pool", { name: "shop", identity: "CORP\\alice" })).toMatchObject({ ok: false, error: "invalid_identity" });
    const gmsa = windowsStepRun("iis_app_pool", { name: "shop", identity: "CORP\\svc-shop$" });
    if (!gmsa.ok) throw new Error(gmsa.error);
    expect(decode(gmsa.run)).toEqual({ name: "shop", runtime: "v4.0", pipeline: "integrated", identity: "CORP\\svc-shop$", startMode: "OnDemand", idleTimeoutMinutes: 20, recycle: true });
    expect(windowsStepRun("windows_service", { name: "Shop", source: "svc", executable: "Shop.exe", account: "CORP\\bob", password: "x" })).toMatchObject({ ok: false });
  });
  it("checks Windows service settings", () => {
    const base = { name: "ShopWorker", source: "publish/svc", executable: "bin/Shop.Worker.exe" };
    const ok = windowsStepRun("windows_service", base);
    if (!ok.ok) throw new Error(ok.error);
    expect(decode(ok.run)).toEqual({ name: "ShopWorker", displayName: "ShopWorker", source: "publish\\svc", executable: "bin\\Shop.Worker.exe", arguments: "", startup: "automatic", account: "LocalService", stopTimeoutSeconds: 60, startTimeoutSeconds: 60, keepReleases: 3 });
    expect(windowsStepRun("windows_service", { ...base, executable: "run.ps1" })).toMatchObject({ ok: false, error: "invalid_executable" });
    expect(windowsStepRun("windows_service", { ...base, executable: "../x.exe" })).toMatchObject({ ok: false, error: "invalid_executable" });
    expect(windowsStepRun("windows_service", { ...base, name: "bad name" })).toMatchObject({ ok: false, error: "invalid_name" });
    expect(windowsStepRun("windows_service", { ...base, arguments: "a\nb" })).toMatchObject({ ok: false, error: "invalid_arguments" });
    expect(windowsStepRun("windows_service", { ...base, startup: "boot" })).toMatchObject({ ok: false, error: "invalid_startup" });
  });
  it("checks addresses for http_check", () => {
    expect(windowsStepRun("http_check", { url: "ftp://x" })).toMatchObject({ ok: false, error: "invalid_url" });
    expect(windowsStepRun("http_check", { url: "https://user:pw@x.example" })).toMatchObject({ ok: false, error: "invalid_url" });
    expect(windowsStepRun("http_check", { url: "http://localhost:8080/health", status: 204 })).toMatchObject({ ok: true });
  });
  it("refuses unknown kinds and missing settings", () => {
    expect(windowsStepRun("registry", {})).toEqual({ ok: false, error: "unknown_kind" });
    expect(windowsStepRun("iis_site", undefined)).toEqual({ ok: false, error: "missing_with" });
  });
});

describe("Windows deploy processes", () => {
  const process = { os: "windows", secrets: ["db-password"], steps: [{ name: "Build", run: "dotnet publish -o publish" }, { name: "Site", kind: "iis_site", with: site }] };
  it("parse into the plain pipeline shape with os windows and generated runs", () => {
    const parsed = parseDeployProcess(JSON.stringify(process));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.pipeline.os).toBe("windows");
    expect(parsed.pipeline.secrets).toEqual(["db-password"]);
    expect(parsed.pipeline.steps.map((s) => s.name)).toEqual(["Build", "Site"]);
    expect(parsed.pipeline.steps[1].run).toMatch(/^Invoke-V19IisSite -Spec /);
  });
  it("survive the re-parse the claim and rollback do", async () => {
    const { parsePipeline } = await import("@/lib/ci/ciKernel");
    const parsed = parseDeployProcess(JSON.stringify(process));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsePipeline(JSON.stringify(parsed.pipeline))).toEqual(parsed);
  });
  it("refuse container settings, mixed steps and bad typed steps, naming the step kind", () => {
    expect(parseDeployProcess(JSON.stringify({ ...process, image: "node:24" }))).toEqual({ ok: false, error: "deploy_process_invalid:windows_has_no_image" });
    expect(parseDeployProcess(JSON.stringify({ ...process, packages: ["git"] }))).toEqual({ ok: false, error: "deploy_process_invalid:windows_has_no_packages" });
    expect(parseDeployProcess(JSON.stringify({ os: "windows", steps: [{ name: "S", kind: "iis_site", with: site, run: "x" }] }))).toEqual({ ok: false, error: "deploy_process_invalid:step_has_kind_and_run" });
    expect(parseDeployProcess(JSON.stringify({ os: "windows", steps: [{ name: "S", kind: "iis_site", with: { ...site, bindings: [] } }] }))).toEqual({ ok: false, error: "deploy_process_invalid:step_iis_site_invalid_bindings" });
    expect(parseDeployProcess(JSON.stringify({ os: "windows", steps: [{ name: "S", kind: "registry", with: {} }] }))).toEqual({ ok: false, error: "deploy_process_invalid:step_kind_unknown_kind" });
  });
  it("say typed steps need Windows on a Linux process, and refuse other os values", () => {
    const linux = parseDeployProcess(JSON.stringify({ steps: [{ name: "Site", kind: "iis_site", with: site }] }));
    expect(linux).toEqual({ ok: false, error: "deploy_process_invalid:step_kind_needs_windows" });
    if (!linux.ok) expect(deployProcessMessage(linux.error)).toContain('Add "os": "windows"');
    expect(parseDeployProcess(JSON.stringify({ os: "macos", steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "deploy_process_invalid:pipeline_invalid_os" });
    const plain = parseDeployProcess(JSON.stringify({ os: "linux", steps: [{ name: "a", run: "b" }] }));
    expect(plain.ok && plain.pipeline.os).toBe(undefined);
  });
  it("expandWindowsProcess leaves plain steps as written", () => {
    expect(expandWindowsProcess({ os: "windows", steps: [{ name: "a", run: "Write-Output hi" }] })).toEqual({ ok: true, raw: { os: "windows", steps: [{ name: "a", run: "Write-Output hi" }] } });
  });
});
