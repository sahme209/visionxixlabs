import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  deployApprovalRequest: { findFirst: vi.fn() },
  deployReleaseRun: { findFirst: vi.fn() },
  deployRelease: { findFirst: vi.fn() },
  agentGatewayRequest: { findFirst: vi.fn(), findMany: vi.fn() },
  environment: { findFirst: vi.fn() },
  hostingTarget: { findMany: vi.fn() },
  hostingApp: { findMany: vi.fn() },
  hostingServer: { findMany: vi.fn() },
  hostingRollout: { findMany: vi.fn() },
  releaseSecret: { findMany: vi.fn(), findFirst: vi.fn() },
  governedChange: { findFirst: vi.fn(), findMany: vi.fn() },
  secretChangeRequest: { findFirst: vi.fn() },
  v19FlagFlip: { findFirst: vi.fn() },
  secretUse: { findMany: vi.fn() },
  v19FlagState: { findMany: vi.fn(), findFirst: vi.fn() },
  v19Flag: { findMany: vi.fn(), findFirst: vi.fn() },
  ciJob: { findFirst: vi.fn() },
  deploymentExecution: { findFirst: vi.fn() },
  release: { findMany: vi.fn() },
  watchTrigger: { findMany: vi.fn() },
  deploymentIncident: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  approvalReach: { create: vi.fn(), findMany: vi.fn() },
  auditEvent: { create: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
const audit = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));
const token = vi.hoisted(() => vi.fn());
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  resolveTenantScopedToken: token,
  parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; },
}));

const forgejoCred = vi.hoisted(() => vi.fn());
const forgejoClient = vi.hoisted(() => ({ compare: vi.fn(), getCommit: vi.fn(), readRawFile: vi.fn() }));
vi.mock("@/lib/integrations/forgejo/forgejoConnection", () => ({ loadForgejoCredential: forgejoCred }));
vi.mock("@/lib/integrations/forgejo/forgejoCodeClient", () => ({ createForgejoCodeClient: () => forgejoClient }));

import { readReach } from "../reachRead";
import { recordReachDecision } from "../reachStore";

const LIVE = "a".repeat(40); const HEAD = "b".repeat(40); const OLD = "c".repeat(40);
const T = (s: string) => new Date(s);

beforeEach(() => {
  vi.clearAllMocks();
  audit.mockResolvedValue(undefined);
  db.deployApprovalRequest.findFirst.mockResolvedValue({ id: "apr_1", kind: "deploy", environmentId: "env_prod", repositoryFullName: "acme/web", commitSha: HEAD, createdAt: T("2026-12-06T10:00:00Z") });
  db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["tenant:acme-bank", "team:payments", "region:us-east"] });
  db.hostingTarget.findMany.mockResolvedValue([
    { id: "tgt_web", repositoryFullName: "acme/web", serverId: "srv_1", appId: "app_web", domains: ["app.acme.com"], instances: 2, canarySteps: [10] },
    { id: "tgt_api", repositoryFullName: "acme/api", serverId: "srv_1", appId: "app_api", domains: [], instances: 1, canarySteps: [] },
  ]);
  db.hostingApp.findMany.mockResolvedValue([{ id: "app_web", name: "Web", secretNames: ["DATABASE_URL", "MISSING"] }]);
  db.hostingServer.findMany.mockResolvedValue([{ id: "srv_1", name: "prod-1", status: "active", lastSeenAt: T("2026-12-06T09:59:00Z") }]);
  db.hostingRollout.findMany.mockResolvedValue([
    { id: "ro_2", targetId: "tgt_web", executionId: "ex_2", commitSha: LIVE, status: "healthy", canaryState: "promoted", canaryEndedAt: null, triggeredByUserId: "u_dana", reason: null, createdAt: T("2026-12-05T09:00:00Z"), finishedAt: T("2026-12-05T09:04:00Z") },
    { id: "ro_1", targetId: "tgt_web", executionId: "ex_1", commitSha: OLD, status: "superseded", canaryState: null, canaryEndedAt: null, triggeredByUserId: null, reason: null, createdAt: T("2026-12-03T09:00:00Z"), finishedAt: T("2026-12-03T09:03:00Z") },
  ]);
  db.releaseSecret.findMany.mockResolvedValue([
    { name: "DATABASE_URL", environmentId: "", version: 2, rotatedAt: T("2026-11-01T00:00:00Z"), createdAt: T("2026-10-01T00:00:00Z"), rotateEveryDays: null },
    { name: "DATABASE_URL", environmentId: "env_prod", version: 5, rotatedAt: T("2026-11-20T00:00:00Z"), createdAt: T("2026-10-01T00:00:00Z"), rotateEveryDays: 30 },
  ]);
  db.secretUse.findMany.mockResolvedValue([{ name: "DATABASE_URL", consumerLabel: "Web in Production", createdAt: T("2026-12-05T09:01:00Z") }]);
  db.v19FlagState.findMany.mockResolvedValue([{ flagId: "f1", enabled: true, rolloutPercent: 25, updatedAt: T("2026-12-04T12:00:00Z") }, { flagId: "f_archived", enabled: true, rolloutPercent: 100, updatedAt: T("2026-12-04T12:00:00Z") }]);
  db.v19Flag.findMany.mockResolvedValue([{ id: "f1", key: "new-checkout", name: "New checkout" }]);
  db.ciJob.findFirst.mockResolvedValue({ status: "succeeded", finishedAt: T("2026-12-06T09:30:00Z"), createdAt: T("2026-12-06T09:25:00Z"), durationMs: 312_000 });
  db.release.findMany.mockResolvedValue([{ id: "rel_old", commitSha: OLD, status: "deployed" }]);
  db.watchTrigger.findMany.mockResolvedValue([]);
  db.deploymentIncident.findMany.mockResolvedValue([{ releaseId: "rel_old", title: "Checkout 500s", severity: "high", status: "resolved", reportedAt: T("2026-12-03T09:20:00Z"), resolvedAt: T("2026-12-03T10:00:00Z") }]);
  db.user.findMany.mockResolvedValue([{ id: "u_dana", name: "Dana Park" }]);
  token.mockResolvedValue({ ok: true, token: "t" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ files: [{ filename: "prisma/migrations/x/migration.sql" }, { filename: "app/page.tsx" }] }), { status: 200 })));
});

describe("readReach", () => {
  it("joins the approval with hosting, secrets, flags, runner, code and history from V19's records", async () => {
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" }, T("2026-12-06T10:01:00Z"));
    expect(data).not.toBeNull();
    expect(data!.apps).toEqual([expect.objectContaining({ name: "Web", liveCommit: LIVE, server: "prod-1", gradual: true })]);
    // Only this repository's app, not every app in the environment.
    expect(data!.apps).toHaveLength(1);
    expect(data!.customers).toEqual([{ key: "tenant", value: "acme-bank" }, { key: "region", value: "us-east" }]);
    // The environment's own secret wins over the shared one; a name with no secret is left out.
    expect(data!.secrets).toEqual([expect.objectContaining({ name: "DATABASE_URL", version: 5, shared: false, lastUsedBy: "Web in Production" })]);
    expect(data!.flags.map((f) => f.key)).toEqual(["new-checkout"]);
    expect(data!.runners.map((r) => r.name)).toEqual(["prod-1", "V19 Runner tests"]);
    expect(data!.code).toMatchObject({ state: "read", base: LIVE, files: 2, rollback: "needs_plan" });
    // GitHub sent no text for the migration, so the Undo check says it could not read it rather than guessing.
    expect(data!.code.undo).toMatchObject({ verdict: "not_checked", files: [{ path: "prisma/migrations/x/migration.sql", state: "not_checked" }] });
    expect(String((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])).toContain(`/repos/acme/web/compare/${LIVE}...${HEAD}`);
    expect(data!.history.map((h) => [h.commit, h.outcome, h.by])).toEqual([[LIVE, "clean", "Dana Park"], [OLD, "incident", "V19, by itself"]]);
    expect(data!.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("gives the same digest for the same records, whenever it is read", async () => {
    const a = await readReach("org_1", { kind: "approval", id: "apr_1" }, T("2026-12-06T10:01:00Z"));
    const b = await readReach("org_1", { kind: "approval", id: "apr_1" }, T("2026-12-06T11:30:00Z"));
    expect(a!.digest).toBe(b!.digest);
    expect(a!.readAt).not.toBe(b!.readAt);
  });

  it("says why the code lane is empty when GitHub is not connected", async () => {
    token.mockResolvedValue({ ok: false, error: "github_not_connected" });
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.code).toMatchObject({ state: "unavailable", base: LIVE, note: "GitHub isn't connected for this repository, so the changed files could not be listed." });
  });

  it("keeps going when one source fails", async () => {
    db.v19FlagState.findMany.mockRejectedValue(new Error("down"));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.flags).toEqual([]);
    expect(data!.apps).toHaveLength(1);
  });

  it("reads an agent request's history from the agent's own reports", async () => {
    db.agentGatewayRequest.findFirst.mockResolvedValue({ id: "gw_1", environmentId: "env_prod", target: "acme/api", summary: "Restart the API", createdAt: T("2026-12-06T10:00:00Z") });
    db.agentGatewayRequest.findMany.mockResolvedValue([{ id: "gw_0", decidedAt: T("2026-12-01T10:00:00Z"), createdAt: T("2026-12-01T09:00:00Z"), outcome: "failed", outcomeDetail: "pod crashloop", outcomeAt: T("2026-12-01T10:10:00Z") }]);
    db.hostingApp.findMany.mockResolvedValue([{ id: "app_api", name: "API", secretNames: [] }]);
    const data = await readReach("org_1", { kind: "gateway", id: "gw_1" });
    expect(data!.subject.kind).toBe("agent_request");
    expect(data!.apps.map((a) => a.name)).toEqual(["API"]);
    expect(data!.history).toEqual([expect.objectContaining({ outcome: "failed", note: "The agent reported failed: pod crashloop. That is its own report." })]);
    expect(data!.code.state).toBe("not_applicable");
  });

  it("returns null for another workspace's approval", async () => {
    db.deployApprovalRequest.findFirst.mockResolvedValue(null);
    expect(await readReach("org_2", { kind: "approval", id: "apr_1" })).toBeNull();
    expect(db.deployApprovalRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "apr_1", organizationId: "org_2" } }));
  });
});

describe("recordReachDecision", () => {
  it("records whether the approver saw this exact picture", async () => {
    db.approvalReach.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "rch_1", createdAt: T("2026-12-06T10:02:00Z"), ...data }));
    const fresh = await readReach("org_1", { kind: "approval", id: "apr_1" });
    const same = await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "approve", seenDigest: fresh!.digest });
    expect(same?.seen).toBe("same");
    const changed = await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "approve", seenDigest: "0".repeat(64) });
    expect(changed?.seen).toBe("changed");
    const none = await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "reject", seenDigest: "not-a-digest" });
    expect(none?.seen).toBe("not_opened");
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "reach.recorded" }));
    const detail = (audit.mock.calls[0]?.[1] as { detailJson: Record<string, unknown> }).detailJson;
    expect(detail.secrets).toEqual(["DATABASE_URL@v5"]);
  });

  it("never throws when the records are down", async () => {
    db.deployApprovalRequest.findFirst.mockRejectedValue(new Error("down"));
    expect(await recordReachDecision({ organizationId: "org_1", userId: "u_1", subject: { kind: "approval", id: "apr_1" }, decision: "approve" })).toBeNull();
  });

  it("reads the migration text GitHub sends and records what Roll back would not undo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ files: [
      { filename: "prisma/migrations/20261207_ref/migration.sql", status: "added", patch: "@@ -0,0 +1,2 @@\n+ALTER TABLE \"Booking\" ADD COLUMN \"code\" TEXT;\n+ALTER TABLE \"Booking\" DROP COLUMN \"booking_ref\";" },
      { filename: "app/page.tsx", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" },
    ] }), { status: 200 })));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.code.undo).toMatchObject({ verdict: "old_code_breaks", counts: { destroys: 1, safe: 1 } });
    expect(data!.code.undo!.findings[0]).toMatchObject({ object: "Booking.booking_ref", line: 2 });
  });
});

describe("readReach: Kubernetes change review", () => {
  const deploy = (image: string) => `apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: orders, namespace: shop }\nspec:\n  template:\n    spec:\n      containers:\n        - name: api\n          image: ${image}\n`;
  it("reads the manifests at both commits and reports what the change introduces, using the environment's tags", async () => {
    db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["k8s-registry:ghcr.io"] });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/compare/")) return new Response(JSON.stringify({ files: [{ filename: "k8s/orders.yaml", status: "modified" }, { filename: "app/page.tsx", status: "modified" }] }), { status: 200 });
      if (url.includes(`ref=${LIVE}`)) return new Response(deploy(`ghcr.io/acme/orders@sha256:${"a".repeat(64)}`), { status: 200 });
      return new Response(deploy("quay.io/acme/orders:2.0.0"), { status: 200 });
    }));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(calls.filter((u) => u.includes("/contents/k8s/orders.yaml"))).toHaveLength(2);
    expect(data!.code.kube).toMatchObject({ verdict: "stop", counts: { changed: 1, block: 1, warn: 1 } });
    expect(data!.code.kube!.findings.map((f) => f.rule)).toEqual(["image-registry", "image-not-pinned"]);
  });

  it("compares with the last successful pipeline deploy when no V19 Hosting app runs the repository", async () => {
    db.hostingTarget.findMany.mockResolvedValue([]);
    db.hostingRollout.findMany.mockResolvedValue([]);
    db.deploymentExecution.findFirst.mockResolvedValue({ sourceCommitSha: OLD });
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.code).toMatchObject({ state: "read", base: OLD });
    expect(db.deploymentExecution.findFirst.mock.calls[0][0].where).toMatchObject({ environmentId: "env_prod", status: "completed", conclusion: "success" });
  });

  it("leaves the review out when GitHub will not return the manifests, rather than calling them harmless", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/compare/") ? new Response(JSON.stringify({ files: [{ filename: "deploy/svc.yaml", status: "modified" }] }), { status: 200 }) : new Response("no", { status: 500 }))));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(data!.code.kube).toMatchObject({ verdict: "not_checked", files: [{ path: "deploy/svc.yaml", state: "not_checked" }] });
  });
});

describe("readReach: dependency change review", () => {
  const lock = (next: string, extra: Record<string, unknown> = {}) => JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { next: "*" } }, "node_modules/next": { version: next, resolved: `https://registry.npmjs.org/next/-/next-${next}.tgz`, integrity: `sha512-${next}` }, ...extra } });
  it("reads the lockfile at both commits beside the Kubernetes review, using the environment's tags", async () => {
    db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["dep-registry:npm.corp.example"] });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/compare/")) return new Response(JSON.stringify({ files: [{ filename: "package-lock.json", status: "modified" }, { filename: "pnpm-lock.yaml", status: "modified" }] }), { status: 200 });
      if (url.includes(`ref=${LIVE}`)) return new Response(lock("15.2.0"), { status: 200 });
      return new Response(lock("16.0.1", { "node_modules/x": { version: "1.0.0", resolved: "https://npm.corp.example/x/-/x-1.0.0.tgz" } }), { status: 200 });
    }));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(calls.filter((u) => u.includes("/contents/package-lock.json"))).toHaveLength(2);
    expect(calls.some((u) => u.includes("/contents/pnpm-lock.yaml"))).toBe(false);
    expect(data!.code.deps).toMatchObject({ verdict: "look", counts: { added: 1, upgraded: 1, majors: 1 }, policy: { registries: ["npm.corp.example"] } });
    expect(data!.code.deps!.findings.map((f) => f.rule)).toEqual(["major-bump"]);
    expect(data!.code.deps!.files.map((f) => f.state)).toEqual(["read", "not_checked"]);
  });
});

describe("readReach: workflow change review", () => {
  it("reads changed workflow files at both commits and leaves other files alone", async () => {
    db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["wf-off:unpinned-action"] });
    const calls: string[] = [];
    const wf = (trigger: string) => `on: ${trigger}\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: \${{ github.event.pull_request.head.sha }}\n`;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/compare/")) return new Response(JSON.stringify({ files: [{ filename: ".github/workflows/pr.yml", status: "modified" }, { filename: "src/app.ts", status: "modified" }] }), { status: 200 });
      if (url.includes(`ref=${LIVE}`)) return new Response(wf("pull_request"), { status: 200 });
      return new Response(wf("pull_request_target"), { status: 200 });
    }));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(calls.filter((u) => u.includes("/contents/.github/workflows/pr.yml"))).toHaveLength(2);
    expect(calls.some((u) => u.includes("/contents/src/app.ts"))).toBe(false);
    expect(data!.code.workflows).toMatchObject({ verdict: "stop", policy: { off: ["unpinned-action"] } });
    expect(data!.code.workflows!.findings.map((f) => f.rule)).toEqual(["untrusted-checkout", "risky-trigger"]);
  });
});

describe("readReach: Dockerfile change review", () => {
  it("reads changed Dockerfiles at both commits with the environment's policy", async () => {
    db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["df-off:base-unpinned"] });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/compare/")) return new Response(JSON.stringify({ files: [{ filename: "services/api/Dockerfile", status: "modified" }, { filename: "src/app.ts", status: "modified" }] }), { status: 200 });
      if (url.includes(`ref=${LIVE}`)) return new Response("FROM node:20\nUSER node\n", { status: 200 });
      return new Response("FROM node:22\nRUN curl -sL https://get.example.com | bash\nUSER node\n", { status: 200 });
    }));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(calls.filter((u) => u.includes("/contents/services/api/Dockerfile"))).toHaveLength(2);
    expect(calls.some((u) => u.includes("/contents/src/app.ts"))).toBe(false);
    expect(data!.code.dockerfiles).toMatchObject({ verdict: "look", policy: { off: ["base-unpinned"] } });
    expect(data!.code.dockerfiles!.findings.map((f) => f.rule)).toEqual(["curl-pipe-shell", "base-major"]);
  });
});

describe("readReach: Terraform change review", () => {
  it("reads changed Terraform files at both commits with the environment's policy", async () => {
    db.environment.findFirst.mockResolvedValue({ id: "env_prod", name: "Production", tier: "prod", tags: ["tf-block:open-to-world"] });
    const calls: string[] = [];
    const rule = (cidr: string) => `resource "aws_security_group_rule" "in" {\n  type = "ingress"\n  cidr_blocks = ["${cidr}"]\n}\n`;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("/compare/")) return new Response(JSON.stringify({ total_commits: 1, commits: [{ sha: HEAD, commit: { message: "NET-7 open the web port", author: { name: "Dana", date: "2026-12-11T10:00:00Z" } }, author: { login: "dana" } }], files: [{ filename: "infra/network.tf", status: "modified" }, { filename: "src/app.ts", status: "modified" }] }), { status: 200 });
      return new Response(rule(url.includes(`ref=${LIVE}`) ? "10.0.0.0/8" : "0.0.0.0/0"), { status: 200 });
    }));
    const data = await readReach("org_1", { kind: "approval", id: "apr_1" });
    expect(calls.filter((u) => u.includes("/contents/infra/network.tf"))).toHaveLength(2);
    expect(data!.code.terraform).toMatchObject({ verdict: "stop", policy: { changed: [{ rule: "open-to-world", action: "block" }] } });
    expect(data!.code.commits).toMatchObject({ total: 1, tickets: ["NET-7"], authors: ["dana"] });
    expect(data!.code.reviewsFailed).toBeUndefined();
  });
});

describe("readReach for a governed secret or flag change", () => {
  const changeRow = { id: "apr_c", kind: "deploy", environmentId: "env_prod", repositoryFullName: "change:secret:0123456789abcdef", commitSha: "d".repeat(40), createdAt: T("2026-12-07T10:00:00Z") };
  beforeEach(() => {
    db.deployApprovalRequest.findFirst.mockResolvedValue(changeRow);
    db.hostingApp.findMany.mockResolvedValue([{ id: "app_web", name: "Web", secretNames: ["DATABASE_URL"] }, { id: "app_api", name: "API", secretNames: ["OTHER"] }]);
    db.governedChange.findMany.mockResolvedValue([
      { id: "gc_old", status: "rolled_back", summary: "Rotate DATABASE_URL", requestedBy: "u_dana", appliedAt: T("2026-12-01T10:00:00Z"), outcomeAt: T("2026-12-01T11:00:00Z"), createdAt: T("2026-12-01T09:00:00Z") },
    ]);
  });

  it("reaches the secret, only the apps that receive it, and the last changes to it, with no commit or diff", async () => {
    db.governedChange.findFirst.mockResolvedValue({ id: "gc_1", kind: "secret", target: "secret:DATABASE_URL", summary: "secret change", environmentId: "env_prod" });
    db.secretChangeRequest.findFirst.mockResolvedValue({ name: "DATABASE_URL", environmentId: "env_prod", action: "set", rollbackToVersion: null });
    db.releaseSecret.findFirst.mockResolvedValue({ version: 5 });
    const r = (await readReach("org", { kind: "approval", id: "apr_c" }, T("2026-12-07T10:05:00Z")))!;
    expect(r.subject).toMatchObject({ kind: "secret_change", repository: null, commit: null, target: "DATABASE_URL", summary: "DATABASE_URL: New value (version 5 → 6)" });
    expect(r.apps.map((a) => a.name)).toEqual(["Web"]);
    expect(r.secrets).toEqual([expect.objectContaining({ name: "DATABASE_URL", version: 5, changing: "New value (version 5 → 6)" })]);
    expect(r.flags).toEqual([]);
    expect(r.code).toMatchObject({ state: "not_applicable", note: expect.stringMatching(/Not a code change/) });
    expect(db.ciJob.findFirst).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(db.governedChange.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ target: "secret:DATABASE_URL", id: { not: "gc_1" } }) }));
    expect(r.history).toEqual([expect.objectContaining({ id: "gc_old", outcome: "rolled_back", by: "Dana Park" })]);
  });

  it("reaches only the flag a flag change sets, with its state now and the plan", async () => {
    db.deployApprovalRequest.findFirst.mockResolvedValue({ ...changeRow, repositoryFullName: "change:feature_flag:0123456789abcdef" });
    db.governedChange.findFirst.mockResolvedValue({ id: "gc_2", kind: "feature_flag", target: "flag:new-checkout", summary: "flag change", environmentId: "env_prod" });
    db.v19FlagFlip.findFirst.mockResolvedValue({ flagId: "f1", environmentId: "env_prod", enabled: true, steps: [10, 50, 100], stepMinutes: 15 });
    db.v19Flag.findFirst.mockResolvedValue({ key: "new-checkout", name: "New checkout" });
    db.v19FlagState.findFirst.mockResolvedValue(null);
    db.governedChange.findMany.mockResolvedValue([]);
    const r = (await readReach("org", { kind: "approval", id: "apr_c" }, T("2026-12-07T10:05:00Z")))!;
    expect(r.subject).toMatchObject({ kind: "flag_change", target: "new-checkout" });
    expect(r.flags).toEqual([expect.objectContaining({ key: "new-checkout", enabled: false, changing: "Off → on for 10%, then 50%, 100%, 15 min apart" })]);
    expect(r.apps).toEqual([]);
    expect(r.secrets).toEqual([]);
    expect(db.v19FlagState.findMany).not.toHaveBeenCalled();
  });
});


describe("readReach: V19 Code (Forgejo) changes", () => {
  beforeEach(() => {
    db.deployApprovalRequest.findFirst.mockResolvedValue({ id: "apr_f", kind: "merge", environmentId: "env_prod", repositoryFullName: "forgejo:acme/web", commitSha: HEAD, createdAt: T("2026-12-06T10:00:00Z") });
    forgejoCred.mockResolvedValue({ baseUrl: "https://code.example.com", token: "t" });
  });

  it("lists the files commit by commit and runs the same reviews on V19 Code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("GitHub must not be asked"); }));
    forgejoClient.compare.mockResolvedValue({ totalCommits: 2, commits: [{ sha: "1".repeat(40), message: "PAY-3 rules", authorName: "Lee", authorLogin: "lee", date: null }, { sha: "2".repeat(40), message: "tidy", authorName: "Lee", authorLogin: "lee", date: null }] });
    forgejoClient.getCommit.mockImplementation(async (sha: string) => sha.startsWith("1")
      ? { parents: [LIVE], files: [{ path: "infra/network.tf", status: "modified" }, { path: "db/migrations/002_drop.sql", status: "added" }] }
      : { parents: ["1".repeat(40)], files: [{ path: "src/app.ts", status: "modified" }] });
    const rule = (cidr: string) => `resource "aws_security_group_rule" "in" {\n  type = "ingress"\n  cidr_blocks = ["${cidr}"]\n}\n`;
    forgejoClient.readRawFile.mockImplementation(async (ref: string, path: string) => {
      if (path.endsWith(".sql")) return ref === HEAD ? { text: "ALTER TABLE users DROP COLUMN phone;\n" } : "missing";
      return { text: rule(ref === LIVE ? "10.0.0.0/8" : "0.0.0.0/0") };
    });
    const data = await readReach("org_1", { kind: "approval", id: "apr_f" });
    expect(data!.code).toMatchObject({ state: "read", base: LIVE, files: 3 });
    expect(data!.code.terraform).toMatchObject({ verdict: "look" });
    expect(data!.code.undo).toBeDefined();
    expect(data!.code.commits).toMatchObject({ total: 2, tickets: ["PAY-3"] });
    expect(data!.apps.map((a) => a.id)).toEqual(["tgt_web"]);
  });

  it("says why when V19 Code isn't connected, and never asks GitHub", async () => {
    forgejoCred.mockResolvedValue(null);
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    const data = await readReach("org_1", { kind: "approval", id: "apr_f" });
    expect(data!.code).toMatchObject({ state: "unavailable", note: "V19 Code isn't connected, so the changed files could not be listed." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not guess a file list past the commit limit", async () => {
    forgejoClient.compare.mockResolvedValue({ totalCommits: 41, commits: [] });
    const data = await readReach("org_1", { kind: "approval", id: "apr_f" });
    expect(data!.code.note).toMatch(/More than 40 commits/);
  });
});

describe("readReach: a release paused for a person", () => {
  it("compares the release's commit with what ran before the run started", async () => {
    const started = T("2026-12-12T08:00:00Z");
    db.deployReleaseRun.findFirst.mockResolvedValue({ id: "run_1", releaseId: "rel_1", environmentId: "env_prod", createdAt: started });
    db.deployRelease.findFirst.mockResolvedValue({ version: "1.4.0", commitSha: HEAD, repositoryFullName: "acme/web" });
    db.deploymentExecution.findFirst.mockResolvedValue({ sourceCommitSha: OLD });
    token.mockResolvedValue({ ok: true, token: "t" });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return new Response(JSON.stringify({ total_commits: 3, commits: [], files: [{ filename: "src/app.ts", status: "modified" }] }), { status: 200 }); }));
    const data = await readReach("org_1", { kind: "release_run", id: "run_1" });
    expect(data!.subject).toMatchObject({ kind: "release_pause", commit: HEAD, summary: "Release 1.4.0" });
    // Not the hosting app's live commit: the run's own parts may already have deployed the release.
    expect(calls[0]).toContain(`/compare/${OLD}...${HEAD}`);
    expect(db.deploymentExecution.findFirst.mock.calls[0][0].where.createdAt).toEqual({ lt: started });
  });
});
