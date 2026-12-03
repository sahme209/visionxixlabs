import { describe, expect, it, vi } from "vitest";
import {
  decidePreviewUpdate, describePreviewOutcome, expirePreviews, handlePreviewDelivery, previewIdempotencyKey, previewSlug,
  readPreviewEvent, validatePreviewRule, type PreviewDeps, type PreviewRow, type PreviewRule,
} from "../previewEnvironments";

const SHA = "a".repeat(40);
const NOW = new Date("2026-12-03T12:00:00Z");
const rule = (over: Partial<PreviewRule> = {}): PreviewRule => ({ id: "r1", organizationId: "org1", repositoryFullName: "acme/web", workflowFile: "preview.yml", apiKeyId: "k1", requiredLabel: null, ttlHours: 72, maxActive: 2, createdByUserId: "u1", ...over });
const row = (over: Partial<PreviewRow> = {}): PreviewRow => ({ id: "p1", ruleId: "r1", organizationId: "org1", pullRequestNumber: 7, environmentId: "env7", status: "open", lastDeployedSha: null, expiresAt: NOW, ...over });
const payload = (over: { action?: string; headRepo?: string; labels?: string[]; sha?: string; installation?: number } = {}) => ({
  action: over.action ?? "opened",
  installation: { id: over.installation ?? 42 },
  repository: { full_name: "acme/web" },
  pull_request: { number: 7, labels: (over.labels ?? []).map((name) => ({ name })), head: { ref: "feature/login", sha: over.sha ?? SHA, repo: { full_name: over.headRepo ?? "acme/web" } } },
});

describe("readPreviewEvent", () => {
  it("reads same-repository pull request updates and closes", () => {
    expect(readPreviewEvent("pull_request", payload())).toEqual({ action: "update", repositoryFullName: "acme/web", pullRequestNumber: 7, headRef: "feature/login", headSha: SHA, installationId: "42", labels: [] });
    expect(readPreviewEvent("pull_request", payload({ action: "synchronize" }))?.action).toBe("update");
    expect(readPreviewEvent("pull_request", payload({ action: "closed" }))?.action).toBe("close");
  });
  it("never reacts to forks, other events, unrelated actions or malformed payloads", () => {
    expect(readPreviewEvent("pull_request", payload({ headRepo: "mallory/web" }))).toBeNull();
    expect(readPreviewEvent("push", payload())).toBeNull();
    expect(readPreviewEvent("pull_request", payload({ action: "edited" }))).toBeNull();
    expect(readPreviewEvent("pull_request", payload({ sha: "nope" }))).toBeNull();
    expect(readPreviewEvent("pull_request", { ...payload(), installation: undefined })).toBeNull();
  });
});

describe("previewSlug", () => {
  it("is a valid environment slug that differs per repository", () => {
    const a = previewSlug("acme/web", 7), b = previewSlug("other/web", 7);
    expect(a).toMatch(/^pr-7-web-[0-9a-f]{4}$/);
    expect(a).not.toBe(b);
    const long = previewSlug("acme/a-very-long-repository-name-for-the-billing-service", 12345);
    expect(long.length).toBeLessThanOrEqual(32);
    expect(long).toMatch(/^[a-z0-9][a-z0-9-]{0,31}$/);
    expect(previewSlug("acme/___", 3)).toMatch(/^pr-3-[0-9a-f]{4}$/);
  });
});

describe("validatePreviewRule and decisions", () => {
  it("validates fields", () => {
    expect(validatePreviewRule({ workflowFile: ".github/workflows/preview.yml", requiredLabel: "", ttlHours: "72", maxActive: "10" })).toEqual([]);
    expect(validatePreviewRule({ workflowFile: "preview.sh", requiredLabel: "", ttlHours: "0", maxActive: "99" })).toHaveLength(3);
  });
  it("deploys new and changed previews, respects the label and the open-preview limit", () => {
    const facts = readPreviewEvent("pull_request", payload())!;
    expect(decidePreviewUpdate(rule(), null, facts, 0)).toEqual({ kind: "deploy", reopen: false, create: true });
    expect(decidePreviewUpdate(rule(), row({ lastDeployedSha: SHA }), facts, 0)).toEqual({ kind: "skip", reason: "up_to_date" });
    expect(decidePreviewUpdate(rule(), row({ lastDeployedSha: "b".repeat(40) }), facts, 5)).toEqual({ kind: "deploy", reopen: false, create: false });
    expect(decidePreviewUpdate(rule(), null, facts, 2)).toEqual({ kind: "skip", reason: "limit_reached" });
    expect(decidePreviewUpdate(rule(), row({ status: "closed" }), facts, 0)).toEqual({ kind: "deploy", reopen: true, create: false });
    expect(decidePreviewUpdate(rule({ requiredLabel: "preview" }), null, facts, 0)).toEqual({ kind: "skip", reason: "label_missing" });
    expect(decidePreviewUpdate(rule({ requiredLabel: "preview" }), null, readPreviewEvent("pull_request", payload({ labels: ["preview"] }))!, 0).kind).toBe("deploy");
    expect(previewIdempotencyKey("r1", 7, SHA)).toBe(`preview:r1:7:${SHA}`);
    expect(describePreviewOutcome("pr_closed")).toBe("Closed with the pull request");
    expect(describePreviewOutcome("branch_policy_denied")).toBe("Refused: branch policy denied");
  });
});

function deps(over: Partial<PreviewDeps> = {}): PreviewDeps {
  return {
    workspacesForInstallation: vi.fn(async () => ["org1"]),
    rulesFor: vi.fn(async () => [rule()]),
    previewFor: vi.fn(async () => null),
    openCount: vi.fn(async () => 0),
    ensureEnvironment: vi.fn(async () => ({ ok: true as const, environmentId: "env7", slug: "pr-7-web-abcd" })),
    deploy: vi.fn(async () => ({ outcome: "dispatched", executionId: "x1", commitSha: SHA })),
    recordDeploy: vi.fn(async () => undefined),
    recordSkip: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    now: () => NOW,
    ...over,
  };
}

describe("handlePreviewDelivery", () => {
  it("creates the environment, deploys the branch with a per-commit key and renews the time to live", async () => {
    const d = deps();
    expect(await handlePreviewDelivery("pull_request", payload(), d)).toEqual([{ ruleId: "r1", pullRequestNumber: 7, outcome: "dispatched" }]);
    expect(d.deploy).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), "env7", expect.objectContaining({ headRef: "feature/login" }), `preview:r1:7:${SHA}`);
    expect(d.recordDeploy).toHaveBeenCalledWith(expect.anything(), expect.anything(), "env7", { outcome: "dispatched", commitSha: SHA, executionId: "x1" }, new Date("2026-12-06T12:00:00Z"));
  });
  it("ignores installations the workspace doesn't own and rules from other workspaces", async () => {
    const none = deps({ workspacesForInstallation: vi.fn(async () => []) });
    expect(await handlePreviewDelivery("pull_request", payload(), none)).toEqual([]);
    const foreign = deps({ rulesFor: vi.fn(async () => [rule({ organizationId: "other" })]) });
    expect(await handlePreviewDelivery("pull_request", payload(), foreign)).toEqual([]);
    expect(foreign.deploy).not.toHaveBeenCalled();
  });
  it("does not deploy when the environment can't be created, and records why", async () => {
    const d = deps({ ensureEnvironment: vi.fn(async () => ({ ok: false as const, reason: "slug_taken" })) });
    expect((await handlePreviewDelivery("pull_request", payload(), d))[0].outcome).toBe("slug_taken");
    expect(d.deploy).not.toHaveBeenCalled();
    expect(d.recordSkip).toHaveBeenCalledWith(expect.anything(), null, expect.anything(), "slug_taken");
  });
  it("closes an open preview when the pull request closes, and only then", async () => {
    const d = deps({ previewFor: vi.fn(async () => row()) });
    expect((await handlePreviewDelivery("pull_request", payload({ action: "closed" }), d))[0].outcome).toBe("pr_closed");
    expect(d.close).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }), "pr_closed");
    const gone = deps({ previewFor: vi.fn(async () => row({ status: "closed" })) });
    expect((await handlePreviewDelivery("pull_request", payload({ action: "closed" }), gone))[0].outcome).toBe("not_open");
    expect(gone.close).not.toHaveBeenCalled();
  });
  it("records a refused deploy and keeps going when one rule throws", async () => {
    const d = deps({ rulesFor: vi.fn(async () => [rule(), rule({ id: "r2" })]), deploy: vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce({ outcome: "deploy_approval_required" }) });
    expect((await handlePreviewDelivery("pull_request", payload(), d)).map((r) => r.outcome)).toEqual(["deploy_failed", "deploy_approval_required"]);
  });
});

describe("expirePreviews", () => {
  it("closes every expired preview and counts failures", async () => {
    const close = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("x"));
    expect(await expirePreviews({ expiredOpen: async () => [row(), row({ id: "p2" })], close, now: () => NOW })).toEqual({ closed: 1, failed: 1 });
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }), "expired");
    expect(await expirePreviews({ expiredOpen: async () => { throw new Error("db"); }, close, now: () => NOW })).toEqual({ closed: 0, failed: 0 });
  });
});
