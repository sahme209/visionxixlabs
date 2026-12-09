import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  audits: vi.fn(async (): Promise<unknown[]> => []),
  users: vi.fn(async (): Promise<unknown[]> => [{ id: "u-sam", name: "Sam", email: "sam@acme.test" }]),
  append: vi.fn(async (): Promise<boolean> => true),
  envFirst: vi.fn(async (): Promise<unknown> => ({ id: "env-prod", name: "Production", tags: ["prod"] })),
  envMany: vi.fn(async (): Promise<unknown[]> => [{ id: "env-prod", tags: ["merge:secrets-block"] }]),
  update: vi.fn(async () => ({})),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteOwner: "acme", remoteName: "api" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", repositoryId: "repo1", environment: { id: "env-prod", name: "Production", tags: [] } }]),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  auditEvent: { findMany: m.audits },
  user: { findMany: m.users },
  environment: { findFirst: m.envFirst, findMany: m.envMany, update: m.update },
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.append }));

import { allowSecretFinding, clearSecretScanCache, fingerprintOf, loadSecretEvidence, scanPullCommits, SECRET_ALLOWED_KIND } from "../secretEvidenceServer";
import { listSecretRules, setSecretRule } from "../secretRuleServer";

const join = (...parts: string[]) => parts.join("");
const GH = join("ghp", "_", "A1b2".repeat(9));
const C1 = "1".repeat(40);
const C2 = "2".repeat(40);
const MERGE = "3".repeat(40);
const FP = fingerprintOf(`github_token:${GH}`).slice(0, 16);

function diffOf(path: string, line: string): string {
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+${line}\n`;
}

function client(commits: Array<{ sha: string; parents?: string[] }>, diffs: Record<string, string | null>) {
  const reads: string[] = [];
  return {
    reads,
    listPullCommits: vi.fn(async () => commits.map((commit) => ({ title: "t", message: "t", authorName: "Dana", authorLogin: "dana", date: null, ...commit }))),
    getCommitDiff: vi.fn(async (sha: string) => { reads.push(sha); return diffs[sha] ?? null; }),
  };
}

beforeEach(() => { vi.clearAllMocks(); clearSecretScanCache(); });

describe("scanning a pull request's commits", () => {
  it("reads each commit once, skips merge commits and keeps findings by commit", async () => {
    const c = client([{ sha: C1, parents: ["a".repeat(40)] }, { sha: MERGE, parents: ["a".repeat(40), "b".repeat(40)] }, { sha: C2 }], {
      [C1]: diffOf("src/config.ts", `const t = "${GH}";`),
      [C2]: diffOf("src/config.ts", "const t = process.env.TOKEN;"),
    });
    const first = await scanPullCommits(c, 7);
    expect(first).toEqual({ complete: true, findings: [{ kind: "github_token", path: "src/config.ts", line: 2, commit: C1, fingerprint: FP }] });
    expect(c.reads).toEqual([C1, C2]);
    // A later check reuses what it read: commits never change.
    await scanPullCommits(c, 7);
    expect(c.reads).toEqual([C1, C2]);
  });

  it("removing the credential in a later commit still fails: the earlier commit carries it", async () => {
    const c = client([{ sha: C1 }, { sha: C2 }], { [C1]: diffOf("a.ts", GH), [C2]: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1 @@\n keep\n-x\n" });
    expect((await scanPullCommits(c, 7)).findings).toHaveLength(1);
  });

  it("is incomplete with 50 or more commits, a diff too large to read, or a failed read", async () => {
    expect((await scanPullCommits(client(Array.from({ length: 50 }, (_, i) => ({ sha: i.toString(16).padStart(40, "0") })), {}), 7)).complete).toBe(false);
    expect((await scanPullCommits(client([{ sha: C1 }], { [C1]: null }), 7)).complete).toBe(false);
    const broken = client([{ sha: C1 }], {});
    broken.listPullCommits.mockRejectedValueOnce(new Error("forgejo_api_failed"));
    expect((await scanPullCommits(broken, 7)).complete).toBe(false);
  });
});

describe("allowances", () => {
  const repo = { id: "repo1", owner: "acme", name: "api" };
  const withKey = () => client([{ sha: C1 }], { [C1]: diffOf("src/config.ts", GH) });

  it("marks a finding allowed with who and why", async () => {
    m.audits.mockResolvedValueOnce([{ detailJson: { number: 7, fingerprint: FP, reason: "fixture key, never valid" }, actorUserId: "u-sam", createdAt: new Date("2026-12-09T08:00:00Z") }]);
    const evidence = await loadSecretEvidence("o", withKey(), "repo1", 7);
    expect(evidence.findings[0]!.allowed).toEqual({ by: "Sam", reason: "fixture key, never valid", at: "2026-12-09T08:00:00.000Z" });
    expect(m.audits).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ kind: SECRET_ALLOWED_KIND, subjectId: "repo1", detailJson: { path: ["number"], equals: 7 } }) }));
  });

  it("never reads allowances when nothing was found, and fails closed when they can't be read", async () => {
    await loadSecretEvidence("o", client([{ sha: C1 }], { [C1]: diffOf("a.ts", "fine") }), "repo1", 7);
    expect(m.audits).not.toHaveBeenCalled();
    clearSecretScanCache();
    m.audits.mockRejectedValueOnce(new Error("db down"));
    expect((await loadSecretEvidence("o", withKey(), "repo1", 7)).complete).toBe(false);
    m.audits.mockResolvedValueOnce(Array.from({ length: 501 }, () => ({ detailJson: {}, actorUserId: null, createdAt: new Date() })));
    expect((await loadSecretEvidence("o", withKey(), "repo1", 7)).complete).toBe(false);
  });

  it("records an allowance with place and reason, never the credential", async () => {
    expect(await allowSecretFinding({ organizationId: "o", userId: "u-sam", client: withKey(), repository: repo, number: 7, fingerprint: FP, reason: "fixture key, never valid" })).toEqual({ ok: true });
    const call = m.append.mock.calls[0] as unknown as [unknown, { kind: string; detailJson: Record<string, unknown> }];
    expect(call[1].kind).toBe(SECRET_ALLOWED_KIND);
    expect(call[1].detailJson).toEqual({ number: 7, fingerprint: FP, kind: "github_token", path: "src/config.ts", line: 2, commit: C1, reason: "fixture key, never valid" });
    expect(JSON.stringify(call)).not.toContain(GH);
  });

  it("refuses a finding the pull request doesn't hold, one already allowed, or an unrecorded write", async () => {
    expect(await allowSecretFinding({ organizationId: "o", userId: "u", client: withKey(), repository: repo, number: 7, fingerprint: "f".repeat(16), reason: "fixture key, never valid" })).toEqual({ ok: false, error: "finding_not_found" });
    m.audits.mockResolvedValueOnce([{ detailJson: { number: 7, fingerprint: FP, reason: "already fine" }, actorUserId: null, createdAt: new Date() }]);
    expect(await allowSecretFinding({ organizationId: "o", userId: "u", client: withKey(), repository: repo, number: 7, fingerprint: FP, reason: "fixture key, never valid" })).toEqual({ ok: false, error: "already_allowed" });
    m.append.mockResolvedValueOnce(false);
    expect(await allowSecretFinding({ organizationId: "o", userId: "u", client: withKey(), repository: repo, number: 7, fingerprint: FP, reason: "fixture key, never valid" })).toEqual({ ok: false, error: "not_recorded" });
  });
});

describe("secret protection setting", () => {
  const ctx = { organizationId: "o", userId: "u" };

  it("lists each environment V19 Code repositories deploy to", async () => {
    expect(await listSecretRules("o")).toEqual([{ environmentId: "env-prod", environment: "Production", on: true, branches: ["acme/api: main"] }]);
  });

  it("switches the tag, keeps other tags and audits", async () => {
    expect(await setSecretRule(ctx, "env-prod", true)).toEqual({ ok: true, changed: true });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "env-prod" }, data: { tags: ["prod", "merge:secrets-block"] } });
    expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.secret_rule_on", detailJson: { environment: "Production", on: true } }));
  });

  it("changes nothing when already in that state, and refuses an unknown environment", async () => {
    expect(await setSecretRule(ctx, "env-prod", false)).toEqual({ ok: true, changed: false });
    expect(m.update).not.toHaveBeenCalled();
    m.envFirst.mockResolvedValueOnce(null);
    expect(await setSecretRule(ctx, "nope", true)).toEqual({ ok: false, error: "not_found" });
  });
});
