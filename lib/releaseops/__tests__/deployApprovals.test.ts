import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { deployApprovalRequest: { findMany } } }));
import { decide, findUsableApproval } from "../deployApprovals";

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

it("refuses decisions on expired or settled requests, and a reject settles it", () => {
  expect(decide({ ...base, expiresAt: new Date("2026-11-30T11:00:00Z") }, { userId: "a1", decision: "approve", now })).toEqual({ ok: false, error: "request_expired" });
  expect(decide({ ...base, status: "used" }, { userId: "a1", decision: "approve", now })).toEqual({ ok: false, error: "request_not_pending" });
  expect(decide(base, { userId: "a1", decision: "reject", now })).toMatchObject({ ok: true, status: "rejected" });
});

it("an approval never lets its own approver deploy, and must meet the current rule", async () => {
  const input = { organizationId: "o", environmentId: "e", repositoryFullName: "acme/app", commitSha: "c", now };
  findMany.mockResolvedValue([{ id: "r1", requestedBy: "dev", approvals: [{ userId: "a1", at: now.toISOString() }] }]);
  expect(await findUsableApproval({ ...input, deployerUserId: "a1", requiredApprovals: 1 })).toBeNull();
  expect(await findUsableApproval({ ...input, deployerUserId: "dev", requiredApprovals: 1 })).toEqual({ id: "r1", requestedBy: "dev" });
  // The rule was raised to two approvers after this request was approved by one.
  expect(await findUsableApproval({ ...input, deployerUserId: "dev", requiredApprovals: 2 })).toBeNull();
});
