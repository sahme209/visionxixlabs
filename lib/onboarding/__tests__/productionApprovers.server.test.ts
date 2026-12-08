// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

type Membership = { userId: string; role: string; acceptedAt: Date | null };
type Env = { id: string; name: string; tier: string; slug: string; approverGroupId: string | null; approvalPolicyId: string | null };
type Group = { id: string; slug: string; name: string; memberUserIds: string[]; organizationId: string };
const db = vi.hoisted(() => ({ memberships: [] as Membership[], envs: [] as Env[], groups: [] as Group[], locks: [] as string[], audit: vi.fn(async () => true), record: vi.fn(async () => undefined) }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: db.audit }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: db.record }));
vi.mock("@/lib/releaseops/setEnvironmentApprovals", () => ({ readEnvironmentApprovalLevel: async () => 1 }));
vi.mock("@/lib/db", () => {
  const accepted = (w: { userId?: string }) => db.memberships.filter((m) => m.acceptedAt && (!w.userId || m.userId === w.userId));
  const tx = {
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { db.locks.push(String(values[0])); return 0; },
    orgMembership: { findFirst: async (a: { where: { userId: string } }) => accepted(a.where)[0] ?? null, findMany: async () => accepted({}) },
    environment: {
      findMany: async () => db.envs.map((e) => ({ ...e })),
      updateMany: async (a: { where: { id: string; approverGroupId: null }; data: { approverGroupId: string } }) => {
        const env = db.envs.find((e) => e.id === a.where.id && e.approverGroupId === null);
        if (env) env.approverGroupId = a.data.approverGroupId;
        return { count: env ? 1 : 0 };
      },
    },
    approverGroup: {
      findMany: async () => db.groups.map((g) => ({ ...g, memberUserIds: [...g.memberUserIds] })),
      update: async (a: { where: { id: string }; data: { memberUserIds: string[] } }) => { const g = db.groups.find((x) => x.id === a.where.id)!; g.memberUserIds = a.data.memberUserIds; return g; },
      create: async (a: { data: Omit<Group, "id"> }) => { const g = { id: `g${db.groups.length + 1}`, ...a.data }; db.groups.push(g); return g; },
    },
  };
  return { prisma: { ...tx, user: { findMany: async () => [] }, approverGroup: { ...tx.approverGroup, findFirst: async (a: { where: { id: string } }) => db.groups.find((g) => g.id === a.where.id) ?? null }, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } };
});

import { letApproveProduction, readProductionApprovers } from "../productionApprovers.server";

const at = new Date("2026-12-07T00:00:00Z");
beforeEach(() => {
  vi.clearAllMocks();
  db.locks = [];
  db.memberships = [{ userId: "owner", role: "owner", acceptedAt: at }, { userId: "admin", role: "admin", acceptedAt: at }, { userId: "rev", role: "security_reviewer", acceptedAt: at }, { userId: "pending", role: "security_reviewer", acceptedAt: null }];
  db.envs = [{ id: "env_stage", name: "Staging", tier: "stage", slug: "staging", approverGroupId: null, approvalPolicyId: null }, { id: "env_prod", name: "Production", tier: "prod", slug: "production", approverGroupId: null, approvalPolicyId: "p1" }];
  db.groups = [];
});

const run = (over: Partial<{ isOwner: boolean; userId: string }> = {}) => letApproveProduction({ organizationId: "o", actorUserId: "owner", isOwner: true, userId: "rev", ...over });

it("creates Production approvers from owners, admins and the approver, points Production at it and audits both", async () => {
  expect(await run()).toEqual({ ok: true, groupName: "Production approvers", approvers: 3, changed: true });
  expect(db.groups).toEqual([expect.objectContaining({ slug: "production-approvers", memberUserIds: ["owner", "admin", "rev"] })]);
  expect(db.envs.find((e) => e.id === "env_prod")!.approverGroupId).toBe("g1");
  expect(db.envs.find((e) => e.id === "env_stage")!.approverGroupId).toBeNull();
  expect(db.locks).toEqual(["v19:production_approvers:o", "v19:approver_group:o:production-approvers"]);
  expect(db.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "approver_group.created", actorUserId: "owner", detailJson: { slug: "production-approvers", before: null, after: ["owner", "admin", "rev"] } }));
  expect(db.record).toHaveBeenCalledWith(expect.objectContaining({ action: "environment.approvals_changed", entityRef: "environment:env_prod", detail: expect.objectContaining({ environment: "production", from: 1, to: 1, approverGroupFrom: null, approverGroupTo: "g1" }) }));
  // Afterwards Production's approvers are the group, and the approver is no longer offered.
  const read = await readProductionApprovers("o");
  expect(read).toMatchObject({ pool: ["owner", "admin", "rev"], groupName: "Production approvers", candidates: [] });
});

it("adds the approver to the group Production already uses, under that group's lock, without reassigning", async () => {
  db.groups = [{ id: "g_cab", slug: "cab", name: "CAB", memberUserIds: ["admin"], organizationId: "o" }];
  db.envs[1].approverGroupId = "g_cab";
  expect(await run()).toEqual({ ok: true, groupName: "CAB", approvers: 2, changed: true });
  expect(db.groups[0].memberUserIds).toEqual(["admin", "rev"]);
  expect(db.locks).toContain("v19:approver_group:o:cab");
  expect(db.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "approver_group.updated", detailJson: { slug: "cab", before: ["admin"], after: ["admin", "rev"] } }));
  expect(db.record).not.toHaveBeenCalled();
});

it("is owners only, for accepted members only, and writes nothing otherwise", async () => {
  expect(await run({ isOwner: false })).toEqual({ ok: false, error: "workspace_owner_required", status: 403 });
  expect(await run({ userId: "pending" })).toEqual({ ok: false, error: "member_not_found", status: 404 });
  expect(await run({ userId: "../x" })).toEqual({ ok: false, error: "member_not_found", status: 404 });
  db.envs = db.envs.filter((e) => e.tier !== "prod");
  expect(await run()).toEqual({ ok: false, error: "no_production", status: 409 });
  expect(db.groups).toEqual([]);
  expect(db.audit).not.toHaveBeenCalled();
  expect(db.record).not.toHaveBeenCalled();
});

it("changes and audits nothing when the person can already approve Production", async () => {
  await run();
  vi.clearAllMocks();
  expect(await run()).toEqual({ ok: true, groupName: "Production approvers", approvers: 3, changed: false });
  expect(db.audit).not.toHaveBeenCalled();
  expect(db.record).not.toHaveBeenCalled();
});

it("counts owners and admins while Production has no group, and offers the approver", async () => {
  expect(await readProductionApprovers("o")).toMatchObject({ pool: ["owner", "admin"], groupName: null, candidates: [{ userId: "rev" }] });
});
