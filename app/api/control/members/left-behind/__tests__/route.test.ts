import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ ctx: vi.fn(), tidy: vi.fn(), audit: vi.fn(), same: vi.fn(() => true) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: h.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: h.same }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: h.audit }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/iam/leftBehindTidy", () => ({ tidyLeftBehind: h.tidy }));
import { POST } from "../route";

const admin = { isAuthenticated: true, organizationId: "o1", userId: "u9", email: "ann@acme.test", roles: ["admin"] };
const json = (body: unknown) => new NextRequest("https://v19.test/api/control/members/left-behind", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const form = (person: string) => new NextRequest("https://v19.test/api/control/members/left-behind", { method: "POST", body: new URLSearchParams({ person }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
const done = { handoffs: 1, goals: 0, routines: 2, slots: 0, keys: 1 };

describe("POST /api/control/members/left-behind", () => {
  beforeEach(() => { vi.clearAllMocks(); h.same.mockReturnValue(true); h.ctx.mockResolvedValue(admin); h.audit.mockResolvedValue(undefined); h.tidy.mockResolvedValue({ ok: true, who: "bob@acme.test", done }); });

  it("refuses cross-origin posts and people without a workspace", async () => {
    h.same.mockReturnValue(false);
    expect((await POST(json({ person: "u_bob" }))).status).toBe(403);
    h.same.mockReturnValue(true);
    h.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
    expect((await POST(json({ person: "u_bob" }))).status).toBe(403);
    expect(h.tidy).not.toHaveBeenCalled();
  });

  it("passes the membership role, not an elevation, and audits what it did", async () => {
    h.ctx.mockResolvedValue({ ...admin, roles: ["owner", "operator"] });
    const res = await POST(json({ person: "u_bob" }));
    expect(res.status).toBe(200);
    expect(h.tidy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ person: "u_bob", actor: expect.objectContaining({ membershipRole: "operator", label: "ann@acme.test" }) }));
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "members.left_behind_tidied", entityRef: "user:bob@acme.test", detail: done }));
  });

  it("maps refusals and still answers when the audit write fails", async () => {
    h.tidy.mockResolvedValueOnce({ ok: false, error: "still_a_member" });
    expect((await POST(json({ person: "u_bob" }))).status).toBe(409);
    h.tidy.mockResolvedValueOnce({ ok: false, error: "not_allowed" });
    expect((await POST(json({ person: "u_bob" }))).status).toBe(403);
    expect((await POST(json({}))).status).toBe(400);
    h.audit.mockRejectedValueOnce(new Error("down"));
    expect((await POST(json({ person: "u_bob" }))).status).toBe(200);
  });

  it("sends form posts back to Members with the counts", async () => {
    const res = await POST(form("u_bob"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/control/members?notice=left_behind_tidied&h=1&g=0&r=2&s=0&k=1#left-behind");
    h.tidy.mockRejectedValueOnce(new Error("db"));
    expect((await POST(form("u_bob"))).headers.get("location")).toContain("error=tidy_unavailable");
  });
});
