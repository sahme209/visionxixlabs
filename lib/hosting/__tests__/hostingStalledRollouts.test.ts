import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const db = vi.hoisted(() => ({ servers: [] as Row[], rollouts: [] as Row[], executions: [] as Row[], alerts: [] as Row[], github: [] as string[], failOn: null as string | null }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  hostingServer: { findMany: async () => db.servers.map((s) => ({ id: s.id, lastSeenAt: s.lastSeenAt })) },
  hostingRollout: {
    findMany: async ({ where }: Row) => db.rollouts.filter((r) => where.serverId.in.includes(r.serverId) && where.status.in.includes(r.status) && r.updatedAt < where.updatedAt.lt),
    updateMany: async ({ where, data }: Row) => {
      if (where.id === db.failOn) throw new Error("db down");
      const rows = db.rollouts.filter((r) => r.id === where.id && r.status === where.status);
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  },
  deploymentExecution: {
    findFirst: async ({ where }: Row) => db.executions.find((e) => e.id === where.id) ?? null,
    updateMany: async ({ where, data }: Row) => { const rows = db.executions.filter((e) => e.id === where.id && e.status === where.status); rows.forEach((e) => Object.assign(e, data)); return { count: rows.length }; },
  },
} }));
vi.mock("@/lib/hosting/hostingAlertsStore", () => ({ alertOnFailedDeploy: async (...args: unknown[]) => { db.alerts.push(args); }, alertOnEvent: async () => undefined, alertOnTraffic: async () => undefined }));
vi.mock("@/lib/hosting/hostingGitHubStore", () => ({ reportRolloutToGitHub: async (_org: string, id: string) => { db.github.push(id); } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async () => undefined }));
vi.mock("@/lib/releaseops/deploymentOutcomeEvents", () => ({ announceDeploymentOutcome: async () => undefined }));

import { failStalledRollouts } from "../hostingStore";
import { ROLLOUT_STALLED_REASON } from "../hostingKernel";

const now = new Date("2026-12-08T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const rollout = (id: string, extra: Row = {}) => ({ id, organizationId: "org", serverId: "srv", slot: "web", kind: "release", commitSha: "a".repeat(40), status: "building", executionId: `ex_${id}`, builtImageId: null, updatedAt: ago(90), ...extra });

beforeEach(() => {
  db.servers = [{ id: "srv", lastSeenAt: ago(45) }];
  db.rollouts = [];
  db.executions = [];
  db.alerts = [];
  db.github = [];
  db.failOn = null;
});

describe("failStalledRollouts", () => {
  it("closes a deploy stuck on a silent server and completes its deployment as failed", async () => {
    db.rollouts = [rollout("r1")];
    db.executions = [{ id: "ex_r1", organizationId: "org", status: "in_progress", repositoryFullName: "acme/web", environmentId: "env" }];
    expect(await failStalledRollouts(now)).toEqual({ failed: 1 });
    expect(db.rollouts[0]).toMatchObject({ status: "failed", reason: ROLLOUT_STALLED_REASON, finishedAt: now });
    expect(db.executions[0]).toMatchObject({ status: "completed", conclusion: "failure" });
    expect(db.alerts).toHaveLength(1);
    expect(db.github).toEqual(["r1"]);
  });
  it("leaves deploys alone while the server keeps reporting, however long they take", async () => {
    db.servers = [{ id: "srv", lastSeenAt: ago(2) }];
    db.rollouts = [rollout("r1", { updatedAt: ago(300) })];
    expect(await failStalledRollouts(now)).toEqual({ failed: 0 });
    expect(db.rollouts[0]!.status).toBe("building");
  });
  it("raises no deploy alert for a preview, and keeps going when one rollout fails to close", async () => {
    db.rollouts = [rollout("bad"), rollout("p1", { kind: "preview", executionId: null })];
    db.failOn = "bad";
    expect(await failStalledRollouts(now)).toEqual({ failed: 1 });
    expect(db.rollouts.find((r) => r.id === "p1")!.status).toBe("failed");
    expect(db.alerts).toHaveLength(0);
  });
});
