import { beforeEach, describe, expect, it, vi } from "vitest";
import { blankStep } from "../processKernel";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const db = {
  processes: [] as Row[], versions: [] as Row[], changes: [] as Row[], envs: [] as Row[], approvals: [] as Row[],
};
const submitChange = vi.fn();
const recordOutcome = vi.fn();
const audit = vi.fn();

function match(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && "in" in (v as Row)) return ((v as { in: unknown[] }).in).includes(row[k]);
    return row[k] === v;
  });
}

const prisma = {
  deployProcess: {
    findFirst: vi.fn(async ({ where }: { where: Row }) => db.processes.find((r) => match(r, where)) ?? null),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => { const r = db.processes.filter((x) => match(x, where)); r.forEach((x) => Object.assign(x, data)); return { count: r.length }; }),
  },
  deployProcessVersion: {
    findFirst: vi.fn(async ({ where }: { where: Row }) => db.versions.find((r) => match(r, where)) ?? null),
    create: vi.fn(async ({ data }: { data: Row }) => { db.versions.push(data); return data; }),
  },
  deployProcessChange: {
    findFirst: vi.fn(async ({ where }: { where: Row }) => db.changes.find((r) => match(r, where)) ?? null),
    create: vi.fn(async ({ data }: { data: Row }) => { const row = { id: `chg${db.changes.length + 1}`, status: "awaiting_approval", updatedAt: new Date(0), ...data }; db.changes.push(row); return row; }),
    update: vi.fn(async ({ where, data }: { where: Row; data: Row }) => { const r = db.changes.find((x) => x.id === where.id)!; Object.assign(r, data); return r; }),
    updateMany: vi.fn(async ({ where }: { where: Row }) => ({ count: db.changes.filter((x) => x.id === where.id).length })),
  },
  environment: { findMany: vi.fn(async ({ where }: { where: Row }) => db.envs.filter((r) => match(r, { organizationId: where.organizationId, ...(where.id ? { id: where.id } : {}) }))) },
  deployApprovalRequest: { findFirst: vi.fn(async ({ where }: { where: Row }) => db.approvals.find((r) => r.id === where.id) ?? null) },
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
};

vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/changes/changeIntake", () => ({ submitChange: (...a: unknown[]) => submitChange(...a), recordOutcome: (...a: unknown[]) => recordOutcome(...a) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: (...a: unknown[]) => audit(...a) }));

const { saveProcessVersion, advanceProcessChange } = await import("../processStore");

const ORG = "org1";
function script(id: string, name: string, extra: Record<string, unknown> = {}) {
  return { ...blankStep("script", id, name.toLowerCase(), name), script: { shell: "bash" as const, body: "echo hi" }, ...extra };
}

beforeEach(() => {
  db.processes = [{ id: "p1", organizationId: ORG, slug: "web", name: "Web", currentVersion: 0, archivedAt: null }];
  db.versions = []; db.changes = []; db.approvals = [];
  db.envs = [
    { id: "e1", organizationId: ORG, slug: "staging", name: "Staging", tier: "stage", tags: [] },
    { id: "e2", organizationId: ORG, slug: "prod", name: "Production", tier: "prod", tags: [] },
  ];
  submitChange.mockReset(); recordOutcome.mockReset(); audit.mockReset();
});

describe("saveProcessVersion", () => {
  it("saves at once when no production environment's steps change", async () => {
    const def = { steps: [script("stp_aaaaaaaa", "Seed", { scope: { mode: "only", selectors: ["env:staging"] } })] };
    const r = await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 0, definition: def, note: null });
    expect(r).toMatchObject({ ok: true, outcome: "saved", version: 1 });
    expect(db.processes[0]!.currentVersion).toBe(1);
    expect(submitChange).not.toHaveBeenCalled();
  });

  it("refuses a stale editor and an invalid process", async () => {
    expect(await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 3, definition: { steps: [] }, note: null })).toMatchObject({ ok: false, status: 409, error: "version_moved" });
    const bad = await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 0, definition: { steps: [script("stp_aaaaaaaa", "A", { startTrigger: "with_previous" })] }, note: null });
    expect(bad).toMatchObject({ ok: false, status: 422, error: "process_invalid" });
  });

  it("asks production to approve when its steps change, and saves once approved", async () => {
    submitChange.mockResolvedValue({ ok: true, status: 201, change: { id: "gc1", decision: "awaiting_approval", approvalRequestId: "ap1" } });
    recordOutcome.mockResolvedValueOnce({ ok: false, status: 409, error: "deploy_approval_required", extra: { approvalRequestId: "ap1" } });
    db.approvals.push({ id: "ap1", status: "pending", expiresAt: new Date(Date.now() + 3_600_000) });
    const def = { steps: [script("stp_aaaaaaaa", "Deploy")] };
    const r = await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 0, definition: def, note: "first" });
    expect(r).toMatchObject({ ok: true, outcome: "awaiting_approval", environments: ["prod"] });
    expect(submitChange).toHaveBeenCalledTimes(1);
    expect(submitChange.mock.calls[0]![0]).toMatchObject({ kind: "deploy_process", target: "deploy-process:web", environmentSlug: "prod", actorUserId: "u1" });
    expect(db.processes[0]!.currentVersion).toBe(0);
    // A second save is refused while it waits.
    expect(await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 0, definition: def, note: null })).toMatchObject({ ok: false, error: "change_waiting" });
    // Approved: the next run applies it.
    recordOutcome.mockResolvedValueOnce({ ok: true, change: { id: "gc1", status: "applied" } });
    await advanceProcessChange("chg1");
    expect(db.processes[0]!.currentVersion).toBe(1);
    expect(db.changes[0]).toMatchObject({ status: "applied" });
    expect(db.versions[0]).toMatchObject({ version: 1, changeRequestId: "chg1", note: "first" });
  });

  it("closes the change when an approver rejects it", async () => {
    submitChange.mockResolvedValue({ ok: true, status: 201, change: { id: "gc1", decision: "awaiting_approval", approvalRequestId: "ap1" } });
    recordOutcome.mockResolvedValue({ ok: false, status: 409, error: "deploy_approval_required", extra: { approvalRequestId: "ap1" } });
    db.approvals.push({ id: "ap1", status: "rejected", expiresAt: new Date(Date.now() + 3_600_000) });
    await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 0, definition: { steps: [script("stp_aaaaaaaa", "Deploy")] }, note: null });
    expect(db.changes[0]).toMatchObject({ status: "blocked", blockedReason: "approval_rejected" });
    expect(db.processes[0]!.currentVersion).toBe(0);
  });

  it("supersedes a change when another version was saved first", async () => {
    submitChange.mockResolvedValue({ ok: true, status: 201, change: { id: "gc1", decision: "awaiting_approval", approvalRequestId: "" } });
    recordOutcome.mockResolvedValue({ ok: false, status: 409, error: "deploy_approval_required", extra: {} });
    await saveProcessVersion({ organizationId: ORG, userId: "u1", slug: "web", expectedVersion: 0, definition: { steps: [script("stp_aaaaaaaa", "Deploy")] }, note: null });
    db.processes[0]!.currentVersion = 1;
    await advanceProcessChange("chg1");
    expect(db.changes[0]).toMatchObject({ status: "superseded" });
  });
});
