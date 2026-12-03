import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), apply: vi.fn(), audit: vi.fn(async () => {}), secure: vi.fn(async () => {}) }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/releaseops/deploymentFreezeStore", () => ({ applyDeploymentFreeze: m.apply }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.secure }));
vi.mock("@/lib/db", () => ({ prisma: {} }));

const post = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/desktop/environments/freeze/end", { method: "POST", body: JSON.stringify(body) });

describe("POST /api/desktop/environments/freeze/end", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.session.mockResolvedValue({ id: "s", userId: "u1", organizationId: "org", role: "admin", credentialKind: "desktop_session" });
    m.apply.mockResolvedValue({ ok: true, environments: ["Brightline Production"], skipped: [], endsAt: null });
  });

  it("ends the named freeze and records who ended it and why", async () => {
    const { POST } = await import("../route");
    const res = await POST(post({ freezeReason: "Incident drill", why: "Drill finished, all clear from on-call" }));
    expect(res.status).toBe(200);
    expect(m.apply).toHaveBeenCalledWith("org", { action: "end", reason: "Incident drill", longFreezeEndAllowed: false });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "environment.freeze_end", actorUserId: "u1", detailJson: expect.objectContaining({ endedBecause: "Drill finished, all clear from on-call", source: "desktop" }) }));
    expect(m.secure).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: "u1", detail: expect.objectContaining({ endedBecause: "Drill finished, all clear from on-call" }) }));
  });

  it("requires a reason of at least 10 characters", async () => {
    const { POST } = await import("../route");
    expect((await POST(post({ freezeReason: "Incident drill", why: "done" }))).status).toBe(400);
    // The same rule as the cockpit: repeating the freeze's own reason is not a justification.
    const repeated = await POST(post({ freezeReason: "Incident drill", why: "incident  DRILL " }));
    expect(repeated.status).toBe(400);
    expect((await repeated.json()).error).toBe("freeze_end_reason_repeats_freeze");
    expect(m.apply).not.toHaveBeenCalled();
  });

  it("requires an admin desktop session and lets only owners end long freezes", async () => {
    m.session.mockResolvedValueOnce(undefined);
    const { POST } = await import("../route");
    expect((await POST(post({ freezeReason: "Peak", why: "Peak season moved a week" }))).status).toBe(401);
    m.session.mockResolvedValue({ id: "s", userId: "u1", organizationId: "org", role: "owner", credentialKind: "desktop_session" });
    m.apply.mockResolvedValueOnce({ ok: false, error: "no_matching_freeze" });
    expect((await POST(post({ freezeReason: "Peak", why: "Peak season moved a week" }))).status).toBe(404);
    expect(m.apply).toHaveBeenLastCalledWith("org", expect.objectContaining({ longFreezeEndAllowed: true }));
  });

  it("refuses an admin ending a long freeze", async () => {
    m.apply.mockResolvedValueOnce({ ok: false, error: "owner_required_to_end_long_freeze" });
    const { POST } = await import("../route");
    expect((await POST(post({ freezeReason: "Peak season", why: "We want to ship the fix now" }))).status).toBe(403);
    expect(m.audit).not.toHaveBeenCalled();
  });
});
