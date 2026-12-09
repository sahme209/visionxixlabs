import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const zero = { count: vi.fn(async () => 0) };
  return {
    observedChange: zero, deployApprovalRequest: zero, agentActionProposal: zero, agentGatewayRequest: zero, policyChangeRequest: zero,
    batchFlowChange: zero, v19ChangeTicket: zero, v19StandardChange: zero, privilegedAccessGrant: zero,
    securityAlert: { findMany: vi.fn() },
    auditEvent: { findMany: vi.fn() },
  };
});
vi.mock("@/lib/db", () => ({ prisma: db }));

import { readReviewQueue, readUncheckedSecurityAlerts } from "../reviewQueue";

const now = new Date("2026-12-09T12:00:00Z");

describe("unchecked security alerts for the bell", () => {
  beforeEach(() => {
    db.securityAlert.findMany.mockReset();
    db.auditEvent.findMany.mockReset();
  });

  it("counts alerts of the last 30 days without a check, and how many are high", async () => {
    db.securityAlert.findMany.mockResolvedValue([{ id: "a1", severity: "high" }, { id: "a2", severity: "medium" }, { id: "a3", severity: "high" }]);
    db.auditEvent.findMany.mockResolvedValue([{ subjectId: "a3" }]);
    expect(await readUncheckedSecurityAlerts("org_1", now)).toEqual({ total: 2, high: 1 });
    const where = db.securityAlert.findMany.mock.calls[0][0].where;
    expect(where.organizationId).toBe("org_1");
    expect(where.occurredAt.gte.toISOString()).toBe("2026-11-09T12:00:00.000Z");
    expect(db.auditEvent.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: "org_1", kind: "security.alert_reviewed", subjectKind: "security_alert", subjectId: { in: ["a1", "a2", "a3"] } });
  });

  it("is unknown, never zero, when the checks can't be read", async () => {
    db.securityAlert.findMany.mockResolvedValue([{ id: "a1", severity: "high" }]);
    db.auditEvent.findMany.mockRejectedValue(new Error("down"));
    expect(await readUncheckedSecurityAlerts("org_1", now)).toBeUndefined();
  });

  it("is read only for owners and admins", async () => {
    db.securityAlert.findMany.mockResolvedValue([{ id: "a1", severity: "high" }]);
    db.auditEvent.findMany.mockResolvedValue([]);
    const member = await readReviewQueue("org_1", now);
    expect(member.securityAlerts).toBeUndefined();
    expect(db.securityAlert.findMany).not.toHaveBeenCalled();
    const admin = await readReviewQueue("org_1", now, { securityAlerts: true });
    expect(admin).toMatchObject({ securityAlerts: 1, securityAlertsHigh: 1 });
  });
});
