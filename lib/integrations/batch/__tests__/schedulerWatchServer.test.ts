import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ connections: vi.fn(), incidents: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(), load: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { tenantIntegrationConnection: { findMany: io.connections }, deploymentIncident: { findMany: io.incidents, createMany: io.createMany, updateMany: io.updateMany } } }));
vi.mock("../batchConnection", () => ({ loadBatchScheduler: io.load }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: io.audit }));
vi.mock("../batchProviders", () => ({ BATCH_PROVIDERS: ["prefect", "dagster"], isBatchProvider: (v: unknown) => v === "prefect" || v === "dagster", BATCH_DESCRIPTORS: { prefect: { label: "Prefect" }, dagster: { label: "Dagster" } } }));

import { sweepSchedulerWatch } from "../schedulerWatchServer";
import { schedulerIncidentId } from "../schedulerWatch";

const now = new Date("2030-01-02T12:00:00Z");
const failed = { id: "r1", state: "FAILED", normalized: "failed", startedAt: "2030-01-02T11:00:00Z", endedAt: "2030-01-02T11:10:00Z" };
const job = (id: string, lastRun: unknown) => ({ id, name: id, paused: false, canTrigger: true, canPause: true, detail: null, lastRun });
const watching = (jobs: unknown[]) => ({ scheduler: { listJobs: async () => jobs }, connectionId: "c", metadata: { pageOnFailure: true } });

describe("scheduler watch sweep", () => {
  beforeEach(() => {
    vi.resetAllMocks(); vi.unstubAllEnvs();
    io.connections.mockResolvedValue([{ organizationId: "org1", provider: "prefect" }]);
    io.incidents.mockResolvedValue([]); io.createMany.mockResolvedValue({ count: 1 }); io.updateMany.mockResolvedValue({ count: 1 }); io.audit.mockResolvedValue(undefined);
  });

  it("only reads connections that asked for paging", async () => {
    io.load.mockResolvedValue(watching([]));
    await sweepSchedulerWatch(now);
    expect(io.connections.mock.calls[0][0].where).toMatchObject({ status: "active", revokedAt: null, scopesJson: { path: ["pageOnFailure"], equals: true } });
  });
  it("opens one medium incident for a failed job and records it", async () => {
    io.load.mockResolvedValue(watching([job("nightly", failed), job("ok", { ...failed, normalized: "succeeded" })]));
    const r = await sweepSchedulerWatch(now);
    expect(r).toMatchObject({ connections: 1, opened: 1, resolved: 0, unreadable: 0 });
    expect(io.createMany).toHaveBeenCalledTimes(1);
    expect(io.createMany.mock.calls[0][0]).toMatchObject({ skipDuplicates: true, data: [{ id: schedulerIncidentId("org1", "prefect", "nightly", "r1"), organizationId: "org1", releaseId: "prefect:nightly", severity: "medium", status: "open", title: "Prefect job nightly failed", reportedByUserId: "v19_scheduler_watch" }] });
    expect(io.audit.mock.calls[0][1]).toMatchObject({ kind: "batch.scheduler_incident_opened", actorUserId: null });
  });
  it("does not count or record an incident a person already closed for that run", async () => {
    io.load.mockResolvedValue(watching([job("nightly", failed)])); io.createMany.mockResolvedValue({ count: 0 });
    const r = await sweepSchedulerWatch(now);
    expect(r.opened).toBe(0);
    expect(io.audit).not.toHaveBeenCalled();
  });
  it("resolves the incident when the job's latest run succeeds", async () => {
    io.load.mockResolvedValue(watching([job("nightly", { ...failed, id: "r2", normalized: "succeeded" })]));
    io.incidents.mockResolvedValue([{ id: "schinc_a", releaseId: "prefect:nightly" }]);
    const r = await sweepSchedulerWatch(now);
    expect(r.resolved).toBe(1);
    expect(io.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "schinc_a", organizationId: "org1", status: { in: ["open", "mitigated"] } }, data: { status: "resolved", resolvedAt: now } });
  });
  it("opens and resolves nothing when the scheduler can't be read, and still visits the next one", async () => {
    io.connections.mockResolvedValue([{ organizationId: "org1", provider: "prefect" }, { organizationId: "org2", provider: "dagster" }]);
    io.load.mockImplementation(async (org: string) => { if (org === "org1") throw new Error("scheduler_timeout"); return watching([job("j", failed)]); });
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await sweepSchedulerWatch(now);
    err.mockRestore();
    expect(r).toMatchObject({ unreadable: 1, connections: 1, opened: 1 });
  });
  it("skips a connection whose paging was switched off between the list and the read", async () => {
    io.load.mockResolvedValue({ ...watching([job("j", failed)]), metadata: { pageOnFailure: false } });
    const r = await sweepSchedulerWatch(now);
    expect(r).toMatchObject({ connections: 0, opened: 0 });
    expect(io.createMany).not.toHaveBeenCalled();
  });
  it("does nothing when switched off", async () => {
    vi.stubEnv("V19_SCHEDULER_WATCH", "off");
    expect(await sweepSchedulerWatch(now)).toMatchObject({ connections: 0, opened: 0 });
    expect(io.connections).not.toHaveBeenCalled();
  });
});
