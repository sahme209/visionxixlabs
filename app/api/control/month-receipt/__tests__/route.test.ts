import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ ctx: vi.fn(), read: vi.fn(), audit: vi.fn(), isolated: vi.fn(() => false) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: h.ctx }));
vi.mock("@/lib/billing/monthReceiptRead", () => ({ readMonthReceipt: h.read }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: h.audit }));
vi.mock("@/lib/billing/isolatedApplication/runtime", () => ({ isolatedRuntimeRequested: h.isolated }));
import { GET } from "../route";
import { buildMonthReceipt } from "@/lib/billing/monthReceipt";

const receipt = buildMonthReceipt({
  purchases: [{ id: "p1", name: "AI credit pack", status: "paid", pricePaidCents: 5000, refundedAmountCents: 0, createdAt: new Date("2026-12-03T10:00:00Z"), onInvoice: false, confirmed: true }],
  aiSettledCents: 1234, servicesChargedCents: undefined,
});
const req = (q = "") => new NextRequest(`https://v19.test/api/control/month-receipt${q}`);
const admin = { isAuthenticated: true, organizationId: "o1", userId: "u9", roles: ["admin"] };

describe("GET /api/control/month-receipt", () => {
  beforeEach(() => { vi.clearAllMocks(); h.read.mockResolvedValue(receipt); h.audit.mockResolvedValue(undefined); h.isolated.mockReturnValue(false); });

  it("refuses signed-out people and members who are not owners or admins", async () => {
    h.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
    expect((await GET(req())).status).toBe(403);
    h.ctx.mockResolvedValue({ ...admin, roles: ["finance_viewer"] });
    expect((await GET(req())).status).toBe(403);
    expect(h.read).not.toHaveBeenCalled();
  });

  it("refuses a month outside the last 12, a bad format and isolated test accounts", async () => {
    h.ctx.mockResolvedValue(admin);
    expect((await GET(req("?month=2019-01"))).status).toBe(400);
    expect((await GET(req("?month=13-2026"))).status).toBe(400);
    expect((await GET(req("?format=xml"))).status).toBe(400);
    h.isolated.mockReturnValue(true);
    expect((await GET(req())).status).toBe(404);
    expect(h.read).not.toHaveBeenCalled();
  });

  it("downloads the month as CSV with the totals apart and records the export", async () => {
    h.ctx.mockResolvedValue(admin);
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(/v19-receipt-\d{4}-\d{2}\.csv/);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.text();
    expect(body).toContain(",paid_by_card,AI credit pack,3 Dec · paid by card,5000,50.00");
    expect(body).toContain("total_taken_from_balance,Total taken from your balance,already paid for by the balance,1234,12.34");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "audit.export", entityRef: "month_receipt" }));
  });

  it("reads the earlier month that was asked for", async () => {
    h.ctx.mockResolvedValue({ ...admin, roles: ["owner"] });
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const key = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
    const res = await GET(req(`?month=${key}&format=json`));
    expect(res.status).toBe(200);
    expect(h.read).toHaveBeenCalledWith("o1", expect.objectContaining({ key, start: prev, current: false }));
    expect((await res.json()).month).toBe(key);
  });

  it("says unavailable when the receipt can't be read, and still serves when the audit fails", async () => {
    h.ctx.mockResolvedValue(admin);
    h.read.mockRejectedValueOnce(new Error("db down"));
    expect((await GET(req())).status).toBe(503);
    h.audit.mockRejectedValueOnce(new Error("audit down"));
    expect((await GET(req())).status).toBe(200);
  });
});
