import { describe, expect, it } from "vitest";
import { productUsage, type UsageExecution } from "../productUsage";

const now = new Date("2026-12-05T12:00:00Z");
const ex = (org: string, at: string, conclusion: string | null, extra: Partial<UsageExecution> = {}): UsageExecution => ({ org, at, status: conclusion ? "completed" : "in_progress", conclusion, source: "desktop", rollback: false, ...extra });

describe("productUsage", () => {
  it("counts deployments, success, rollbacks and workspaces per period", () => {
    const u = productUsage({
      executions: [
        ex("a", "2026-12-04T10:00:00Z", "success"), ex("a", "2026-12-04T11:00:00Z", "failure"), ex("b", "2026-12-01T10:00:00Z", "success", { source: "agent", rollback: true }),
        ex("b", "2026-12-05T11:00:00Z", null), ex("c", "2026-10-20T10:00:00Z", "success"), ex("c", "2025-01-01T00:00:00Z", "success"),
      ],
      servers: [], apps: [], rollouts: [],
    }, now);
    expect(u.last30).toEqual({ deployments: 4, succeeded: 2, failed: 1, rollbacks: 1, workspaces: 2 });
    expect(u.prev30.deployments).toBe(1);
    expect(u.successRate).toBe(0.667);
    expect(u.bySource).toEqual([{ source: "desktop", count: 3 }, { source: "agent", count: 1 }]);
    expect(u.daily).toHaveLength(30);
    expect(u.daily.find((d) => d.day === "2026-12-04")).toEqual({ day: "2026-12-04", count: 2, failed: 1 });
    expect(u.topWorkspaces[0]).toEqual({ org: "a", deployments: 2, failed: 1 });
  });

  it("summarises hosting servers, apps and rollouts", () => {
    const u = productUsage({
      executions: [],
      servers: [
        { org: "a", status: "active", lastSeenAt: "2026-12-05T11:55:00Z" }, { org: "a", status: "active", lastSeenAt: "2026-12-05T09:00:00Z" },
        { org: "b", status: "pending", lastSeenAt: null }, { org: "c", status: "revoked", lastSeenAt: null },
      ],
      apps: [{ org: "a" }, { org: "a" }],
      rollouts: [
        { org: "a", at: "2026-12-05T10:00:00Z", status: "healthy", kind: "release", repo: "a/web", reason: null },
        { org: "a", at: "2026-12-04T10:00:00Z", status: "failed", kind: "preview", repo: "a/web", reason: "health check failed" },
        { org: "a", at: "2026-09-01T10:00:00Z", status: "failed", kind: "release", repo: "a/web", reason: "old" },
      ],
    }, now);
    expect(u.successRate).toBeNull();
    expect(u.hosting).toMatchObject({ serversOnline: 1, serversQuiet: 1, serversPending: 1, workspacesHosting: 1, apps: 2, rollouts30: 2, previews30: 1, healthy30: 1, failed30: 1 });
    expect(u.hosting.recentFailures).toEqual([{ org: "a", at: "2026-12-04T10:00:00Z", repo: "a/web", reason: "health check failed", kind: "preview" }]);
  });
});
