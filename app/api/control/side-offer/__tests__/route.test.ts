import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ ctx: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/billing/sideOfferRead", () => ({ readSideOffers: m.read }));

import { GET } from "../route";

beforeEach(() => { m.ctx.mockReset(); m.read.mockReset(); });

describe("GET /api/control/side-offer", () => {
  it("needs a workspace member", async () => {
    m.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
    expect((await GET()).status).toBe(403);
    expect(m.read).not.toHaveBeenCalled();
  });

  it("reads paid cards only for owners and admins", async () => {
    m.read.mockResolvedValue([]);
    m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org", userId: "u", email: "a@acme.example", roles: ["member"] });
    await GET();
    expect(m.read).toHaveBeenLastCalledWith("org", { canManage: false });
    m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org", userId: "u", email: "a@acme.example", roles: ["admin"] });
    await GET();
    expect(m.read).toHaveBeenLastCalledWith("org", { canManage: true });
  });

  it("a failed read shows no card rather than an error", async () => {
    m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org", userId: "u", email: "a@acme.example", roles: ["owner"] });
    m.read.mockRejectedValue(new Error("db down"));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, offers: [] });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
