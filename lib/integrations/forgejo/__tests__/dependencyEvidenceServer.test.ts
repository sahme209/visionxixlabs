import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  append: vi.fn(async (): Promise<boolean> => true),
  envFirst: vi.fn(async (): Promise<unknown> => ({ id: "env-prod", name: "Production", tags: ["prod"] })),
  envMany: vi.fn(async (): Promise<unknown[]> => [{ id: "env-prod", tags: ["merge:deps-review", "dep-block:git-source", "dep-registry:npm.corp.example"] }]),
  update: vi.fn(async () => ({})),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteOwner: "acme", remoteName: "api" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", repositoryId: "repo1", environment: { id: "env-prod", name: "Production", tags: [] } }]),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.envFirst, findMany: m.envMany, update: m.update },
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.append }));

import { clearDependencyReviewCache, loadDependencyEvidence } from "../dependencyEvidenceServer";
import { listDependencyRules, parseDependencyActions, setDependencyRule } from "../dependencyRuleServer";
import type { CodePull, CodePullFile } from "../forgejoCodeClient";

const HEAD = "b".repeat(40);
const BASE = "a".repeat(40);
const npmLock = (pkgs: Record<string, Record<string, unknown>>, direct: Record<string, string> = {}) => JSON.stringify({
  name: "app", lockfileVersion: 3,
  packages: { "": { name: "app", dependencies: direct }, ...Object.fromEntries(Object.entries(pkgs).map(([k, v]) => [`node_modules/${k}`, v])) },
});
const before = npmLock({});
const after = npmLock({ lib: { version: "1.0.0", resolved: "git+ssh://git@github.com/someone/lib.git#abc123" } }, { lib: "github:someone/lib" });

function client(opts: { pull?: Partial<CodePull> | null; files?: CodePullFile[]; raw?: Record<string, { text: string } | "missing" | "too_large" | "throw"> } = {}) {
  const reads: string[] = [];
  const raw = opts.raw ?? { [`${BASE}:package-lock.json`]: { text: before }, [`${HEAD}:package-lock.json`]: { text: after } };
  return {
    reads,
    getPull: vi.fn(async () => (opts.pull === null ? null : { headSha: HEAD, mergeBase: BASE, ...opts.pull } as CodePull)),
    listPullFiles: vi.fn(async () => opts.files ?? [
      { path: "src/app.ts", previousPath: null, status: "modified" as const, additions: 1, deletions: 0 },
      { path: "package-lock.json", previousPath: null, status: "modified" as const, additions: 5, deletions: 0 },
    ]),
    readRawFile: vi.fn(async (ref: string, path: string) => {
      reads.push(`${ref.slice(0, 1)}:${path}`);
      const value = raw[`${ref}:${path}`] ?? "missing";
      if (value === "throw") throw new Error("forgejo_api_failed");
      return value;
    }),
  };
}

beforeEach(() => { vi.clearAllMocks(); clearDependencyReviewCache(); });

describe("reading a pull request's lockfiles", () => {
  it("compares the merge base with the head commit using the policy", async () => {
    const c = client();
    const evidence = await loadDependencyEvidence(c, 4, HEAD, ["dep-block:git-source"]);
    expect(evidence.complete).toBe(true);
    expect(evidence.report?.verdict).toBe("stop");
    expect(evidence.report?.findings.map((f) => `${f.rule}:${f.action}:${f.name}`)).toEqual(["git-source:block:lib", "new-direct:warn:lib"]);
    expect(c.reads.sort()).toEqual(["a:package-lock.json", "b:package-lock.json"]);
    // Cached for the same merge base, head and policy.
    await loadDependencyEvidence(c, 4, HEAD, ["dep-block:git-source"]);
    expect(c.readRawFile).toHaveBeenCalledTimes(2);
  });

  it("is complete with no report when no lockfile changed", async () => {
    const c = client({ files: [{ path: "src/app.ts", previousPath: null, status: "modified", additions: 1, deletions: 0 }] });
    expect(await loadDependencyEvidence(c, 4, HEAD, [])).toEqual({ complete: true, report: null });
    expect(c.readRawFile).not.toHaveBeenCalled();
  });

  it("reads an added lockfile only at the head and a deleted one only at the base", async () => {
    const added = client({ files: [{ path: "package-lock.json", previousPath: null, status: "added", additions: 5, deletions: 0 }] });
    expect((await loadDependencyEvidence(added, 4, HEAD, [])).report?.files[0]).toMatchObject({ state: "read", packages: 1 });
    expect(added.reads).toEqual(["b:package-lock.json"]);
    clearDependencyReviewCache();
    const deleted = client({ files: [{ path: "package-lock.json", previousPath: null, status: "deleted", additions: 0, deletions: 5 }] });
    expect((await loadDependencyEvidence(deleted, 4, HEAD, [])).report?.files[0]).toMatchObject({ state: "read", note: "The change removes this lockfile." });
    expect(deleted.reads).toEqual(["a:package-lock.json"]);
  });

  it("fails closed on a moved head, no merge base, too many files or a failed listing", async () => {
    expect((await loadDependencyEvidence(client({ pull: { headSha: "c".repeat(40) } }), 4, HEAD, [])).complete).toBe(false);
    expect((await loadDependencyEvidence(client({ pull: { mergeBase: null } }), 4, HEAD, [])).complete).toBe(false);
    expect((await loadDependencyEvidence(client({ pull: null }), 4, HEAD, [])).complete).toBe(false);
    const many = Array.from({ length: 350 }, (_, i) => ({ path: `f${i}.ts`, previousPath: null, status: "modified" as const, additions: 1, deletions: 0 }));
    expect((await loadDependencyEvidence(client({ files: many }), 4, HEAD, [])).complete).toBe(false);
    const broken = client();
    broken.listPullFiles.mockRejectedValueOnce(new Error("forgejo_api_failed"));
    expect((await loadDependencyEvidence(broken, 4, HEAD, [])).complete).toBe(false);
  });

  it("marks a lockfile it couldn't read as not checked and reads it again next time", async () => {
    const c = client({ raw: { [`${BASE}:package-lock.json`]: "throw", [`${HEAD}:package-lock.json`]: { text: after } } });
    const first = await loadDependencyEvidence(c, 4, HEAD, []);
    expect(first.report?.files[0]).toMatchObject({ state: "not_checked", note: "The server did not return this file, so V19 could not read it." });
    await loadDependencyEvidence(c, 4, HEAD, []);
    expect(c.readRawFile).toHaveBeenCalledTimes(4);
    clearDependencyReviewCache();
    const big = client({ raw: { [`${BASE}:package-lock.json`]: "too_large", [`${HEAD}:package-lock.json`]: { text: after } } });
    expect((await loadDependencyEvidence(big, 4, HEAD, [])).report?.files[0]).toMatchObject({ state: "not_checked", note: "The lockfile is too large for V19 to read here." });
  });
});

describe("dependency review setting", () => {
  const ctx = { organizationId: "o", userId: "u" };

  it("lists each environment with its policy", async () => {
    const [row] = await listDependencyRules("o");
    expect(row).toMatchObject({ environmentId: "env-prod", environment: "Production", on: true, registries: ["npm.corp.example"], branches: ["acme/api: main"] });
    expect(row?.actions["git-source"]).toBe("block");
    expect(row?.actions["checksum-changed"]).toBe("block");
  });

  it("switches the rule and policy, keeps other tags and audits before and after", async () => {
    expect(await setDependencyRule(ctx, "env-prod", { on: true, actions: { "git-source": "block" } })).toEqual({ ok: true, changed: true });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "env-prod" }, data: { tags: ["prod", "merge:deps-review", "dep-block:git-source"] } });
    expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: "forgejo.dependency_rule_changed",
      detailJson: { environment: "Production", before: { on: false, policy: [] }, after: { on: true, policy: ["dep-block:git-source"] } },
    }));
  });

  it("changes nothing when already so, and refuses an unknown environment", async () => {
    expect(await setDependencyRule(ctx, "env-prod", { on: false, actions: {} })).toEqual({ ok: true, changed: false });
    expect(m.update).not.toHaveBeenCalled();
    m.envFirst.mockResolvedValueOnce(null);
    expect(await setDependencyRule(ctx, "nope", { on: true, actions: {} })).toEqual({ ok: false, error: "not_found" });
  });

  it("accepts only known rules and actions", () => {
    expect(parseDependencyActions(undefined)).toEqual({});
    expect(parseDependencyActions({ "git-source": "block" })).toEqual({ "git-source": "block" });
    expect(parseDependencyActions({ "git-source": "maybe" })).toBeNull();
    expect(parseDependencyActions({ nope: "block" })).toBeNull();
    expect(parseDependencyActions([])).toBeNull();
  });
});
