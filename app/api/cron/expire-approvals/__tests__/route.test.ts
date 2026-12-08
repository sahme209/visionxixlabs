// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { axiomApprovalItem: { findMany: m.findMany, updateMany: m.updateMany } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
import { GET } from "../route";

const call = (auth?: string) => GET(new NextRequest("https://visionxixlabs.com/api/cron/expire-approvals", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => { vi.clearAllMocks(); process.env.CRON_SECRET = "cron-test"; m.audit.mockResolvedValue(undefined); });

describe("expire-approvals cron", () => {
  it("refuses with 503 when no secret is configured", async () => {
    delete process.env.CRON_SECRET;
    expect((await call("Bearer ")).status).toBe(503);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it("never overwrites an item decided after it was read", async () => {
    m.findMany.mockResolvedValue([{ id: "a", organizationId: "o", title: "A" }, { id: "b", organizationId: "o", title: "B" }]);
    // "a" was approved in between: the guarded write touches nothing.
    m.updateMany.mockImplementation(async ({ where }: { where: { id?: string; status: string } }) =>
      ({ count: where.id === "a" ? 0 : 1 }));
    const res = await call("Bearer cron-test");
    const body = await res.json();
    expect(body.expired).toBe(1);
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "a", status: "pending" }, data: { status: "expired" } });
    expect(m.audit).toHaveBeenCalledTimes(1);
    expect(m.audit.mock.calls[0][0].entityRef).toBe("approval:b");
  });

  it("keeps expiring and auditing when one write fails", async () => {
    m.findMany.mockResolvedValue([{ id: "a", organizationId: "o", title: "A" }, { id: "b", organizationId: "o", title: "B" }]);
    m.updateMany.mockImplementation(async ({ where }: { where: { id?: string; status: string } }) => {
      if (where.id === "a") throw new Error("db hiccup");
      return { count: 1 };
    });
    const body = await (await call("Bearer cron-test")).json();
    expect(body).toMatchObject({ expired: 1, failed: 1, reactivated: 1 });
    expect(m.audit).toHaveBeenCalledTimes(1);
    expect(m.audit.mock.calls[0][0].entityRef).toBe("approval:b");
  });

  it("reactivates snoozed items even when nothing is stale", async () => {
    m.findMany.mockResolvedValue([]);
    m.updateMany.mockResolvedValue({ count: 3 });
    const body = await (await call("Bearer cron-test")).json();
    expect(body).toMatchObject({ expired: 0, reactivated: 3 });
    expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: "snoozed" }) }));
  });
});
