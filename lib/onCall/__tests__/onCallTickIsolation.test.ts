import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  onCallEscalationPolicy: { findMany: vi.fn() },
  onCallPage: { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  onCallPageEvent: { create: vi.fn() },
  deploymentIncident: { findMany: vi.fn(), findFirst: vi.fn() },
  onCallSchedule: { findMany: vi.fn() },
  onCallOverride: { findMany: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: class {} }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => undefined) }));

import { tickOnCall } from "../onCallServer";

const now = new Date("2026-12-07T12:00:00Z");
const policy = { id: "pol", organizationId: "org", severities: ["high"], repeatTimes: 0, createdAt: new Date("2026-12-01T00:00:00Z"),
  stepsJson: [{ afterMinutes: 0, target: { kind: "user", id: "user_ana" } }, { afterMinutes: 10, target: { kind: "user", id: "user_ben" } }] };
const incident = { id: "inc", title: "Checkout down", severity: "high", summary: null, releaseId: "rel", reportedAt: now };

beforeEach(() => {
  vi.clearAllMocks();
  db.onCallEscalationPolicy.findMany.mockResolvedValue([policy]);
  db.onCallPageEvent.create.mockResolvedValue({});
  db.onCallPage.deleteMany.mockResolvedValue({ count: 1 });
  db.onCallPage.updateMany.mockResolvedValue({ count: 1 });
});

describe("tickOnCall failure isolation", () => {
  it("removes a newly opened page that couldn't be paged, so the next tick pages step one, and still runs escalations", async () => {
    db.onCallPage.findMany.mockResolvedValueOnce([]) // live pages
      .mockResolvedValueOnce([]) // already-paged incidents
      .mockResolvedValueOnce([]); // due escalations
    db.deploymentIncident.findMany.mockResolvedValue([incident]);
    db.onCallPage.create.mockResolvedValue({ id: "page_1" });
    db.onCallSchedule.findMany.mockRejectedValue(new Error("db blip"));

    const result = await tickOnCall(now, vi.fn(async () => true));

    expect(result).toMatchObject({ opened: 0, failed: 1 });
    expect(db.onCallPage.deleteMany).toHaveBeenCalledWith({ where: { id: "page_1", stepIndex: 0 } });
    expect(db.onCallPage.findMany).toHaveBeenCalledTimes(3); // escalation pass still ran
  });

  it("gives an escalation step back when paging it fails", async () => {
    db.onCallPage.findMany.mockResolvedValueOnce([]) // live pages
      .mockResolvedValueOnce([{ id: "page_2", organizationId: "org", incidentId: "inc", policyId: "pol", stepIndex: 0, triggeredAt: new Date(now.getTime() - 11 * 60_000), notifiedUserIds: ["user_ana"] }]);
    db.deploymentIncident.findMany.mockResolvedValue([]);
    db.deploymentIncident.findFirst.mockResolvedValue(incident);
    db.onCallSchedule.findMany.mockRejectedValue(new Error("db blip"));

    const result = await tickOnCall(now, vi.fn(async () => true));

    expect(result).toMatchObject({ escalated: 0, failed: 1 });
    const giveBack = db.onCallPage.updateMany.mock.calls.at(-1)![0];
    expect(giveBack.where).toMatchObject({ id: "page_2", stepIndex: 1 });
    expect(giveBack.data).toMatchObject({ stepIndex: 0, nextEscalationAt: now });
  });
});
