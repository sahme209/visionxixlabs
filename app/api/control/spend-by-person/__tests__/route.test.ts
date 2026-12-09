import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ ctx: vi.fn(), read: vi.fn(), audit: vi.fn(), isolated: vi.fn(() => false) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: h.ctx }));
vi.mock("@/lib/billing/spendByPersonFacts", () => ({ readSpendByPerson: h.read }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: h.audit }));
vi.mock("@/lib/billing/isolatedApplication/runtime", () => ({ isolatedRuntimeRequested: h.isolated }));
import { GET } from "../route";
import { spendByPerson } from "@/lib/billing/spendByPerson";

const spend = spendByPerson({ rows: [{ triggeredBy: "u1", settledCents: 1234, settledCalls: 3, pendingCalls: 1 }], members: [{ userId: "u1", email: "dana@acme.test" }] });
const req = (q = "") => new NextRequest(`https://v19.test/api/control/spend-by-person${q}`);
const admin = { isAuthenticated: true, organizationId: "o1", userId: "u9", roles: ["admin"] };

describe("GET /api/control/spend-by-person", () => {
  beforeEach(() => { vi.clearAllMocks(); h.read.mockResolvedValue(spend); h.audit.mockResolvedValue(undefined); h.isolated.mockReturnValue(false); });

  it("refuses signed-out people and members who are not owners or admins", async () => {
    h.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
    expect((await GET(req())).status).toBe(403);
    h.ctx.mockResolvedValue({ ...admin, roles: ["finance_viewer"] });
    expect((await GET(req())).status).toBe(403);
    expect(h.read).not.toHaveBeenCalled();
  });

  it("refuses a month outside the last 12 and a bad format", async () => {
    h.ctx.mockResolvedValue(admin);
    expect((await GET(req("?month=2019-01"))).status).toBe(400);
    expect((await GET(req("?month=13-2026"))).status).toBe(400);
    expect((await GET(req("?format=xml"))).status).toBe(400);
    expect(h.read).not.toHaveBeenCalled();
  });

  it("downloads this month as CSV and records the export", async () => {
    h.ctx.mockResolvedValue(admin);
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(/v19-ai-spend-by-person-\d{4}-\d{2}\.csv/);
    const body = await res.text();
    expect(body).toContain("dana@acme.test,member,1234,12.34,100,4,1");
    expect(h.read).toHaveBeenCalledWith("o1", expect.any(Date), expect.any(Date), "this month");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "audit.export", entityRef: "spend_by_person" }));
  });

  it("reads an earlier month with its own wording", async () => {
    h.ctx.mockResolvedValue({ ...admin, roles: ["owner"] });
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const key = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
    const res = await GET(req(`?month=${key}&format=json`));
    expect(res.status).toBe(200);
    expect(h.read.mock.calls[0][3]).toMatch(/^in [A-Z][a-z]+ \d{4}$/);
  });

  it("says unavailable instead of serving an empty file, and still serves when the audit fails", async () => {
    h.ctx.mockResolvedValue(admin);
    h.read.mockResolvedValueOnce(null);
    expect((await GET(req())).status).toBe(503);
    h.audit.mockRejectedValue(new Error("down"));
    expect((await GET(req())).status).toBe(200);
  });

  it("is not offered in an isolated test runtime", async () => {
    h.ctx.mockResolvedValue(admin);
    h.isolated.mockReturnValue(true);
    expect((await GET(req())).status).toBe(404);
  });
});
