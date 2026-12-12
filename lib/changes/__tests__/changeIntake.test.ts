// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  env: { id: "env1", slug: "production", tier: "prod", tags: [] as string[], changeWindowRuleJson: null as unknown, changeTicketRule: null },
  prior: [] as Array<Record<string, unknown>>,
  applied: [] as Array<{ contentHash: string }>,
  rows: new Map<string, Record<string, unknown>>(),
  approvalCreate: vi.fn(async () => ({ id: "apr1" })),
  usable: vi.fn(async (): Promise<{ id: string } | null> => null),
  required: vi.fn(async () => 0),
  markUsed: vi.fn(async (_id: string, _execution: string | null) => true),
  release: vi.fn(async (_id: string) => undefined),
  bypass: vi.fn(async (): Promise<{ ok: true; approvalId: string | null; soleAdmin: boolean } | { ok: false; error: "bypass_second_person_required" }> => ({ ok: false, error: "bypass_second_person_required" })),
  ticket: vi.fn(async () => ({ ok: true, ticketKey: null })),
  webhook: vi.fn(async () => undefined),
  audit: vi.fn(async () => true),
  member: vi.fn(async (): Promise<{ userId: string; role: string } | null> => ({ userId: "user-owner", role: "operator" })),
  contracts: [] as Array<Record<string, unknown>>,
  email: vi.fn(async () => undefined),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/releaseops/releaseEmailNotificationsServer", () => ({ emailApprovalRequest: m.email }));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: vi.fn(async () => m.env) },
  apiKey: { findFirst: vi.fn(async () => ({ createdBy: "Owner@Example.test" })) },
  user: { findFirst: vi.fn(async () => ({ id: "user-owner" })) },
  orgMembership: { findFirst: m.member },
  deploymentIncident: { count: vi.fn(async () => 0) },
  configContract: { findMany: vi.fn(async () => m.contracts) },
  governedChange: {
    findMany: vi.fn(async ({ where }: { where: { status?: string } }) => (where.status === "applied" ? m.applied : m.prior)),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `c${m.rows.size + 1}`, ...data }; m.rows.set(row.id, row); return row; }),
    update: vi.fn(async () => ({})),
    findFirst: vi.fn(async ({ where }: { where: { id: string } }) => m.rows.get(where.id) ?? null),
    updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: string }; data: Record<string, unknown> }) => { const r = m.rows.get(where.id); if (!r || r.status !== where.status) return { count: 0 }; Object.assign(r, data); return { count: 1 }; }),
  },
  deployApprovalRequest: { create: m.approvalCreate },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/releaseops/archivedTenant", () => ({ archivedTenantOf: vi.fn(async () => null) }));
vi.mock("@/lib/releaseops/changeTicketStore", () => ({ changeTicketGate: m.ticket }));
vi.mock("@/lib/releaseops/stabilityWarning", () => ({ readStabilityWarning: vi.fn(async () => ({ level: "steady" })) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ APPROVAL_VALID_HOURS: 24, approverGroupFor: vi.fn(async () => null), bypassAgreement: m.bypass, findUsableApproval: m.usable, markApprovalUsed: m.markUsed, releaseUnboundApprovalClaim: m.release, requiredApprovalsFor: m.required }));

import { createHash } from "node:crypto";
import { approvalSubject, recordOutcome, submitChange } from "../changeIntake";

const now = new Date("2026-12-01T10:00:00Z"); // Tuesday, working hours
const submission = (over: Record<string, unknown> = {}) => ({ organizationId: "o", apiKeyId: "k", environmentSlug: "production", kind: "config" as const, target: "payments/limits.yaml", summary: "Raise card limit for premium tier", contentHash: "a".repeat(64), blastRadiusPercent: 5, destructive: false, rollbackPlan: "Revert to the previous file version", executorIdentity: "v19-config", changeTicket: null, agentId: null, emergency: false, emergencyReason: null, now, ...over });

beforeEach(() => { vi.clearAllMocks(); m.markUsed.mockImplementation(async () => true); m.contracts = []; m.prior = []; m.applied = []; m.rows.clear(); m.env.tags = []; m.env.changeWindowRuleJson = null; m.required.mockResolvedValue(0); m.usable.mockResolvedValue(null); });

describe("submitChange", () => {
  it("records the key owner's user id as requester and refuses keys whose owner left the workspace", async () => {
    const ok = await submitChange(submission());
    expect(ok.ok).toBe(true);
    expect([...m.rows.values()][0]).toMatchObject({ requestedBy: "user-owner" });
    m.member.mockResolvedValueOnce(null);
    const refused = await submitChange(submission());
    expect(refused).toMatchObject({ ok: false, status: 409, error: "api_key_owner_not_member" });
  });

  it("allows a small, reversible production config change and records it", async () => {
    const r = await submitChange(submission());
    expect(r).toMatchObject({ ok: true, change: { decision: "allowed", risk: "medium", stage: "first" } });
    expect(m.approvalCreate).not.toHaveBeenCalled();
  });

  it("refuses a fleet-wide first stage and tells subscribers", async () => {
    const r = await submitChange(submission({ blastRadiusPercent: 100 }));
    expect(r).toMatchObject({ ok: true, change: { decision: "blocked", reason: "first_stage_too_wide" } });
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "change.blocked" }));
  });

  it("asks the environment's approvers when risk requires it, with the key's owner as requester", async () => {
    const r = await submitChange(submission({ kind: "iam", destructive: true, rollbackPlan: null }));
    expect(r).toMatchObject({ ok: true, change: { decision: "awaiting_approval", risk: "critical", requiredApprovals: 2, approvalRequestId: "apr1" } });
    expect(m.approvalCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ requestedBy: "user-owner", requiredApprovals: 2, ...approvalSubject("iam", "payments/limits.yaml", "a".repeat(64)) }) }));
    expect(m.email).toHaveBeenCalledWith(expect.objectContaining({ id: "apr1", requestedBy: "user-owner", ...approvalSubject("iam", "payments/limits.yaml", "a".repeat(64)) }));
  });

  it("refuses inside a freeze and refuses an emergency without a second person", async () => {
    m.env.changeWindowRuleJson = { freezes: [{ start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z", reason: "Year-end" }] };
    const frozen = await submitChange(submission());
    expect(frozen).toMatchObject({ ok: true, change: { decision: "blocked" } });
    const emergency = await submitChange(submission({ emergency: true, emergencyReason: "Card processor outage, raising limits now" }));
    expect(emergency).toMatchObject({ ok: true, change: { decision: "blocked", reason: "bypass_second_person_required" } });
  });
});

describe("recordOutcome", () => {
  it("halts a change whose health regressed and blocks the next stage", async () => {
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    const r = await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now, signals: { p95LatencyNowMs: 900, p95LatencyBeforeMs: 300, errorRateNow: 0.09, errorRateBefore: 0.01, saturationNow: 0.5, saturationBefore: 0.4, minutesSinceDeploy: 10, anomalyDetected: true } });
    expect(r).toMatchObject({ ok: true, change: { status: "halted" } });
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "change.halted" }));
    m.prior = [...m.rows.values()];
    const next = await submitChange(submission({ blastRadiusPercent: 50 }));
    expect(next).toMatchObject({ ok: true, change: { decision: "blocked", reason: "previous_stage_halted" } });
  });

  it("re-checks gates when applied: an approval is needed and used once", async () => {
    m.required.mockResolvedValue(1);
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    expect(s.change.decision).toBe("awaiting_approval");
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: false, error: "deploy_approval_required" });
    m.usable.mockResolvedValue({ id: "apr1" });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true, change: { status: "applied" } });
    expect(m.markUsed).toHaveBeenCalledWith("apr1", null);
    // Reporting it again is the same report: answered, nothing claimed or written a second time.
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true, change: { status: "applied", repeated: true } });
    expect(m.markUsed).toHaveBeenCalledTimes(1);
  });

  it("answers a repeated outcome without re-checking gates, so a later freeze doesn't refuse it", async () => {
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true, change: { status: "applied" } });
    m.env.changeWindowRuleJson = { freezes: [{ start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z", reason: "Year-end" }] };
    const audits = m.audit.mock.calls.length;
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true, change: { status: "applied", repeated: true } });
    expect(m.audit.mock.calls.length).toBe(audits);
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "rolled_back", now })).toMatchObject({ ok: true, change: { status: "rolled_back" } });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "rolled_back", now })).toMatchObject({ ok: true, change: { status: "rolled_back", repeated: true } });
  });

  it("answers a repeated applied report on a halted change with the halt and its reasons", async () => {
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    const signals = { p95LatencyNowMs: 900, p95LatencyBeforeMs: 300, errorRateNow: 0.09, errorRateBefore: 0.01, saturationNow: 0.5, saturationBefore: 0.4, minutesSinceDeploy: 10, anomalyDetected: true };
    await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now, signals });
    m.webhook.mockClear();
    const again = await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now, signals });
    expect(again).toMatchObject({ ok: true, change: { status: "halted", repeated: true, verification: { verdict: "recommend_rollback" } } });
    expect(m.webhook).not.toHaveBeenCalled();
  });

  it("gives the approval back when the change moved before it was written", async () => {
    m.required.mockResolvedValue(1);
    m.usable.mockResolvedValue({ id: "apr1" });
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    // Rows are replaced, not edited, so the change already read keeps its old status.
    m.markUsed.mockImplementationOnce(async () => { m.rows.set(s.change.id, { ...m.rows.get(s.change.id)!, status: "failed" }); return true; });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: false, error: "change_changed_concurrently" });
    expect(m.release).toHaveBeenCalledWith("apr1");
  });

  it("gives the approval back when the write failed and a fresh read shows the change unchanged", async () => {
    m.required.mockResolvedValue(1);
    m.usable.mockResolvedValue({ id: "apr1" });
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    const { prisma } = await import("@/lib/db");
    vi.mocked(prisma.governedChange.updateMany).mockRejectedValueOnce(new Error("connection reset"));
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: false, status: 503 });
    expect(m.release).toHaveBeenCalledWith("apr1");
    // The approval is usable again, so the retry applies it.
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true, change: { status: "applied" } });
  });

  it("keeps the approval when the write failed and the change can't be read back", async () => {
    m.required.mockResolvedValue(1);
    m.usable.mockResolvedValue({ id: "apr1" });
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    const { prisma } = await import("@/lib/db");
    vi.mocked(prisma.governedChange.updateMany).mockRejectedValueOnce(new Error("connection reset"));
    // The first read finds the change; the read-back after the failed write fails too.
    const findFirst = prisma.governedChange.findFirst as unknown as { mockImplementationOnce(f: (a: { where: { id: string } }) => Promise<unknown>): { mockRejectedValueOnce(e: Error): void } };
    findFirst.mockImplementationOnce(async ({ where }) => m.rows.get(where.id) ?? null).mockRejectedValueOnce(new Error("down"));
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: false, status: 503 });
    expect(m.release).not.toHaveBeenCalled();
  });

  it("answers a racing duplicate report as a repeat once the first one landed", async () => {
    m.required.mockResolvedValue(1);
    m.usable.mockResolvedValue({ id: "apr1" });
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    // The other report claimed the approval and wrote the outcome first.
    m.markUsed.mockImplementationOnce(async () => { m.rows.set(s.change.id, { ...m.rows.get(s.change.id)!, status: "applied" }); return false; });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true, change: { status: "applied", repeated: true } });
    m.markUsed.mockImplementationOnce(async () => false);
    m.rows.set(s.change.id, { ...m.rows.get(s.change.id)!, status: "allowed" });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: false, error: "approval_already_used" });
  });

  it("refuses to apply a blocked change", async () => {
    const s = await submitChange(submission({ blastRadiusPercent: 100 }));
    if (!s.ok) throw new Error("submit");
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: false, error: "change_not_allowed" });
  });
});

describe("config contracts", () => {
  const sha = (c: string) => createHash("sha256").update(c).digest("hex");
  const channel = (fields: number) => `${Array.from({ length: fields }, (_, i) => `v${i}`).join(",")}\n`;
  const contract = { target: "sensor/*", format: "lines", maxBytes: null, maxEntries: null, fieldCount: 20, fieldDelimiter: ",", requiredKeys: [], maxGrowthPercent: null };

  it("requires the exact content for a contracted target and binds it to contentHash", async () => {
    m.contracts = [contract];
    expect(await submitChange(submission({ target: "sensor/channel-291" }))).toMatchObject({ ok: false, status: 422, error: "contract_content_required" });
    expect(await submitChange(submission({ target: "sensor/channel-291", content: channel(20) }))).toMatchObject({ ok: false, status: 422, error: "content_hash_mismatch" });
  });

  it("blocks content that breaks the contract, even in an emergency, and records its size", async () => {
    m.contracts = [contract];
    const bad = channel(21);
    const r = await submitChange(submission({ target: "sensor/channel-291", content: bad, contentHash: sha(bad), emergency: true, emergencyReason: "Ship the new detection logic now" }));
    expect(r).toMatchObject({ ok: true, change: { decision: "blocked", reason: "contract_violation", detail: "entry 1 has 21 fields, expected 20" } });
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "change.blocked", data: expect.objectContaining({ reason: "contract_violation" }) }));
    const good = channel(20);
    const ok = await submitChange(submission({ target: "sensor/channel-291", content: good, contentHash: sha(good) }));
    expect(ok).toMatchObject({ ok: true, change: { decision: "allowed" } });
    expect([...m.rows.values()].at(-1)).toMatchObject({ contentBytes: good.length, contentEntries: 1 });
  });
});

describe("customer round 22: reverting a governed change", () => {
  const freeze = { freezes: [{ start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z", reason: "Incident" }] };
  it("lets the previous content back through a freeze and staging, keeping the environment's approval rule", async () => {
    m.env.changeWindowRuleJson = freeze;
    m.applied = [{ contentHash: "b".repeat(64) }, { contentHash: "a".repeat(64) }];
    const revert = await submitChange(submission({ blastRadiusPercent: 100 }));
    expect(revert).toMatchObject({ ok: true, change: { decision: "allowed", stage: "revert" } });
    m.required.mockResolvedValue(1);
    const needsApproval = await submitChange(submission({ blastRadiusPercent: 100, declaredRisk: "critical" }));
    expect(needsApproval).toMatchObject({ ok: true, change: { decision: "awaiting_approval", requiredApprovals: 1 } });
  });
  it("doesn't treat new content, or the content already running, as a revert", async () => {
    m.env.changeWindowRuleJson = freeze;
    m.applied = [{ contentHash: "a".repeat(64) }, { contentHash: "b".repeat(64) }];
    expect(await submitChange(submission())).toMatchObject({ ok: true, change: { decision: "blocked" } });
    m.applied = [{ contentHash: "b".repeat(64) }];
    expect(await submitChange(submission())).toMatchObject({ ok: true, change: { decision: "blocked" } });
  });
  it("only an applied change can be reported rolled back", async () => {
    const s = await submitChange(submission());
    if (!s.ok) throw new Error("submit");
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "rolled_back", now })).toMatchObject({ ok: false, error: "change_not_applied" });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "applied", now })).toMatchObject({ ok: true });
    expect(await recordOutcome({ organizationId: "o", changeId: s.change.id, outcome: "rolled_back", now })).toMatchObject({ ok: true, change: { status: "rolled_back" } });
  });
});
