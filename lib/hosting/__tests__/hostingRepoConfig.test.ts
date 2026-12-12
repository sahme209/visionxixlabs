import { describe, expect, it } from "vitest";
import { applyRepoConfig, deployFromLabel, deployLabelValue, fromFileLabel, parseRepoConfig } from "../hostingRepoConfig";
import { autoBuildContext, detectBuild, labelled, withDeployLabel, type AutoBuildSettings } from "../zeroConfig";
import { createTar, readTar } from "../tarStrip";
import { explainFailure } from "../hostingFailure";

const base: AutoBuildSettings = { rootDirectory: "", installCommand: null, buildCommand: null, startCommand: null, port: 3000 };
const next = JSON.stringify({ dependencies: { next: "15.1.0" }, scripts: { build: "next build", start: "next start" } });
function detect(files: Record<string, string>, settings: Partial<AutoBuildSettings> = {}) {
  return detectBuild(Object.keys(files), new Map(Object.entries(files)), { ...base, ...settings });
}

describe("parseRepoConfig", () => {
  it("reads the three commands, null and $schema", () => {
    expect(parseRepoConfig('{"$schema":"https://visionxixlabs.com/v19.schema.json","buildCommand":"  npm run build:prod ","startCommand":null}'))
      .toEqual({ ok: true, config: { buildCommand: "npm run build:prod", startCommand: null } });
    expect(parseRepoConfig("{}")).toEqual({ ok: true, config: {} });
  });
  it("refuses bad JSON, non-objects and bad commands in one sentence", () => {
    const bad = parseRepoConfig("{ buildCommand: x }");
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.problem).toMatch(/^is not valid JSON/);
    expect(parseRepoConfig("[]")).toEqual({ ok: false, problem: expect.stringMatching(/^must be one JSON object/) });
    expect(parseRepoConfig('{"buildCommand":""}')).toEqual({ ok: false, problem: expect.stringMatching(/^buildCommand must be a command/) });
    expect(parseRepoConfig('{"installCommand":"npm ci\\nrm -rf /"}').ok).toBe(false);
    expect(parseRepoConfig(JSON.stringify({ startCommand: "x".repeat(501) })).ok).toBe(false);
    expect(parseRepoConfig(JSON.stringify({ buildCommand: 3 })).ok).toBe(false);
    expect(parseRepoConfig(" ".repeat(17 * 1024) + "{}")).toEqual({ ok: false, problem: "is larger than 16 KB." });
  });
  it("names settings that live elsewhere, and unknown ones, instead of ignoring them", () => {
    expect(parseRepoConfig('{"redirects":[]}')).toEqual({ ok: false, problem: 'can\'t set "redirects". Set redirects in the app\'s Settings → Redirects and headers.' });
    expect(parseRepoConfig('{"env":{"A":"1"}}')).toEqual({ ok: false, problem: expect.stringContaining("V19 Secrets") });
    expect(parseRepoConfig('{"buildComand":"npm run build"}')).toEqual({ ok: false, problem: 'has a setting V19 doesn\'t know: "buildComand". It can set installCommand, buildCommand, startCommand, preDeployCommand, preDeployTimeoutMinutes and healthCheckPath.' });
  });
});

describe("applyRepoConfig", () => {
  it("lets the file win per command and leaves the rest to Settings", () => {
    const s = { installCommand: "npm i", buildCommand: "npm run b", startCommand: "node x" };
    expect(applyRepoConfig(s, { buildCommand: "pnpm build", startCommand: null })).toEqual({ settings: { installCommand: "npm i", buildCommand: "pnpm build", startCommand: null }, fromFile: ["buildCommand", "startCommand"] });
    expect(applyRepoConfig(s, {})).toEqual({ settings: s, fromFile: [] });
    expect(fromFileLabel(["buildCommand"])).toBe("build command from v19.json");
    expect(fromFileLabel(["installCommand", "buildCommand", "startCommand"])).toBe("install, build and start commands from v19.json");
    expect(fromFileLabel([])).toBeNull();
  });
});

describe("v19.json in an Automatic build", () => {
  it("builds with the file's commands over Settings and says so in the build log", () => {
    const d = detect({ "package.json": next, "package-lock.json": "", "v19.json": '{"buildCommand":"npm run build:prod"}' }, { buildCommand: "npm run build:settings" });
    expect(d.dockerfile).toContain("npm run build:prod");
    expect(d.dockerfile).not.toContain("build:settings");
    expect(d.summary).toBe("Next.js 15 · npm · Node 22 · build command from v19.json");
    expect(d.fromFile).toEqual(["buildCommand"]);
    expect(labelled(d)).toContain('LABEL v19.detected="Next.js 15 · npm · Node 22 · build command from v19.json"');
  });
  it("null in the file brings back the detected command even when Settings names one", () => {
    const d = detect({ "package.json": next, "v19.json": '{"startCommand":null}' }, { startCommand: "node custom.js" });
    expect(d.start).toBe("npm run start");
  });
  it("reads the file in the app's root directory only", () => {
    const files = { "apps/web/package.json": next, "v19.json": '{"buildCommand":"top"}', "apps/web/v19.json": '{"buildCommand":"inner"}' };
    const d = detect(files, { rootDirectory: "apps/web" });
    expect(d.build).toBe("inner");
    const none = detect({ "apps/web/package.json": next, "v19.json": '{"buildCommand":"top"}' }, { rootDirectory: "apps/web" });
    expect(none.build).toBe("npm run build");
    expect(none.fromFile).toBeUndefined();
  });
  it("commands in the file move the build off the folder's Dockerfile, like Settings", () => {
    const d = detect({ Dockerfile: "FROM busybox\n", "package.json": JSON.stringify({ scripts: { start: "node ." } }), "v19.json": '{"startCommand":"node server.mjs"}' });
    expect(d.repoDockerfile).toBeUndefined();
    expect(d.start).toBe("node server.mjs");
    const kept = detect({ Dockerfile: "FROM busybox\n", "v19.json": '{"$schema":"x"}' });
    expect(kept.repoDockerfile).toBe("Dockerfile");
  });
  it("fails the build at once with the file's problem, never building with the wrong commands", () => {
    const d = detect({ "package.json": next, "v19.json": '{"redirects":[]}' });
    expect(d.framework).toBe("unknown");
    expect(d.summary).toBe("v19.json not valid");
    expect(d.dockerfile).toContain("v19.json: can't set 'redirects'. Set redirects in the app's Settings");
    const injected = detect({ "package.json": next, "v19.json": '{ "a": $(touch /x) `id` }' });
    expect(injected.dockerfile).not.toMatch(/\$\(|`/);
    expect(d.dockerfile).toContain("exit 1");
  });
  it("is read from the real source archive", () => {
    const tar = createTar([{ name: "package.json", content: next }, { name: "v19.json", content: '{"installCommand":"npm ci --omit=optional"}' }]);
    const { tar: out, detected } = autoBuildContext(tar, base);
    expect(detected.fromFile).toEqual(["installCommand"]);
    expect(readTar(out, (n) => n === ".v19/Dockerfile").files.get(".v19/Dockerfile")).toContain("npm ci --omit=optional");
  });
  it("explains the failed build in plain words", () => {
    const e = explainFailure({ port: 3000, healthPath: "/", buildMode: "auto", reason: "build failed (a step exited with code 1): v19.json: has a setting V19 doesn't know: \"buildComand\". It can set installCommand, buildCommand and startCommand.", lines: ["Step 3/3 : RUN [\"sh\", \"-c\", \"echo ...\"]", "v19.json: has a setting V19 doesn't know: \"buildComand\". It can set installCommand, buildCommand and startCommand."] })!;
    expect(e.cause).toBe("repo_config_invalid");
    expect(e.title).toBe("v19.json in the repository isn't valid");
    expect(e.detail).toContain('v19.json has a setting V19 doesn\'t know: "buildComand"');
  });
});

describe("v19.json deploy settings (pre-deploy command and health check path)", () => {
  it("reads preDeployCommand, its timeout and healthCheckPath", () => {
    expect(parseRepoConfig('{"preDeployCommand":" npx prisma migrate deploy ","preDeployTimeoutMinutes":5,"healthCheckPath":"/healthz"}'))
      .toEqual({ ok: true, config: { deploy: { preDeploy: { command: "npx prisma migrate deploy", timeoutMinutes: 5 }, healthCheckPath: "/healthz" } } });
    expect(parseRepoConfig('{"preDeployCommand":"x"}')).toEqual({ ok: true, config: { deploy: { preDeploy: { command: "x", timeoutMinutes: 10 } } } });
    expect(parseRepoConfig('{"preDeployCommand":null}')).toEqual({ ok: true, config: { deploy: { preDeploy: null } } });
  });
  it("refuses bad values in one sentence", () => {
    expect(parseRepoConfig('{"preDeployCommand":""}')).toEqual({ ok: false, problem: expect.stringMatching(/^preDeployCommand must be/) });
    expect(parseRepoConfig(JSON.stringify({ preDeployCommand: "x".repeat(1001) })).ok).toBe(false);
    expect(parseRepoConfig(JSON.stringify({ preDeployCommand: "a\u0007b" })).ok).toBe(false);
    expect(parseRepoConfig('{"preDeployTimeoutMinutes":5}')).toEqual({ ok: false, problem: "preDeployTimeoutMinutes needs a preDeployCommand next to it." });
    expect(parseRepoConfig('{"preDeployCommand":"x","preDeployTimeoutMinutes":31}').ok).toBe(false);
    expect(parseRepoConfig('{"preDeployCommand":"x","preDeployTimeoutMinutes":2.5}').ok).toBe(false);
    expect(parseRepoConfig('{"healthCheckPath":"healthz"}')).toEqual({ ok: false, problem: expect.stringMatching(/^healthCheckPath must be a path/) });
    expect(parseRepoConfig('{"healthCheckPath":"/a b"}').ok).toBe(false);
  });
  it("keeps the disk, scaling and domains in Settings and says why", () => {
    expect(parseRepoConfig('{"disk":{"mountPath":"/data"}}')).toEqual({ ok: false, problem: expect.stringContaining("can't be undone") });
    expect(parseRepoConfig('{"instances":3}')).toEqual({ ok: false, problem: expect.stringContaining("Scaling tab") });
    expect(parseRepoConfig('{"releaseCommand":"x"}')).toEqual({ ok: false, problem: 'can\'t set "releaseCommand". Use preDeployCommand.' });
  });
  it("round-trips through the image label and ignores a damaged label as a whole", () => {
    const deploy = { preDeploy: { command: "echo héllo && npm run migrate", timeoutMinutes: 7 }, healthCheckPath: "/up" };
    const value = deployLabelValue(deploy);
    expect(value).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(deployFromLabel(value)).toEqual(deploy);
    expect(deployFromLabel(deployLabelValue({ preDeploy: null }))).toEqual({ preDeploy: null });
    expect(deployFromLabel("not base64!")).toBeNull();
    expect(deployFromLabel(btoa(JSON.stringify({ v: 1, healthCheckPath: "../x" })))).toBeNull();
    expect(deployFromLabel(btoa(JSON.stringify({ v: 2 })))).toBeNull();
    expect(deployFromLabel(btoa(JSON.stringify({ v: 1, preDeploy: { command: "x", timeoutMinutes: 99 } })))).toBeNull();
  });
  it("labels the build summary and puts the label on the final image", () => {
    const d = detect({ "package.json": next, "v19.json": '{"buildCommand":"npm run b","preDeployCommand":"npm run migrate","healthCheckPath":"/healthz"}' });
    expect(d.summary).toBe("Next.js 15 · npm · Node 22 · build command, pre-deploy command and health check path from v19.json");
    expect(d.deploy).toEqual({ preDeploy: { command: "npm run migrate", timeoutMinutes: 10 }, healthCheckPath: "/healthz" });
    const file = withDeployLabel(labelled(d), d.deploy);
    const last = file.trim().split("\n").pop()!;
    expect(last).toBe(`LABEL v19.deploy="${deployLabelValue(d.deploy!)}"`);
    expect(withDeployLabel("FROM x\n", undefined)).toBe("FROM x\n");
  });
  it("applies the deploy settings to an app's own Dockerfile too", () => {
    const d = detect({ Dockerfile: "FROM node:22\nCMD node x", "v19.json": '{"healthCheckPath":"/ok"}' });
    expect(d.summary).toBe("Dockerfile in the repository root · health check path from v19.json");
    expect(d.fromFile).toEqual(["healthCheckPath"]);
    const ctx = autoBuildContext(createTar([{ name: "Dockerfile", content: "FROM node:22\nCMD node x" }, { name: "v19.json", content: '{"healthCheckPath":"/ok"}' }]), base);
    const generated = readTar(ctx.tar, () => true).files.get(".v19/Dockerfile")!;
    expect(generated).toContain("CMD node x\nLABEL v19.deploy=");
  });
});
