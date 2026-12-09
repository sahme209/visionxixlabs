import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  agentJob: { findMany: vi.fn(), findFirst: vi.fn() },
  statusSample: { findFirst: vi.fn() },
  auditLog: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/supportAgent/jobs.server", () => ({ processContactJobs: vi.fn() }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ liveSupportDeps: vi.fn(), sendSupportEmail: vi.fn() }));
vi.mock("@/lib/status/statusSample.server", () => ({ takeStatusSample: vi.fn() }));
vi.mock("../customerNotices.server", () => ({ CUSTOMER_NOTICES_HEARTBEAT: "customer_notices_heartbeat", runCustomerNotices: vi.fn() }));
vi.mock("@/lib/founder/founderSupport", () => ({ readSupportOverview: vi.fn() }));
vi.mock("@/lib/founder/founderWorkspace", () => ({ readCustomers: vi.fn() }));
vi.mock("@/lib/engine/engineAlerts.server", () => ({ alertEngineJobs: vi.fn() }));

import { gatherOpsFacts } from "../opsWatchdog.server";

const NOW = new Date("2026-12-09T12:00:00Z");

describe("ops watchdog fact gathering", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.agentJob.findMany.mockReset().mockResolvedValue([]);
    db.agentJob.findFirst.mockReset().mockResolvedValue(null);
    db.statusSample.findFirst.mockReset().mockResolvedValue({ takenAt: new Date("2026-12-09T11:30:00Z") });
    db.auditLog.findFirst.mockReset().mockResolvedValue({ createdAt: new Date("2026-12-09T02:00:00Z") });
  });

  it("reads everything with no unread list when all reads work", async () => {
    const f = await gatherOpsFacts(NOW);
    expect(f.unread).toBeUndefined();
    expect(f.lastStatusSampleAt).toEqual(new Date("2026-12-09T11:30:00Z"));
  });

  it("one failed read marks only its own check as unread and keeps the rest", async () => {
    db.statusSample.findFirst.mockRejectedValue(new Error("timeout"));
    const f = await gatherOpsFacts(NOW);
    expect(f.unread).toEqual(["status_sampling"]);
    expect(f.lastCustomerNoticesRunAt).toEqual(new Date("2026-12-09T02:00:00Z"));
  });

  it("failed job-list reads are unread, not empty lists", async () => {
    db.agentJob.findMany.mockRejectedValue(new Error("db down"));
    const f = await gatherOpsFacts(NOW);
    expect(f.unread).toEqual(["support_jobs_stuck", "support_jobs_failed"]);
    expect(f.runningSupportJobs).toEqual([]);
  });
});
