import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ session: vi.fn(), findMany: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.session }));
vi.mock("@/lib/db", () => ({ prisma: { aIUsageReservation: { findMany: mocks.findMany } } }));

const REF = "agent_msg_0b7d1a6e-6f9e-4c3a-9a51-2f6f5f0f1a2b";
const get = (ref: string) => import("../route").then(({ GET }) => GET(new NextRequest(`https://visionxixlabs.com/api/desktop/agent/receipts/${ref}`), { params: Promise.resolve({ ref }) }));

describe("Agent request receipt for the desktop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ userId: "u1", organizationId: "o1", role: "member" });
  });

  it("needs a desktop session", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await get(REF)).status).toBe(401);
  });

  it("refuses anything that is not an Agent request id, without reading", async () => {
    expect((await get("goal_123")).status).toBe(404);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("sums only this workspace's holds for the request and its model calls", async () => {
    mocks.findMany.mockResolvedValue([{ status: "settled", reservedCents: 20, settledCents: 3 }, { status: "pending_settlement", reservedCents: 9, settledCents: null }]);
    const response = await get(REF);
    expect(response.status).toBe(200);
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o1", OR: [{ correlationId: REF }, { correlationId: { startsWith: `${REF}:` } }] } }));
    const body = await response.json();
    expect(body.data).toMatchObject({ chargedCents: 3, settlingAtMostCents: 9, calls: 2 });
    expect(body.data.text).toContain("at most 9¢ more still settling");
  });

  it("says the receipt is unavailable rather than showing zero when the read fails", async () => {
    mocks.findMany.mockRejectedValue(new Error("db down"));
    const response = await get(REF);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("receipt_unavailable");
  });
});
