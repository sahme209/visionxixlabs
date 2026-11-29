import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ ctx: vi.fn(), read: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: h.ctx }));
vi.mock("@/lib/iam/accessReviewRead", () => ({ readAccessReview: h.read }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: h.audit }));
import { GET } from "../route";

const review = { generatedAt: "2026-11-29T00:00:00.000Z", unusedRevokeDays: 90, members: [], totals: { keep: 0, revoke: 0, investigate: 0 }, truncated: false };
const req = (q = "") => new NextRequest(`https://v19.test/api/control/access-review${q}`);

describe("GET /api/control/access-review", () => {
  beforeEach(() => { vi.clearAllMocks(); h.read.mockResolvedValue(review); h.audit.mockResolvedValue(undefined); });
  it("refuses members who are not owners or admins", async () => {
    h.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o1", userId: "u1", roles: ["operator"] });
    expect((await GET(req())).status).toBe(403);
    expect(h.read).not.toHaveBeenCalled();
  });
  it("refuses signed-out requests", async () => {
    h.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
    expect((await GET(req())).status).toBe(403);
  });
  it("validates the window and downloads CSV for an admin, recording the export", async () => {
    h.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o1", userId: "u1", roles: ["admin"] });
    expect((await GET(req("?days=7"))).status).toBe(400);
    const res = await GET(req("?days=180"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(h.read).toHaveBeenCalledWith("o1", expect.any(Date), 180);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "audit.export", entityRef: "access_review" }));
  });
  it("still serves the review when the audit write fails", async () => {
    h.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o1", userId: "u1", roles: ["owner"] });
    h.audit.mockRejectedValue(new Error("down"));
    const res = await GET(req("?format=json"));
    expect(res.status).toBe(200);
    expect(JSON.parse(await res.text()).totals).toEqual(review.totals);
  });
});
