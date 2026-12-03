import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), verify: vi.fn(), seal: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/audit/sealService", () => ({ verifyOrganizationAudit: m.verify, sealOrganizationAudit: m.seal }));

const req = (method = "GET") => new NextRequest("https://app.test/api/desktop/audit/integrity", { method });

describe("desktop audit integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.resolve.mockResolvedValue({ userId: "u", organizationId: "org-1", role: "read_only", capabilities: [] });
    m.verify.mockResolvedValue({ intact: true, verdicts: [], sealCount: 3, unsealedCount: 0, allSealed: true, signingKeyConfigured: false });
  });

  it("lets any member verify their own workspace's chain", async () => {
    const { GET } = await import("../route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(m.verify).toHaveBeenCalledWith("org-1");
    expect((await res.json()).data).toMatchObject({ intact: true, sealCount: 3, canSeal: false });
  });

  it("lets only owners and admins seal", async () => {
    const { POST } = await import("../route");
    m.resolve.mockResolvedValueOnce(undefined);
    expect((await POST(req("POST"))).status).toBe(403);
    expect(m.seal).not.toHaveBeenCalled();
    m.seal.mockResolvedValue({ ok: true, sealed: { sequence: 4, eventCount: 7, sealHash: "h", toCreatedAt: new Date(0) } });
    const res = await POST(req("POST"));
    expect(res.status).toBe(200);
    expect(m.resolve).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ requireWorkspaceAdmin: true }));
    expect((await res.json()).data.sealed).toMatchObject({ sequence: 4, eventCount: 7 });
  });
});
