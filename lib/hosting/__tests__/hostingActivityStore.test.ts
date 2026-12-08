import { beforeEach, describe, expect, it, vi } from "vitest";

const audits = vi.fn();
const rollouts = vi.fn();
const app = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingApp: { findFirst: (a: unknown) => app(a) },
    hostingTarget: { findMany: async () => [{ id: "t1" }] },
    auditEvent: { findMany: (a: unknown) => audits(a) },
    hostingRollout: { findMany: (a: unknown) => rollouts(a) },
    environment: { findMany: async () => [{ id: "e1", name: "Production" }] },
    user: { findMany: async () => [{ id: "u1", name: null, email: "dana@acme.test" }] },
  },
}));

describe("appActivity", () => {
  beforeEach(() => { for (const f of [audits, rollouts, app]) f.mockReset(); app.mockResolvedValue({ id: "app1" }); });

  it("refuses another workspace's app", async () => {
    const { appActivity } = await import("../hostingActivityStore");
    app.mockResolvedValue(null);
    expect(await appActivity("org", "app1", null)).toBeNull();
    expect(await appActivity("org", "a/b", null)).toBeNull();
  });

  it("reads only this app's entries, names people and pages by time", async () => {
    const { appActivity } = await import("../hostingActivityStore");
    audits.mockResolvedValue([{ id: "a1", kind: "hosting.target_set", summary: "acme/web in Production now runs on s1", outcome: "ok", actorUserId: "u1", createdAt: new Date("2026-12-08T05:00:00Z") }]);
    rollouts.mockResolvedValue([{ id: "r1", kind: "release", status: "healthy", environmentId: "e1", commitSha: "abc1234ffff", branch: "main", createdAt: new Date("2026-12-08T06:00:00Z"), triggeredByUserId: "u1", reason: null }]);
    const before = new Date("2026-12-09T00:00:00Z");
    const page = await appActivity("org", "app1", before);
    expect(audits).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "org", subjectId: { in: ["app1", "t1"] }, createdAt: { lt: before } }) }));
    expect(rollouts).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ appId: "app1", organizationId: "org" }) }));
    expect(page!.entries.map((e) => [e.title, e.who])).toEqual([["Deployed abc1234 to Production", "dana"], ["Set where an environment runs", "dana"]]);
    expect(page!.next).toBeNull();
  });
});
