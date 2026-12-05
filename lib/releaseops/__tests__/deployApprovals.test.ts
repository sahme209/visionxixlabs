import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const findMany = vi.hoisted(() => vi.fn());
const findFirst = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
const db = vi.hoisted(() => ({ env: vi.fn(async (): Promise<unknown> => ({ organizationId: "o", approverGroupId: null })), members: vi.fn(async (): Promise<unknown[]> => [{ userId: "a1", role: "admin" }, { userId: "a2", role: "owner" }, { userId: "b1", role: "member" }, { userId: "b2", role: "member" }, { userId: "dev", role: "member" }]), group: vi.fn(async (): Promise<unknown> => null) }));
vi.mock("@/lib/db", () => ({ prisma: { deployApprovalRequest: { findMany, findFirst }, environment: { findUnique: db.env }, orgMembership: { findMany: db.members }, approverGroup: { findFirst: db.group } } }));
import { approvalRequestStatus, decide, findUsableApproval } from "../deployApprovals";

const now = new Date("2026-11-30T12:00:00Z");
const base = { status: "pending", requestedBy: "dev", required: 2, approvals: [] as { userId: string; at: string }[], expiresAt: new Date("2026-12-01T12:00:00Z") };

it("needs the required number of distinct approvers, never the requester", () => {
  expect(decide(base, { userId: "dev", decision: "approve", now })).toEqual({ ok: false, error: "self_approval_forbidden" });
  const one = decide(base, { userId: "a1", decision: "approve", now });
  expect(one).toMatchObject({ ok: true, status: "pending" });
  const again = decide({ ...base, approvals: one.ok ? one.approvals : [] }, { userId: "a1", decision: "approve", now });
  expect(again).toEqual({ ok: false, error: "already_approved_by_you" });
  const two = decide({ ...base, approvals: one.ok ? one.approvals : [] }, { userId: "a2", decision: "approve", now });
  expect(two).toMatchObject({ ok: true, status: "approved" });
});

it("records a self-approval only when the one-person-workspace exception was checked", () => {
  const solo = { ...base, requestedBy: "solo", required: 1 };
  expect(decide(solo, { userId: "solo", decision: "approve", now })).toEqual({ ok: false, error: "self_approval_forbidden" });
  const self = decide(solo, { userId: "solo", decision: "approve", now, soloSelfApproval: true });
  expect(self).toMatchObject({ ok: true, status: "approved" });
  expect(self.ok && self.approvals[0]).toMatchObject({ userId: "solo", self: true });
});

it("refuses decisions on expired or settled requests, and a reject settles it", () => {
  expect(decide({ ...base, expiresAt: new Date("2026-11-30T11:00:00Z") }, { userId: "a1", decision: "approve", now })).toEqual({ ok: false, error: "request_expired" });
  expect(decide({ ...base, status: "used" }, { userId: "a1", decision: "approve", now })).toEqual({ ok: false, error: "request_not_pending" });
  expect(decide(base, { userId: "a1", decision: "reject", now })).toMatchObject({ ok: true, status: "rejected" });
});

it("an approval never lets its own approver deploy, and must meet the current rule", async () => {
  const input = { organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c", now };
  findMany.mockResolvedValue([{ id: "r1", requestedBy: "dev", approvals: [{ userId: "a1", at: now.toISOString() }] }]);
  expect(await findUsableApproval({ ...input, deployerUserId: "a1", requiredApprovals: 1 })).toBeNull();
  expect(await findUsableApproval({ ...input, deployerUserId: "dev", requiredApprovals: 1 })).toEqual({ id: "r1", requestedBy: "dev", approverUserIds: ["a1"] });
  // The rule was raised to two approvers after this request was approved by one.
  expect(await findUsableApproval({ ...input, deployerUserId: "dev", requiredApprovals: 2 })).toBeNull();
});

it("counts approvals only from the environment's current approvers, still in the workspace", async () => {
  const input = { organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c", now, deployerUserId: "dev", requiredApprovals: 2 };
  // CAB group: b1 and b2 (members, not admins).
  db.env.mockResolvedValue({ organizationId: "o", approverGroupId: "cab" });
  db.group.mockResolvedValue({ memberUserIds: ["b1", "b2"] });
  findMany.mockResolvedValue([{ id: "r1", requestedBy: "dev", approverGroupId: "cab", approvals: [{ userId: "b1", at: now.toISOString() }, { userId: "b2", at: now.toISOString() }] }]);
  expect(await findUsableApproval(input)).toEqual({ id: "r1", requestedBy: "dev", approverUserIds: ["b1", "b2"] });
  // b2 left the group after approving: the approval no longer counts.
  db.group.mockResolvedValue({ memberUserIds: ["b1"] });
  expect(await findUsableApproval(input)).toBeNull();
  // b2 is in the group but left the workspace.
  db.group.mockResolvedValue({ memberUserIds: ["b1", "b2"] });
  db.members.mockResolvedValueOnce([{ userId: "b1", role: "member" }, { userId: "dev", role: "member" }]);
  expect(await findUsableApproval(input)).toBeNull();
  // The environment switched back to owners and admins: approvals given under the group are void.
  db.env.mockResolvedValue({ organizationId: "o", approverGroupId: null });
  expect(await findUsableApproval(input)).toBeNull();
});

it("an approval only serves the person who asked for it", async () => {
  db.env.mockResolvedValue({ organizationId: "o", approverGroupId: null });
  db.group.mockResolvedValue(null);
  findMany.mockClear();
  findMany.mockResolvedValue([]);
  await findUsableApproval({ organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c", now, deployerUserId: "someone-else", requiredApprovals: 1 });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ requestedBy: "someone-else" }) }));
});

it("lets the only member of a one-person workspace approve their own request, recorded as self-approved", async () => {
  const input = { organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c", now, requiredApprovals: 1 };
  db.members.mockResolvedValueOnce([{ userId: "solo", role: "owner" }]);
  expect(await approvalRequestStatus({ ...input, deployerUserId: "solo" })).toContain("You're the only member of this workspace");
  // Two rules apply only to exactly one approval: a rule needing two still can't be met alone.
  db.members.mockResolvedValueOnce([{ userId: "solo", role: "owner" }]);
  expect(await approvalRequestStatus({ ...input, requiredApprovals: 2, deployerUserId: "solo" })).toContain("no other owner or admin");
});

it("tells a workspace with no other owner or admin that nobody else can approve, instead of offering a request", async () => {
  const input = { organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c", now, requiredApprovals: 1 };
  db.members.mockResolvedValueOnce([{ userId: "solo", role: "owner" }, { userId: "m1", role: "member" }]);
  expect(await approvalRequestStatus({ ...input, deployerUserId: "solo" })).toBe("Needs 1 approval from owners or admins other than you, and this workspace has no other owner or admin. Invite one under Members in the cockpit, or an owner can lower the rule under Governance → Environment approvals.");
  expect(await approvalRequestStatus({ ...input, deployerUserId: "a1" })).toBe("Needs 1 approval from owners or admins other than you. Request approval below.");
});
