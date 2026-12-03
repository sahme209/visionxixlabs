import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  subs: vi.fn(async (): Promise<unknown[]> => []),
  members: vi.fn(async (): Promise<unknown[]> => []),
  users: vi.fn(async (): Promise<unknown[]> => []),
  claim: vi.fn(async (): Promise<unknown> => ({ id: "d1" })),
  mark: vi.fn(async () => ({})),
  group: vi.fn(async (): Promise<unknown> => null),
  requester: vi.fn(async (): Promise<unknown> => ({ name: "Ana", email: "ana@example.test" })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  releaseEmailSubscription: { findMany: db.subs },
  orgMembership: { findMany: db.members },
  user: { findMany: db.users, findFirst: db.requester },
  releaseEmailDelivery: { create: db.claim, update: db.mark },
  approverGroup: { findFirst: db.group },
  environment: { findFirst: async () => ({ name: "Production", slug: "prod" }) },
} }));

import { emailApprovalRequest, sendReleaseEmails } from "../releaseEmailNotificationsServer";

const email = { subject: "s", text: "t", html: "h" };

describe("sendReleaseEmails", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("mails verified, accepted subscribers once each, and records the result", async () => {
    db.subs.mockResolvedValueOnce([{ userId: "a", environmentId: "", events: ["deploy_failed"] }, { userId: "b", environmentId: "env1", events: ["deploy_failed"] }]);
    db.members.mockResolvedValueOnce([{ userId: "a", role: "operator" }, { userId: "b", role: "admin" }]);
    db.users.mockResolvedValueOnce([{ id: "a", email: "a@example.test" }, { id: "b", email: "b@example.test" }]);
    db.claim.mockResolvedValueOnce({ id: "d1" }).mockRejectedValueOnce(new Error("unique"));
    const send = vi.fn(async () => true);
    expect(await sendReleaseEmails({ organizationId: "org1", event: "deploy_failed", environmentId: "env1", subjectId: "x1", email, send })).toEqual({ sent: 1, failed: 0 });
    expect(db.members).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", userId: { in: ["a", "b"] }, acceptedAt: { not: null } } }));
    expect(db.users).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ["a", "b"] }, emailVerifiedAt: { not: null } } }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.mark).toHaveBeenCalledWith({ where: { id: "d1" }, data: { status: "sent" } });
  });
  it("sends nothing when nobody subscribed, and never throws", async () => {
    const send = vi.fn(async () => true);
    expect(await sendReleaseEmails({ organizationId: "org1", event: "deploy_failed", environmentId: "env1", subjectId: "x1", email, send })).toEqual({ sent: 0, failed: 0 });
    db.subs.mockRejectedValueOnce(new Error("db"));
    expect(await sendReleaseEmails({ organizationId: "org1", event: "deploy_failed", environmentId: "env1", subjectId: "x1", email, send })).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("emailApprovalRequest", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const request = { id: "r1", organizationId: "org1", environmentId: "env1", repositoryFullName: "acme/web", commitSha: "a".repeat(40), reason: "fix", requestedBy: "req", approverGroupId: null as string | null };
  it("asks only owners and admins, never the requester, when there is no approver group", async () => {
    db.subs.mockResolvedValue([{ userId: "req", environmentId: "", events: ["approval_requested"] }, { userId: "adm", environmentId: "", events: ["approval_requested"] }, { userId: "op", environmentId: "", events: ["approval_requested"] }]);
    db.members.mockResolvedValue([{ userId: "req", role: "owner" }, { userId: "adm", role: "admin" }, { userId: "op", role: "operator" }]);
    await emailApprovalRequest(request);
    expect(db.users).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ["adm"] }, emailVerifiedAt: { not: null } } }));
  });
  it("asks the approver group's members, and nobody when the group can't be read", async () => {
    db.group.mockResolvedValueOnce({ memberUserIds: ["op"] });
    await emailApprovalRequest({ ...request, approverGroupId: "g1" });
    expect(db.users).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ["op"] }, emailVerifiedAt: { not: null } } }));
    db.users.mockClear();
    await emailApprovalRequest({ ...request, approverGroupId: "gone" });
    expect(db.users).not.toHaveBeenCalled();
  });
});
