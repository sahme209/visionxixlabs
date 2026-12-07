// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), list: vi.fn(), decide: vi.fn(), user: vi.fn(), settle: vi.fn(), looks: vi.fn(), who: vi.fn(async () => new Map()), close: vi.fn(async () => 0) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ listGatewayRequests: m.list, decideGatewayRequest: m.decide, describeGatewayDeciders: m.who, closeSupersededGatewayRequests: m.close }));
vi.mock("@/lib/preview/previewStore", () => ({ listPreviewVisitsForGatewayRequests: m.looks }));
vi.mock("@/lib/externalGates/externalGateService", () => ({ settleGatesAfterResponse: m.settle }));
vi.mock("@/lib/db", () => ({ prisma: { user: { findUnique: m.user } } }));

import { GET } from "../route";
import { POST } from "../[id]/decide/route";

const req = (over: Record<string, unknown> = {}) => ({ id: "g1", agentName: "v19-desktop-release", actionKind: "deploy", environment: "production", target: "acme/app@desktop-v1.2.3 (sha)", summary: "Publish desktop desktop-v1.2.3 (run 9)", riskLevel: "high", policyDecision: "require_approval", status: "pending", awaitingSecondApprover: false, createdAt: new Date("2026-12-03T10:00:00Z"), expiresAt: new Date("2099-01-01T00:00:00Z"), ...over });
const decide = (body: unknown, id = "g1") => POST(new NextRequest(`http://x/api/desktop/gateway-requests/${id}/decide`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

describe("GET /api/desktop/gateway-requests", () => {
  beforeEach(() => { vi.clearAllMocks(); m.looks.mockResolvedValue(new Map()); m.who.mockResolvedValue(new Map()); m.close.mockResolvedValue(0); m.user.mockResolvedValue({ email: "me@example.test" }); });

  it("lists the requests still waiting for a person, such as V19's own release gate", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o" });
    m.list.mockResolvedValue([req(), req({ id: "auto", policyDecision: "allow" }), req({ id: "old", status: "expired" })]);
    const body = await (await GET(new NextRequest("http://x/api/desktop/gateway-requests"))).json();
    expect(m.list).toHaveBeenCalledWith("o");
    expect(body.data.requests).toEqual([expect.objectContaining({ id: "g1", agentName: "v19-desktop-release", summary: "Publish desktop desktop-v1.2.3 (run 9)" })]);
    expect(body.data.toCheck).toEqual([]);
  });

  it("carries the looks recorded on a request that names an environment, with when each happened", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o" });
    m.list.mockResolvedValue([req({ environmentId: "env1", decidedAt: null, outcomeAt: null })]);
    m.looks.mockResolvedValue(new Map([["g1", [{ id: "v1", startedAt: "2026-12-03T10:05:00.000Z" }]]]));
    const body = await (await GET(new NextRequest("http://x/api/desktop/gateway-requests"))).json();
    expect(m.looks).toHaveBeenCalledWith("o", ["g1"], "u1");
    expect(body.data.requests[0]).toMatchObject({ environmentId: "env1", visits: [{ id: "v1", phase: "before_decision" }] });
  });

  it("lists agent changes approved in the last day that name an environment, so a person can check them", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o" });
    const hourAgo = new Date(Date.now() - 60 * 60_000); const tenMinutesAgo = new Date(Date.now() - 10 * 60_000);
    m.list.mockResolvedValue([
      req({ id: "done", status: "completed", environmentId: "env1", decidedAt: hourAgo, outcome: "succeeded", outcomeAt: tenMinutesAgo }),
      req({ id: "noenv", status: "completed", environmentId: null, decidedAt: hourAgo }),
      req({ id: "old", status: "completed", environmentId: "env1", decidedAt: new Date(Date.now() - 30 * 60 * 60_000) }),
      req({ id: "rejected", status: "rejected", environmentId: "env1", decidedAt: hourAgo }),
    ]);
    m.looks.mockResolvedValue(new Map([["done", [{ id: "v1", startedAt: new Date(Date.now() - 5 * 60_000).toISOString() }]]]));
    const body = await (await GET(new NextRequest("http://x/api/desktop/gateway-requests"))).json();
    expect(body.data.requests).toEqual([]);
    expect(body.data.toCheck).toEqual([expect.objectContaining({ id: "done", outcome: "succeeded", visits: [expect.objectContaining({ phase: "after_outcome" })] })]);
  });

  it("still lists the requests when the looks cannot be read", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o" });
    m.list.mockResolvedValue([req({ environmentId: "env1" })]);
    m.looks.mockRejectedValue(new Error("down"));
    const body = await (await GET(new NextRequest("http://x/api/desktop/gateway-requests"))).json();
    expect(body.data.requests[0]).toMatchObject({ id: "g1", visits: [] });
  });

  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://x/api/desktop/gateway-requests"))).status).toBe(401);
  });
});

describe("POST /api/desktop/gateway-requests/{id}/decide", () => {
  beforeEach(() => vi.clearAllMocks());

  it("decides through the Agent gateway rules with the approver's verified email", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", credentialKind: "desktop_session" });
    m.user.mockResolvedValue({ email: "owner@example.test" });
    m.decide.mockResolvedValue({ ok: true, request: { status: "approved", awaitingSecondApprover: false } });
    const res = await decide({ decision: "approve", note: "Checked the candidate" });
    expect(res.status).toBe(200);
    expect(m.decide).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", userEmail: "owner@example.test", id: "g1", decision: "approve", note: "Checked the candidate" });
    expect((await res.json()).data.status).toBe("approved");
    // A deployment waiting in Azure DevOps on this request hears the decision.
    expect(m.settle).toHaveBeenCalledWith("o", "g1");
  });

  it("passes the gateway's refusal through, such as separation of duties", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", credentialKind: "desktop_session" });
    m.user.mockResolvedValue({ email: "owner@example.test" });
    m.decide.mockResolvedValue({ ok: false, error: "self_approval_forbidden", status: 403 });
    const res = await decide({ decision: "approve", note: "Looks fine" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("self_approval_forbidden");
  });

  it("refuses API keys and malformed decisions", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", credentialKind: "api_key" });
    expect((await decide({ decision: "approve", note: "x" })).status).toBe(401);
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", credentialKind: "desktop_session" });
    expect((await decide({ decision: "maybe" })).status).toBe(400);
    expect(m.decide).not.toHaveBeenCalled();
  });
});
