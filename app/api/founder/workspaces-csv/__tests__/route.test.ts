// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ founder: vi.fn(), customers: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/founder/founderAccess", () => ({ founderContext: m.founder }));
vi.mock("@/lib/founder/founderWorkspace", () => ({ readCustomers: m.customers }));
import { GET } from "../route";
const get = (q = "") => GET(new NextRequest(`http://localhost/api/founder/workspaces-csv${q}`));
const row = (id: string, paying: boolean) => ({ organizationId: id, score: 90, band: "healthy", reasons: [], paying, tier: paying ? "pro" : null, lastActiveAt: null, deployments30: 0, aiCalls30: 0, members: 1, createdAt: "2026-01-01T00:00:00.000Z", planStatus: null, paid12mCents: 0 });
beforeEach(() => { vi.clearAllMocks(); m.founder.mockResolvedValue({ email: "f@x.test" }); m.customers.mockResolvedValue([row("org_a", true), row("org_b", false)]); });

describe("/api/founder/workspaces-csv", () => {
  it("is invisible to anyone who is not the founder", async () => {
    m.founder.mockResolvedValue(null);
    const res = await get();
    expect(res.status).toBe(404);
    expect(m.customers).not.toHaveBeenCalled();
  });
  it("returns the filtered list as a private CSV download", async () => {
    const res = await get("?filter=paying&sort=paid");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toMatch(/v19-workspaces-paying-\d{4}-\d{2}-\d{2}\.csv/);
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1].startsWith("org_a,")).toBe(true);
  });
  it("ignores unknown filters and answers 503 when records cannot be read", async () => {
    expect((await (await get("?filter=__proto__")).text()).trimEnd().split("\r\n")).toHaveLength(3);
    m.customers.mockResolvedValue(null);
    expect((await get()).status).toBe(503);
  });
});
