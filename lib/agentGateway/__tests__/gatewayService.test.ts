import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ pendingCount: vi.fn(async () => 0), create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), keyFind: vi.fn(), audit: vi.fn(), envs: vi.fn(async () => [] as unknown[]), envFind: vi.fn(async () => null as unknown), group: vi.fn(async () => null as unknown), level: vi.fn(async () => 0), admins: vi.fn(async () => 2), changed: vi.fn(async () => 0), removed: vi.fn(async () => 0), autopilot: vi.fn(async () => null as unknown) }));
vi.mock("@/lib/db", () => ({ prisma: { agentGatewayRequest: { count: db.pendingCount, create: db.create, findFirst: db.findFirst, findMany: db.findMany, updateMany: db.updateMany }, apiKey: { findFirst: db.keyFind }, orgMembership: { count: (args: { where: { updatedAt?: unknown } }) => (args.where.updatedAt ? db.changed() : db.admins()) }, secureAuditRecord: { count: db.removed }, environment: { findMany: db.envs, findFirst: db.envFind }, approverGroup: { findFirst: db.group }, workspaceReleaseAutopilot: { findUnique: db.autopilot } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: db.audit }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: db.level }));
const hooks = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: hooks.dispatch }));
const guard = vi.hoisted(() => ({ report: vi.fn(async () => null as unknown) }));
vi.mock("@/lib/guard/guardServer", () => ({ guardReport: guard.report }));
import { createGatewayRequest, decideGatewayRequest, getGatewayRequest, recordGatewayOutcome } from "../gatewayService";

const caller = { organizationId: "org", apiKeyId: "key" };
const NOW = new Date("2026-11-09T00:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({ id: "r1", organizationId: "org", apiKeyId: "key", agentName: "cursor", actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship v2", riskLevel: "high", policyDecision: "require_approval", policyReasons: [], actionDigest: "d", status: "pending", decidedByUserId: null, decidedAt: null, decisionNote: null, outcome: null, outcomeDetail: null, outcomeAt: null, expiresAt: new Date(NOW.getTime() + 3600_000), createdAt: NOW, updatedAt: NOW, ...over });

beforeEach(() => { vi.clearAllMocks(); db.create.mockImplementation(async ({ data }) => ({ ...row(), ...data, id: "r1" })); db.updateMany.mockResolvedValue({ count: 1 }); });

describe("agent gateway service", () => {
  it("stores the kernel decision; allow is approved at once and deny is rejected", async () => {
    const allowed = await createGatewayRequest(caller, { actionKind: "read", environment: "development", target: "acme/web", summary: "Look" }, NOW);
    expect(allowed.ok && allowed.request).toMatchObject({ status: "approved", mayProceed: true, reason: "allowed_by_policy" });
    const denied = await createGatewayRequest(caller, { actionKind: "secret_access", environment: "production", target: "vault", summary: "Read" }, NOW);
    expect(denied.ok && denied.request).toMatchObject({ status: "rejected", mayProceed: false, reason: "denied_by_policy" });
    const pending = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship" }, NOW);
    expect(pending.ok && pending.request).toMatchObject({ status: "pending", mayProceed: false });
    expect(db.create.mock.calls[2][0].data).toMatchObject({ organizationId: "org", apiKeyId: "key", actionDigest: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("attaches a change passport with the reported model and tools and the key's creator as owner", async () => {
    db.keyFind.mockResolvedValueOnce({ createdBy: "owner-1" });
    const r = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship", agentName: "claude-code", model: "claude-opus", tools: ["git", "bash"] }, NOW);
    const data = db.create.mock.calls[0][0].data;
    expect(data.passport).toMatchObject({ origin: "external_agent", agent: "claude-code", model: "claude-opus", tools: ["git", "bash"], ownerUserId: "owner-1" });
    expect(data).not.toHaveProperty("agentModel");
    expect(r.ok && r.request.passport).toMatchObject({ agent: "claude-code", model: "claude-opus" });
    const withoutModel = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship", agentName: "claude-code", model: "x", tools: ["git"] }, NOW);
    expect(withoutModel.ok && withoutModel.request.actionDigest).toBe(r.ok && r.request.actionDigest); // passport facts never change the approval digest
    expect(await createGatewayRequest(caller, { actionKind: "read", target: "x", summary: "y", tools: "git" }, NOW)).toEqual({ ok: false, error: "invalid_tools" });
  });

  it("lets the reviewed release autopilot allow a contained staging deploy, and fails closed on read errors", async () => {
    const ship = { actionKind: "deploy", environment: "staging", target: "acme/web", summary: "Ship", changedFiles: ["src/app/page.tsx"] };
    db.autopilot.mockResolvedValueOnce({ deployEnvironments: ["staging"], maxFiles: 5 });
    const allowed = await createGatewayRequest(caller, ship, NOW);
    expect(allowed.ok && allowed.request).toMatchObject({ status: "approved", policyDecision: "allow", mayProceed: true });
    expect(db.create.mock.calls[0][0].data.policyReasons.at(-1)).toMatch(/release autopilot/);
    expect(db.create.mock.calls[0][0].data.reviewTriage).toMatchObject({ lane: "auto" });
    db.autopilot.mockRejectedValueOnce(new Error("db"));
    const pending = await createGatewayRequest(caller, ship, NOW);
    expect(pending.ok && pending.request).toMatchObject({ status: "pending", mayProceed: false });
    db.autopilot.mockResolvedValueOnce({ deployEnvironments: ["staging"], maxFiles: 5 });
    const prod = await createGatewayRequest(caller, { ...ship, environment: "production" }, NOW);
    expect(prod.ok && prod.request).toMatchObject({ status: "pending" });
  });

  it("denies an agent's production deploy while a production environment is frozen", async () => {
    db.envs.mockResolvedValueOnce([{ name: "Production", changeWindowRuleJson: { freezes: [{ startUtc: "2026-11-01T00:00:00Z", endUtc: "2026-12-01T00:00:00Z", reason: "Peak season" }] } }]);
    const r = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship" }, NOW);
    expect(r.ok && r.request).toMatchObject({ status: "rejected", mayProceed: false, policyDecision: "deny" });
    expect(db.create.mock.calls[0][0].data.policyReasons.at(-1)).toMatch(/Production is frozen \(Peak season\)/);
    db.envs.mockResolvedValueOnce([{ name: "Production", changeWindowRuleJson: { freezes: [{ startUtc: "2026-11-01T00:00:00Z", endUtc: "2026-12-01T00:00:00Z", reason: "Peak season" }] } }]);
    const read = await createGatewayRequest(caller, { actionKind: "read", environment: "production", target: "acme/web", summary: "Look" }, NOW);
    expect(read.ok && read.request.policyDecision).not.toBe("deny");
  });

  it("scopes reads to the calling workspace and key", async () => {
    db.findFirst.mockResolvedValue(null);
    expect(await getGatewayRequest(caller, "r1")).toBeNull();
    expect(db.findFirst).toHaveBeenCalledWith({ where: { id: "r1", organizationId: "org", apiKeyId: "key" } });
  });

  it("accepts an outcome once, only for approved requests", async () => {
    db.findFirst.mockResolvedValueOnce(row({ status: "pending" }));
    expect(await recordGatewayOutcome(caller, "r1", { outcome: "succeeded" })).toMatchObject({ ok: false, error: "not_reportable" });
    db.findFirst.mockResolvedValueOnce(row({ status: "approved" })).mockResolvedValueOnce(row({ status: "completed", outcome: "succeeded" }));
    expect(await recordGatewayOutcome(caller, "r1", { outcome: "succeeded" })).toMatchObject({ ok: true });
    expect(await recordGatewayOutcome(caller, "r1", { outcome: "yay" })).toMatchObject({ ok: false, error: "invalid_outcome" });
  });

  it("forbids self-approval by the key's creator and fails closed without an email", async () => {
    db.findFirst.mockResolvedValue(row()); db.keyFind.mockResolvedValue({ createdBy: "Owner@Acme.com" });
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u", userEmail: "owner@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ ok: false, error: "self_approval_forbidden" });
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u", userEmail: null, id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ ok: false, error: "approver_identity_unverified" });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("lets a workspace's only owner or admin decide their own key's request, and records that", async () => {
    db.admins.mockResolvedValueOnce(1);
    db.findFirst.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ status: "approved", decidedByUserId: "u" }));
    db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com" });
    db.updateMany.mockResolvedValueOnce({ count: 1 });
    const r = await decideGatewayRequest({ organizationId: "org", userId: "u", userEmail: "owner@acme.com", id: "r1", decision: "approve", note: "ship it" }, NOW);
    expect(r).toMatchObject({ ok: true });
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ decisionNote: expect.stringMatching(/^\[Decided by the key's creator, the workspace's only owner or admin\] ship it$/) }) }));
    expect(db.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ summary: expect.stringContaining("only owner or admin") }));
  });

  it("refuses the sole-admin exception right after the team changed (demote, then self-approve)", async () => {
    db.findFirst.mockResolvedValue(row()); db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com" });
    db.admins.mockResolvedValueOnce(1); db.changed.mockResolvedValueOnce(1);
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u", userEmail: "owner@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ ok: false, error: "self_approval_team_recently_changed" });
    db.admins.mockResolvedValueOnce(1); db.removed.mockResolvedValueOnce(1);
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u", userEmail: "owner@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ ok: false, error: "self_approval_team_recently_changed" });
    expect(db.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "agent_gateway.self_approval_refused" }));
  });

  it("lets another admin approve a pending, unexpired request bound to its digest", async () => {
    db.findFirst.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ status: "approved", decidedByUserId: "u2" }));
    db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com" });
    const r = await decideGatewayRequest({ organizationId: "org", userId: "u2", userEmail: "reviewer@acme.com", id: "r1", decision: "approve", note: "ok, reviewed" }, NOW);
    expect(r).toMatchObject({ ok: true, request: { status: "approved", mayProceed: true } });
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "r1", organizationId: "org", status: "pending", actionDigest: "d", expiresAt: { gt: NOW } } }));
  });

  it("triages on arrival and needs two different admins for a two-person lane", async () => {
    db.findFirst.mockResolvedValueOnce(null);
    const created = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship", changedFiles: ["prisma/migrations/1/migration.sql"] }, NOW);
    expect(db.create.mock.calls[0][0].data.reviewTriage).toMatchObject({ lane: "two_person", approvalsRequired: 2 });
    expect(created.ok && created.request.triage).toMatchObject({ lane: "two_person" });
    const triage = { lane: "two_person", approvalsRequired: 2, reason: "x" };
    db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com" });
    db.findFirst.mockResolvedValueOnce(row({ reviewTriage: triage, firstApproverUserId: null })).mockResolvedValueOnce(row({ reviewTriage: triage, firstApproverUserId: "u2" }));
    const first = await decideGatewayRequest({ organizationId: "org", userId: "u2", userEmail: "a@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW);
    expect(first).toMatchObject({ ok: true, request: { status: "pending", mayProceed: false, awaitingSecondApprover: true } });
    expect(db.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { firstApproverUserId: "u2", firstApprovedAt: NOW } }));
    db.findFirst.mockResolvedValueOnce(row({ reviewTriage: triage, firstApproverUserId: "u2" }));
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u2", userEmail: "a@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ ok: false, error: "second_approver_must_differ" });
    db.findFirst.mockResolvedValueOnce(row({ reviewTriage: triage, firstApproverUserId: "u2" })).mockResolvedValueOnce(row({ status: "approved", reviewTriage: triage, firstApproverUserId: "u2", decidedByUserId: "u3" }));
    const second = await decideGatewayRequest({ organizationId: "org", userId: "u3", userEmail: "b@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW);
    expect(second).toMatchObject({ ok: true, request: { status: "approved", mayProceed: true } });
    expect(db.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ firstApproverUserId: "u2" }), data: expect.objectContaining({ status: "approved", decidedByUserId: "u3" }) }));
  });

  it("refuses expired, settled or non-approval requests", async () => {
    db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com" });
    db.findFirst.mockResolvedValueOnce(row({ expiresAt: new Date(NOW.getTime() - 1) }));
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u2", userEmail: "r@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ error: "expired" });
    db.findFirst.mockResolvedValueOnce(row({ status: "approved" }));
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u2", userEmail: "r@acme.com", id: "r1", decision: "approve", note: "Reviewed the change" }, NOW)).toMatchObject({ error: "not_pending" });
    expect(await decideGatewayRequest({ organizationId: "org", userId: "u2", userEmail: "r@acme.com", id: "r1", decision: "maybe" }, NOW)).toMatchObject({ error: "invalid_decision" });
  });
});


describe("agent gateway webhooks", () => {
  it("notifies approvers only for pending requests, and a webhook failure never blocks the request", async () => {
    hooks.dispatch.mockRejectedValue(new Error("endpoint down"));
    db.findFirst.mockResolvedValueOnce(null);
    const pending = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship" }, NOW);
    expect(pending.ok).toBe(true);
    expect(hooks.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "agent_gateway.request_pending", organizationId: "org" }));
    hooks.dispatch.mockClear();
    await createGatewayRequest(caller, { actionKind: "read", environment: "development", target: "acme/web", summary: "Look" }, NOW);
    expect(hooks.dispatch).not.toHaveBeenCalled();
  });

  it("round 21: the named environment's approver group and level apply; a reason is required; a revoked key's request can't be approved", async () => {
    db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com", revokedAt: null });
    db.envFind.mockResolvedValue({ approverGroupId: "phi-cab" });
    db.group.mockResolvedValue({ memberUserIds: ["sec"] });
    db.findFirst.mockResolvedValue(row({ environmentId: "prod-phi" }));
    expect(await decideGatewayRequest({ organizationId: "org", userId: "owner2", userEmail: "o2@acme.com", id: "r1", decision: "approve", note: "Looks fine" }, NOW)).toMatchObject({ ok: false, error: "not_in_approver_group" });
    expect(await decideGatewayRequest({ organizationId: "org", userId: "sec", userEmail: "sec@acme.com", id: "r1", decision: "approve" }, NOW)).toMatchObject({ ok: false, error: "approval_reason_required" });
    db.level.mockResolvedValueOnce(3);
    expect(await decideGatewayRequest({ organizationId: "org", userId: "sec", userEmail: "sec@acme.com", id: "r1", decision: "approve", note: "Looks fine" }, NOW)).toMatchObject({ ok: false, error: "approval_level_needs_governed_change" });
    db.level.mockResolvedValueOnce(2);
    expect(await decideGatewayRequest({ organizationId: "org", userId: "sec", userEmail: "sec@acme.com", id: "r1", decision: "approve", note: "Looks fine" }, NOW)).toMatchObject({ ok: true, request: { awaitingSecondApprover: false } });
    expect(db.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { firstApproverUserId: "sec", firstApprovedAt: NOW } }));
    db.keyFind.mockResolvedValue({ createdBy: "owner@acme.com", revokedAt: NOW });
    expect(await decideGatewayRequest({ organizationId: "org", userId: "sec", userEmail: "sec@acme.com", id: "r1", decision: "approve", note: "Looks fine" }, NOW)).toMatchObject({ ok: false, error: "agent_key_revoked" });
    db.envFind.mockResolvedValue(null); db.group.mockResolvedValue(null); db.findFirst.mockReset();
  });

  it("round 21: an approval stops letting the agent proceed while a freeze is in force", async () => {
    const t = Date.now();
    db.findFirst.mockResolvedValueOnce(row({ status: "approved", environmentId: "prod-phi", actionKind: "flag_change", expiresAt: new Date(t + 3_600_000) }));
    db.envFind.mockResolvedValueOnce({ name: "prod-phi", changeWindowRuleJson: { weekdays: ["Mon"], utcWindows: [], freezes: [{ startUtc: new Date(t - 60_000).toISOString(), endUtc: new Date(t + 3_600_000).toISOString(), reason: "Incident" }] } });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "deployment_freeze_active" });
  });

  it("production guard round 3: an approved deploy into a guarded production environment waits while it is unhealthy", async () => {
    const t = Date.now();
    const approved = (note: string | null = null) => row({ status: "approved", environmentId: "env-prod", decisionNote: note, expiresAt: new Date(t + 3_600_000) });
    const guarded = { id: "env-prod", organizationId: "org", slug: "prod", name: "Production", tier: "prod", tags: ["guard:strict"], changeWindowRuleJson: null };
    const rule = (r: string, status: string) => ({ rule: r, status, why: `${r} ${status}`, fix: null });
    const fire = { verdict: "blocked", rules: [rule("watched", "met"), rule("proven_below", "not_applicable"), rule("no_fire", "broken"), rule("someone_on_call", "met")] };

    db.findFirst.mockResolvedValueOnce(approved()); db.envFind.mockResolvedValue(guarded); guard.report.mockResolvedValueOnce(fire);
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "production_guard_holds", guard: { message: expect.stringMatching(/waits until production is healthy/) } });
    expect(guard.report).toHaveBeenCalledWith(expect.objectContaining({ id: "env-prod", tags: ["guard:strict"] }), null, expect.any(Date));

    // The approver's note saying what it fixes lets a fix out (fix forward).
    db.findFirst.mockResolvedValueOnce(approved("Fixes the checkout 500s from release 41")); guard.report.mockResolvedValueOnce(fire);
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true, guardFixForward: true });

    // Watch or on-call missing: refused, not held.
    db.findFirst.mockResolvedValueOnce(approved("Fixes the checkout 500s from release 41")); guard.report.mockResolvedValueOnce({ verdict: "blocked", rules: [rule("watched", "broken"), rule("no_fire", "met")] });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "production_guard_refuses" });

    // V19 can't build the report: unknown holds.
    db.findFirst.mockResolvedValueOnce(approved()); guard.report.mockRejectedValueOnce(new Error("db"));
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "production_guard_holds" });

    // Healthy: goes ahead. Not guarded: the guard is never read.
    db.findFirst.mockResolvedValueOnce(approved()); guard.report.mockResolvedValueOnce({ verdict: "clear", rules: [rule("watched", "met"), rule("no_fire", "met"), rule("someone_on_call", "met")] });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true });
    guard.report.mockClear();
    db.findFirst.mockResolvedValueOnce(approved()); db.envFind.mockResolvedValue({ ...guarded, tags: [] });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true });
    expect(guard.report).not.toHaveBeenCalled();
    db.envFind.mockResolvedValue(null);
  });
});

describe("customer round 24: approval flooding", () => {
  it("returns the request already waiting for the same action instead of paging approvers again", async () => {
    db.findFirst.mockResolvedValueOnce(row({ id: "r-existing" }));
    db.create.mockClear();
    const again = await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship" }, NOW);
    expect(again).toMatchObject({ ok: true, request: { id: "r-existing" } });
    expect(db.create).not.toHaveBeenCalled();
  });
  it("refuses a 21st waiting request from one key, and fails closed when the count can't be read", async () => {
    db.findFirst.mockResolvedValueOnce(null);
    db.pendingCount.mockResolvedValueOnce(20);
    db.create.mockClear();
    expect(await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship" }, NOW)).toEqual({ ok: false, error: "too_many_pending_requests" });
    db.findFirst.mockResolvedValueOnce(null);
    db.pendingCount.mockRejectedValueOnce(new Error("db down"));
    expect(await createGatewayRequest(caller, { actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship" }, NOW)).toEqual({ ok: false, error: "too_many_pending_requests" });
    expect(db.create).not.toHaveBeenCalled();
  });
});
