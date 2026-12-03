import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolve }));
vi.mock("@/lib/db", () => ({ prisma: { workspaceProfile: { findUnique: mocks.findUnique, upsert: mocks.upsert } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: mocks.audit }));

const put = (body: unknown) => new NextRequest("https://app.test/api/desktop/workspace/name", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("PUT /api/desktop/workspace/name", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolve.mockResolvedValue({ userId: "priya", organizationId: "ws_brightline", credentialKind: "desktop_session" });
    mocks.findUnique.mockResolvedValue(null);
    mocks.upsert.mockResolvedValue({});
    mocks.audit.mockResolvedValue(undefined);
  });

  it("lets an owner or admin name the workspace and audits it", async () => {
    const { PUT } = await import("../route");
    const res = await PUT(put({ name: "  Brightline   Payments " }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { name: "Brightline Payments" } });
    expect(mocks.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requireWorkspaceAdmin: true, requiredCapability: "members:manage", allowApiKey: false }));
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ where: { organizationId: "ws_brightline" }, create: { name: "Brightline Payments", updatedBy: "priya" } });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ kind: "workspace.renamed", subjectKind: "workspace", detailJson: { before: null, after: "Brightline Payments" } });
  });

  it("refuses people who are not owners or admins", async () => {
    mocks.resolve.mockResolvedValue(undefined);
    const { PUT } = await import("../route");
    const res = await PUT(put({ name: "Takeover" }));
    expect(res.status).toBe(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("refuses names that are too short, too long or contain control characters", async () => {
    const { PUT } = await import("../route");
    for (const name of ["x", "a".repeat(81), "bad\u0007name", 42]) {
      const res = await PUT(put({ name }));
      expect(res.status).toBe(422);
    }
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
