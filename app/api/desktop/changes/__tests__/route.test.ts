// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  session: vi.fn(), updateMany: vi.fn(), audit: vi.fn(),
  governed: vi.fn(), observed: vi.fn(), envs: vi.fn(), count: vi.fn(), groupBy: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: {
  governedChange: { findMany: m.governed, count: m.count },
  observedChange: { findMany: m.observed, count: m.count, groupBy: m.groupBy, updateMany: m.updateMany },
  environment: { findMany: m.envs },
} }));

import { GET, POST } from "../route";

const post = (body: unknown) => POST(new NextRequest("http://x/api/desktop/changes", { method: "POST", body: JSON.stringify(body) }));
const admin = { userId: "u1", organizationId: "org1", role: "admin" };
const viewer = { userId: "u2", organizationId: "org1", role: "viewer" };

describe("GET /api/desktop/changes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.governed.mockResolvedValue([]);
    m.envs.mockResolvedValue([{ id: "e1", name: "Production", tags: ["cloud:aws-123456789012"] }]);
    m.observed.mockResolvedValue([{ id: "oc1", provider: "aws_cloudtrail", environmentId: "e1", actor: "alice", action: "PutRolePolicy", resource: "role/app", occurredAt: new Date("2026-12-05T09:00:00Z"), explained: false, explainedBy: null, explainedById: null, reason: "No V19 deploy or governed change explains it.", acknowledgedBy: null, acknowledgedNote: null, acknowledgedAt: null }]);
    m.count.mockResolvedValue(1);
    m.groupBy.mockResolvedValue([{ environmentId: "e1", _max: { occurredAt: new Date() } }]);
  });

  it("returns the same production-change view as the cockpit, scoped to the session's workspace", async () => {
    m.session.mockResolvedValue(viewer);
    const res = await GET(new NextRequest("http://x/api/desktop/changes"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(m.observed).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1" } }));
    expect(body.data.canAcknowledge).toBe(false);
    expect(body.data.observed[0]).toMatchObject({ id: "oc1", environment: "Production", explained: false });
    expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false }));
  });

  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://x/api/desktop/changes"))).status).toBe(401);
  });
});

describe("POST /api/desktop/changes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("records an admin's review of an open unexplained change and writes the audit entry", async () => {
    m.session.mockResolvedValue(admin);
    m.updateMany.mockResolvedValue({ count: 1 });
    const res = await post({ observedChangeId: "oc1", note: "Approved hotfix INC-412" });
    expect(res.status).toBe(200);
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "oc1", organizationId: "org1", explained: false, acknowledgedAt: null }, data: expect.objectContaining({ acknowledgedBy: "u1", acknowledgedNote: "Approved hotfix INC-412" }) });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "change.bypass_acknowledged", subjectId: "oc1", actorUserId: "u1" }));
  });

  it("refuses members who are not owners or admins", async () => {
    m.session.mockResolvedValue(viewer);
    const res = await post({ observedChangeId: "oc1", note: "Looks fine to me honestly" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("workspace_admin_required");
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("needs a real note and an open change", async () => {
    m.session.mockResolvedValue(admin);
    expect((await post({ observedChangeId: "oc1", note: "ok" })).status).toBe(422);
    m.updateMany.mockResolvedValue({ count: 0 });
    const res = await post({ observedChangeId: "oc1", note: "Already handled by Sam" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("observed_change_not_open");
  });

  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await post({ observedChangeId: "oc1", note: "Approved hotfix INC-412" })).status).toBe(401);
  });
});
