import { describe, expect, it, vi } from "vitest";

const now = new Date("2026-12-08T12:00:00Z");
const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
const runtimeWheres: unknown[] = [];
let linesFail = false;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingApp: { findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => (where.id === "app1" && where.organizationId === "ws1" ? { id: "app1" } : null) },
    hostingTarget: { findMany: async () => [{ slot: "web-stg", environmentId: "e-stg" }] },
    environment: { findMany: async () => [{ id: "e-stg", name: "Staging" }] },
    hostingRollout: {
      findMany: async () => [
        { id: "new", environmentId: "e-stg", commitSha: "bbbbbbb222", status: "healthy", canaryState: null, startedAt: at(2.1), finishedAt: at(2), canaryEndedAt: null },
        { id: "old", environmentId: "e-stg", commitSha: "aaaaaaa111", status: "healthy", canaryState: null, startedAt: at(6.1), finishedAt: at(6), canaryEndedAt: null },
      ],
    },
    hostingErrorGroup: { findMany: async () => [{ id: "g1", title: "TypeError: x is undefined", status: "open", fingerprint: "0123456789abcdef", count: 40, firstRolloutId: "new" }] },
    hostingRuntimeLog: {
      groupBy: async ({ where }: { where: unknown }) => {
        runtimeWheres.push(where);
        if (linesFail) throw new Error("down");
        return [{ rolloutId: "new", _count: { _all: 80 } }, { rolloutId: "old", _count: { _all: 8 } }];
      },
    },
    hostingSlotSample: { aggregate: async () => ({ _sum: { requests: 1000, status5xx: 1 } }) },
  },
}));

import { appReleaseHealth } from "../hostingReleaseHealthStore";

describe("appReleaseHealth", () => {
  it("compares each release with the one before, scoped to the workspace", async () => {
    const h = (await appReleaseHealth("ws1", "app1", now))!;
    expect(Object.keys(h).sort()).toEqual(["new", "old"]);
    expect(h.new!.verdict).toBe("worse");
    expect(h.new!.errorRate).toBe(40);
    expect(h.new!.previousErrorRate).toBe(2);
    expect(h.new!.previous).toEqual({ id: "old", commitSha: "aaaaaaa111" });
    expect(h.new!.issues.map((i) => i.id)).toEqual(["g1"]);
    expect(h.new!.pill).toBe("1 new error · errors up 20×");
    expect(h.old!.verdict).toBe("first");
    const where = runtimeWheres[0] as { organizationId: string; level: string; OR: Array<{ rolloutId: string; slot: string }> };
    expect(where.organizationId).toBe("ws1"); expect(where.level).toBe("error");
    expect(where.OR.map((o) => [o.rolloutId, o.slot])).toEqual(expect.arrayContaining([["new", "web-stg"], ["old", "web-stg"]]));
  });

  it("refuses apps of other workspaces and odd ids", async () => {
    expect(await appReleaseHealth("ws2", "app1", now)).toBeNull();
    expect(await appReleaseHealth("ws1", "../x", now)).toBeNull();
  });

  it("says not known, never zero, when the logs can't be read", async () => {
    linesFail = true;
    const h = (await appReleaseHealth("ws1", "app1", now))!;
    linesFail = false;
    expect(h.new!.errorRate).toBeNull();
    // The 5xx share is still known, so it is compared on that alone.
    expect(h.new!.serverErrorShare).toBe(0.001);
    expect(h.new!.verdict).toBe("similar");
  });
});
