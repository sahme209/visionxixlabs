import { describe, expect, it } from "vitest";
import {
  appSlot, buildImageTag, defaultHost, parseLogBatches, parseMetrics, parseRouteStatus, previewDecision, previewSlot,
  secretEnvKey, slugFromRepository, validateApp,
} from "@/lib/hosting/hostingPlatform";
import { durationLabel, sparklinePath } from "@/lib/hosting/hostingDisplay";
import { createTar, listTar, stripFirstComponent, stripTopDirectory } from "@/lib/hosting/tarStrip";

const SHA = "a".repeat(40);

describe("validateApp", () => {
  it("fills sensible defaults from the repository", () => {
    const r = validateApp({ repositoryFullName: "Acme/Web-App" });
    expect(r).toEqual({ ok: true, value: { name: "web-app", slug: "web-app", repositoryFullName: "acme/web-app", buildMode: "dockerfile", dockerfilePath: "Dockerfile", imageRepository: "", port: 3000, healthPath: "/", previewsEnabled: true, secretNames: [], rootDirectory: "", installCommand: null, buildCommand: null, startCommand: null } });
  });
  it("keeps root directory and commands for automatic builds only", () => {
    const auto = validateApp({ repositoryFullName: "a/b", buildMode: "auto", rootDirectory: "./apps/web/", installCommand: " pnpm i ", buildCommand: "", startCommand: null });
    expect(auto.ok && auto.value).toMatchObject({ buildMode: "auto", rootDirectory: "apps/web", installCommand: "pnpm i", buildCommand: null, startCommand: null });
    const docker = validateApp({ repositoryFullName: "a/b", buildMode: "dockerfile", rootDirectory: "apps/web", startCommand: "x" });
    expect(docker.ok && docker.value).toMatchObject({ rootDirectory: "", startCommand: null });
    expect(validateApp({ repositoryFullName: "a/b", buildMode: "auto", rootDirectory: "../x" })).toEqual({ ok: false, error: "root_directory_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", buildMode: "auto", startCommand: "a\nb" })).toEqual({ ok: false, error: "build_command_invalid" });
  });
  it("refuses bad input with a specific reason", () => {
    expect(validateApp({ repositoryFullName: "nope" })).toEqual({ ok: false, error: "repository_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", slug: "Bad Slug!" })).toEqual({ ok: false, error: "app_slug_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", dockerfilePath: "../etc/passwd" })).toEqual({ ok: false, error: "dockerfile_path_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", buildMode: "image" })).toEqual({ ok: false, error: "image_repository_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", port: 70000 })).toEqual({ ok: false, error: "port_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", healthPath: "/../x" })).toEqual({ ok: false, error: "health_path_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", secretNames: ["OK", "bad name"] })).toEqual({ ok: false, error: "secret_names_invalid" });
    expect(validateApp({ repositoryFullName: "a/b", name: "<script>" })).toEqual({ ok: false, error: "app_name_invalid" });
  });
  it("dedupes and lowercases secret names", () => {
    const r = validateApp({ repositoryFullName: "a/b", secretNames: "DB-Password, db-password api.key" });
    expect(r.ok && r.value.secretNames).toEqual(["db-password", "api.key"]);
  });
});

describe("slots, tags and addresses", () => {
  it("names slots and image tags", () => {
    expect(slugFromRepository("acme/--My App--")).toBe("my-app");
    expect(appSlot("web", "Staging EU")).toBe("web-staging-eu");
    expect(previewSlot("web", 42)).toBe("web-pr-42");
    expect(buildImageTag("web-staging", SHA)).toBe("v19-build/web-staging:aaaaaaaaaaaa");
    expect(secretEnvKey("db-password")).toBe("DB_PASSWORD");
    expect(secretEnvKey("1key")).toBe("_1KEY");
  });
  it("gives a working sslip.io address only for a real IPv4", () => {
    expect(defaultHost("web-dev", "129.80.1.2")).toBe("web-dev.129-80-1-2.sslip.io");
    expect(defaultHost("web-dev", undefined)).toBeNull();
    expect(defaultHost("web-dev", "300.1.1.1")).toBeNull();
    expect(defaultHost("web-dev", "example.com")).toBeNull();
  });
});

describe("agent reports", () => {
  it("cleans and bounds log lines", () => {
    const out = parseLogBatches([
      { rolloutId: "r1", stream: "build", lines: ["\x1b[32mStep 1\x1b[0m", "token=ghp_" + "x".repeat(36), 5] },
      { rolloutId: "bad id!", stream: "build", lines: ["x"] },
      { rolloutId: "r2", stream: "nope", lines: ["x"] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].lines[0]).toBe("Step 1");
    expect(out[0].lines[1]).not.toContain("ghp_" + "x".repeat(36));
    expect(out[0].lines).toHaveLength(2);
    expect(parseLogBatches([{ rolloutId: "r", stream: "app", lines: Array(1000).fill("x") }])[0].lines).toHaveLength(400);
    expect(parseLogBatches("x")).toEqual([]);
  });
  it("accepts only sane metrics", () => {
    expect(parseMetrics({ cpuPercent: 12.34, memoryUsedMb: 512.4, memoryTotalMb: 1024, diskUsedMb: 10, diskTotalMb: 100, apps: [{ slot: "web-dev", cpuPercent: 1.26, memoryMb: 80.6 }, { slot: "BAD", cpuPercent: 1, memoryMb: 1 }] }))
      .toEqual({ cpuPercent: 12.3, memoryUsedMb: 512, memoryTotalMb: 1024, diskUsedMb: 10, diskTotalMb: 100, apps: [{ slot: "web-dev", cpuPercent: 1.3, memoryMb: 81 }] });
    expect(parseMetrics({ cpuPercent: -1, memoryUsedMb: 1, memoryTotalMb: 1, diskUsedMb: 1, diskTotalMb: 1 })).toBeNull();
    expect(parseMetrics(null)).toBeNull();
  });
  it("keeps only valid HTTPS check results", () => {
    expect(parseRouteStatus([{ domain: "app.acme.com", ok: true, issuer: "Let's Encrypt\u0000", validTo: "2027-01-01" }, { domain: "not a domain", ok: true }, { domain: "x.io" }]))
      .toEqual([{ domain: "app.acme.com", ok: true, issuer: "Let's Encrypt ", validTo: "2027-01-01" }]);
    expect(parseRouteStatus("x")).toBeNull();
  });
});

describe("previewDecision", () => {
  const base = { installation: { id: 7 }, repository: { full_name: "Acme/Web" }, pull_request: { number: 12, title: "Add\nlogin", head: { sha: SHA, ref: "feature/login", repo: { full_name: "acme/web" } } } };
  it("deploys same-repository pull requests", () => {
    expect(previewDecision({ ...base, action: "opened" })).toEqual({ action: "deploy", installationId: "7", repositoryFullName: "acme/web", number: 12, title: "Add login", branch: "feature/login", commitSha: SHA });
    expect(previewDecision({ ...base, action: "synchronize" }).action).toBe("deploy");
  });
  it("removes on close and never builds forks", () => {
    expect(previewDecision({ ...base, action: "closed" })).toEqual({ action: "remove", installationId: "7", repositoryFullName: "acme/web", number: 12 });
    expect(previewDecision({ ...base, action: "opened", pull_request: { ...base.pull_request, head: { ...base.pull_request.head, repo: { full_name: "evil/web" } } } })).toEqual({ action: "ignore", reason: "fork" });
    expect(previewDecision({ ...base, action: "labeled" })).toEqual({ action: "ignore", reason: "action_not_handled" });
    expect(previewDecision({ action: "opened" })).toEqual({ action: "ignore", reason: "not_a_pull_request" });
  });
});

describe("display helpers", () => {
  it("draws sparklines and durations", () => {
    expect(sparklinePath([], 100, 10)).toBe("");
    expect(sparklinePath([0, 10], 100, 10)).toBe("M0.0,10.0 L100.0,0.0");
    expect(sparklinePath([5], 100, 10, 10)).toBe("M0.0,5.0");
    expect(durationLabel("2026-01-01T00:00:00Z", "2026-01-01T00:01:12Z")).toBe("1m 12s");
    expect(durationLabel("2026-01-01T00:00:05Z", "2026-01-01T00:00:00Z")).toBeNull();
    expect(durationLabel(null, new Date())).toBeNull();
  });
});

describe("tarStrip", () => {
  it("drops GitHub's top folder and refuses escapes", () => {
    expect(stripFirstComponent("acme-web-abc/src/index.js")).toBe("src/index.js");
    expect(stripFirstComponent("acme-web-abc/")).toBe("");
    expect(stripFirstComponent("acme-web-abc/../../etc/passwd")).toBeNull();
    const tar = createTar([{ name: "acme-web-abc/", content: "", type: "dir" }, { name: "acme-web-abc/Dockerfile", content: "FROM node:24\n" }, { name: "acme-web-abc/src/a.js", content: "1" }]);
    expect(listTar(stripTopDirectory(tar))).toEqual(["Dockerfile", "src/a.js"]);
  });
});
