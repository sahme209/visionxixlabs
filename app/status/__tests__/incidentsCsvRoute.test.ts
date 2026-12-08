import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { statusIncident: { findMany: (...a: unknown[]) => findMany(...a) } } }));

import { GET } from "../incidents.csv/route";

describe("/status/incidents.csv ?since=", () => {
  beforeEach(() => findMany.mockReset().mockResolvedValue([]));

  it("refuses a malformed date instead of serving the full list", async () => {
    const res = await GET(new Request("https://visionxixlabs.com/status/incidents.csv?since=last-week"));
    expect(res.status).toBe(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("queries from the reviewer's date and names the file after it", async () => {
    const res = await GET(new Request("https://visionxixlabs.com/status/incidents.csv?since=2026-12-01"));
    expect(res.status).toBe(200);
    const where = findMany.mock.calls[0][0].where.startedAt.gte as Date;
    expect(where.getTime()).toBeGreaterThanOrEqual(Math.min(Date.parse("2026-12-01T00:00:00Z"), Date.now() - 365 * 86_400_000));
    expect(res.headers.get("content-disposition")).toContain("v19-incidents-since-2026-12-01-");
  });

  it("still serves the full 12 months without since", async () => {
    const res = await GET(new Request("https://visionxixlabs.com/status/incidents.csv"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).not.toContain("since");
  });
});
