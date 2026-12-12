// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ticketStanding } from "../ticketApi";

const t = { key: "V19-12", approvals: 0, requiredApprovals: 2, windowStart: new Date("2026-12-14T14:00:00Z"), windowEnd: new Date("2026-12-14T15:00:00Z") };
const now = new Date("2026-12-14T13:00:00Z");

describe("where a pipeline's ticket stands", () => {
  it("waits for approval, then the window, then may deploy", () => {
    expect(ticketStanding(t, "awaiting_approval", now)).toMatchObject({ mayDeployNow: false, waitingFor: "approval", final: false, reason: expect.stringContaining("needs 2 more approvals") });
    expect(ticketStanding({ ...t, approvals: 1 }, "awaiting_approval", now).reason).toContain("needs 1 more approval ");
    expect(ticketStanding(t, "scheduled", now)).toMatchObject({ mayDeployNow: false, waitingFor: "window", reason: expect.stringContaining("2026-12-14T14:00:00.000Z") });
    expect(ticketStanding(t, "window_open", now)).toMatchObject({ mayDeployNow: true, waitingFor: null, reason: expect.stringContaining('changeTicket "V19-12"') });
  });
  it("stops waiting once it can never deploy, and never twice under one ticket", () => {
    for (const phase of ["rejected", "cancelled", "closed"]) expect(ticketStanding(t, phase, now)).toMatchObject({ mayDeployNow: false, waitingFor: null, final: true });
    expect(ticketStanding(t, "deploying", now)).toMatchObject({ mayDeployNow: false, final: false, reason: expect.stringContaining("used once") });
  });
});

const db = vi.hoisted(() => ({
  env: vi.fn(async (): Promise<unknown> => ({ id: "prod" })),
  existing: vi.fn(async (_a?: unknown): Promise<unknown> => null),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: db.env },
  v19ChangeTicket: { findFirst: db.existing, findMany: async () => [] },
  deploymentExecution: { findMany: async () => [] },
  deploymentIncident: { findMany: async () => [] },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async () => true }));
vi.mock("@/lib/releaseops/releaseEmailNotificationsServer", () => ({ emailTicketApprovalRequest: async () => ({}), emailTicketDecision: async () => true }));
import { apiRaiseTicket, apiWithdrawTicket } from "../ticketHttp";

const c = { organizationId: "o", userId: "u1", isAdmin: false, via: 'API key "ci"' };
const req = { environment: "production", title: "api@3f2a91c", start: "now" as const, minutes: 30, summary: null, repositoryFullName: null, commitSha: null, rollbackPlan: null, testPlan: null, changeType: "normal" as const, standardChangeId: null, emergencyReason: null };
beforeEach(() => { vi.clearAllMocks(); db.env.mockImplementation(async () => ({ id: "prod" })); db.existing.mockImplementation(async () => null); });

describe("pipeline tickets on the server", () => {
  it("returns the owner's open ticket with the same title instead of raising a second", async () => {
    db.existing.mockImplementationOnce(async () => ({ id: "t1", number: 12, title: "api@3f2a91c", environmentId: "prod", environmentSlug: "production", state: "approved", risk: "low", riskReasons: [], changeType: "normal", requiredApprovals: 1, approvals: [{ userId: "ap", at: "x" }], windowStart: new Date(Date.now() - 60_000), windowEnd: new Date(Date.now() + 3_600_000), requestedBy: "u1", closure: null, createdAt: new Date() }));
    const out = await apiRaiseTicket(c, req);
    expect(out.status).toBe(200);
    const data = out.body.data as { reused: boolean; ticket: { key: string; standing: { mayDeployNow: boolean }; yours: boolean } };
    expect(data).toMatchObject({ reused: true, ticket: { key: "V19-12", yours: true, standing: { mayDeployNow: true } } });
    const where = (db.existing.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({ organizationId: "o", environmentId: "prod", requestedBy: "u1", title: "api@3f2a91c" });
  });
  it("refuses an unknown environment", async () => {
    db.env.mockImplementationOnce(async () => null);
    expect((await apiRaiseTicket(c, req)).body.error).toBe("environment_not_found");
  });
  it("never withdraws someone else's ticket", async () => {
    db.existing.mockImplementationOnce(async () => ({ id: "t1", requestedBy: "someone" }));
    const out = await apiWithdrawTicket(c, 12, null);
    expect(out).toMatchObject({ status: 403, body: { error: "cannot_cancel" } });
  });
});
