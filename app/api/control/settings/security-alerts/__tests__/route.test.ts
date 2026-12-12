/* eslint-disable @typescript-eslint/no-explicit-any -- route context and request doubles */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ctx = vi.hoisted(() => ({ value: { isAuthenticated: true, organizationId: "org", userId: "u1", roles: ["admin"] } as any }));
const svc = vi.hoisted(() => ({
  list: vi.fn(), emailEnabled: vi.fn(), reviews: vi.fn(), otherAdmins: vi.fn(), review: vi.fn(), setEmailEnabled: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => ctx.value }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/security/securityAlertServer", () => ({
  securityAlerts: svc,
  alertActors: async () => new Map([["u2", "dana@acme.test"]]),
  alertActorLabel: (id: string | null, m: Map<string, string>) => (id ? m.get(id) ?? "a workspace member" : "V19 or an API key"),
}));

import { GET, POST } from "../route";

const alert = (id: string, actorUserId: string, severity = "high") => ({ id, kind: "made_admin", severity, title: "t", summary: "s", actorUserId, occurredAt: new Date().toISOString(), notifiedAt: null });
const post = (body: unknown) => POST(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }) as any);

describe("security alerts route: checks", () => {
  beforeEach(() => {
    ctx.value = { isAuthenticated: true, organizationId: "org", userId: "u1", roles: ["admin"] };
    for (const f of Object.values(svc)) f.mockReset();
    svc.list.mockResolvedValue([alert("a1", "u1"), alert("a2", "u2", "medium")]);
    svc.emailEnabled.mockResolvedValue(true);
    svc.otherAdmins.mockResolvedValue(1);
  });

  it("lists each alert's latest check and blocks your own change", async () => {
    svc.reviews.mockResolvedValue(new Map([["a2", { outcome: "expected", note: "Planned", byUserId: "u2", at: "2027-01-04T10:00:00.000Z" }]]));
    const body = await (await GET()).json();
    expect(body.data.reviewsKnown).toBe(true);
    expect(body.data.alerts[0]).toMatchObject({ id: "a1", ownBlocked: true, review: null });
    expect(body.data.alerts[1]).toMatchObject({ ownBlocked: false, review: { outcome: "expected", by: "dana@acme.test" } });
    expect(body.data.summary).toBe("1 alert not checked yet, 1 high.");
  });

  it("says when checks can't be read, never showing alerts as unchecked", async () => {
    svc.reviews.mockRejectedValue(new Error("down"));
    const body = await (await GET()).json();
    expect(body.data).toMatchObject({ reviewsKnown: false, summary: null });
  });

  it("lets owners and admins record a check; others are refused", async () => {
    svc.review.mockResolvedValue({ ok: true, review: { outcome: "expected", note: "Planned", byUserId: "u1", at: "2027-01-04T10:00:00.000Z" } });
    const res = await post({ alertId: "a2", outcome: "expected", note: "Planned" });
    expect(res.status).toBe(200);
    expect(svc.review).toHaveBeenCalledWith("org", "u1", { alertId: "a2", outcome: "expected", note: "Planned" });

    ctx.value = { ...ctx.value, roles: ["operator"] };
    expect((await post({ alertId: "a2", outcome: "expected", note: "Planned" })).status).toBe(403);

    ctx.value = { ...ctx.value, roles: ["admin"] };
    svc.review.mockResolvedValue({ ok: false, error: "own_change", status: 403 });
    const refused = await post({ alertId: "a1", outcome: "expected", note: "Mine" });
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toBe("own_change");
    svc.review.mockRejectedValue(new Error("down"));
    expect((await post({ alertId: "a1", outcome: "expected", note: "Planned" })).status).toBe(503);
  });
});
