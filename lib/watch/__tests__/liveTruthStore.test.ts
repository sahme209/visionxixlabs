import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  watchService: { findFirst: vi.fn(), findMany: vi.fn() },
  liveTruthSource: { findFirst: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  liveTruthReading: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  environment: { findMany: vi.fn() },
}));
const m = vi.hoisted(() => ({ audit: vi.fn(), releasesAt: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("../watchStore", () => ({ releasesAt: m.releasesAt }));

import { checkNow, readLiveTruth, runLiveTruth, saveSource, servingNow } from "../liveTruthStore";

const A = "3f2a91c7d4e5b6a7c8d9e0f1a2b3c4d5e6f7a8b9";
const B = "9b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c";
const ctx = { organizationId: "org1", userId: "u1" };
const service = { id: "svc1", organizationId: "org1", name: "api", environmentId: "env_prod", repositoryFullName: "acme/api" };
const source = { serviceId: "svc1", organizationId: "org1", versionUrl: "https://api.example.com/version", headerName: null, lastReadAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  m.releasesAt.mockResolvedValue({ current: { executionId: "ex2", commitSha: A, liveSince: new Date(Date.now() - 60 * 60_000) }, previous: { executionId: "ex1", commitSha: B, liveSince: new Date(Date.now() - 600 * 60_000) } });
  db.liveTruthSource.updateMany.mockResolvedValue({ count: 1 });
  db.liveTruthReading.deleteMany.mockResolvedValue({ count: 0 });
});

describe("saveSource", () => {
  it("refuses an address it may not read and a service from another workspace", async () => {
    expect(await saveSource(ctx, "svc1", { versionUrl: "http://api.example.com/version" })).toEqual({ ok: false, error: "url_invalid" });
    db.watchService.findFirst.mockResolvedValue(null);
    expect(await saveSource(ctx, "svc1", { versionUrl: "https://api.example.com/version" })).toEqual({ ok: false, error: "not_found" });
    expect(db.watchService.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "svc1", organizationId: "org1" } }));
    expect(db.liveTruthSource.upsert).not.toHaveBeenCalled();
  });
  it("saves and audits the host only", async () => {
    db.watchService.findFirst.mockResolvedValue({ id: "svc1", name: "api" });
    expect(await saveSource(ctx, "svc1", { versionUrl: "https://api.example.com/version?token=x" })).toEqual({ ok: true });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "live_truth.source_saved", detailJson: { host: "api.example.com", header: null } }));
  });
});

describe("checkNow", () => {
  it("reads once, records the reading and audits the first mismatch for the release", async () => {
    db.watchService.findFirst.mockResolvedValue(service);
    db.liveTruthSource.findUnique.mockResolvedValue(source);
    db.liveTruthReading.findFirst.mockResolvedValue({ verdict: "matches" });
    const read = vi.fn().mockResolvedValue({ kind: "response", status: 200, header: null, body: JSON.stringify({ commit: B }) });
    const r = await checkNow(ctx, "svc1", read);
    expect(r).toMatchObject({ ok: true, truth: { verdict: "serving_previous" } });
    expect(read).toHaveBeenCalledWith({ versionUrl: source.versionUrl, headerName: null });
    expect(db.liveTruthReading.create).toHaveBeenCalledWith({ data: expect.objectContaining({ servedSha: B, claimedExecutionId: "ex2", verdict: "serving_previous" }) });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "live_truth.mismatch", subjectId: "svc1" }));
  });
  it("does not audit again while the same release keeps mismatching", async () => {
    db.watchService.findFirst.mockResolvedValue(service);
    db.liveTruthSource.findUnique.mockResolvedValue(source);
    db.liveTruthReading.findFirst.mockResolvedValue({ verdict: "serving_previous" });
    await checkNow(ctx, "svc1", vi.fn().mockResolvedValue({ kind: "response", status: 200, header: null, body: B }));
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("refuses within a minute of the last reading, and when someone else claimed it first", async () => {
    db.watchService.findFirst.mockResolvedValue(service);
    db.liveTruthSource.findUnique.mockResolvedValue({ ...source, lastReadAt: new Date() });
    expect(await checkNow(ctx, "svc1", vi.fn())).toEqual({ ok: false, error: "read_recently" });
    db.liveTruthSource.findUnique.mockResolvedValue(source);
    db.liveTruthSource.updateMany.mockResolvedValue({ count: 0 });
    const read = vi.fn();
    expect(await checkNow(ctx, "svc1", read)).toEqual({ ok: false, error: "read_recently" });
    expect(read).not.toHaveBeenCalled();
  });
  it("says when no address is set", async () => {
    db.watchService.findFirst.mockResolvedValue(service);
    db.liveTruthSource.findUnique.mockResolvedValue(null);
    expect(await checkNow(ctx, "svc1", vi.fn())).toEqual({ ok: false, error: "no_source" });
  });
});

describe("runLiveTruth", () => {
  it("reads due sources once each and keeps going when one fails", async () => {
    db.liveTruthSource.findMany.mockResolvedValue([source, { ...source, serviceId: "svc2" }]);
    db.watchService.findMany.mockResolvedValue([service, { ...service, id: "svc2" }]);
    db.liveTruthReading.findFirst.mockResolvedValue(null);
    const read = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ kind: "response", status: 200, header: null, body: A });
    expect(await runLiveTruth({ read })).toEqual({ ran: 1, mismatched: 0, pruned: 0 });
  });
  it("never fails a run because pruning old readings failed", async () => {
    db.liveTruthSource.findMany.mockResolvedValue([]);
    db.liveTruthReading.deleteMany.mockRejectedValueOnce(new Error("db down"));
    expect(await runLiveTruth({ read: vi.fn() })).toEqual({ ran: 0, mismatched: 0, pruned: 0 });
  });
});

describe("readLiveTruth", () => {
  it("says not known when a service has no address, and never claims a match without a reading", async () => {
    db.watchService.findMany.mockResolvedValue([service]);
    db.liveTruthSource.findMany.mockResolvedValue([]);
    db.environment.findMany.mockResolvedValue([{ id: "env_prod", name: "Production" }]);
    const [row] = await readLiveTruth("org1");
    expect(row).toMatchObject({ service: "api", environmentName: "Production", source: null, truth: { verdict: "not_known", claimedSha: A } });
  });
});

describe("servingNow", () => {
  it("answers for the repository's service in that environment from stored readings", async () => {
    db.watchService.findMany.mockResolvedValue([{ id: "svc1", name: "api", repositoryFullName: "acme/api" }]);
    db.liveTruthSource.findFirst.mockResolvedValue({ serviceId: "svc1" });
    db.liveTruthReading.findFirst.mockResolvedValue({ at: new Date(Date.now() - 60_000), servedSha: B, failure: null });
    const r = await servingNow("org1", "env_prod", "github:acme/api");
    expect(db.watchService.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", environmentId: "env_prod", repositoryFullName: { in: ["acme/api", "github:acme/api"] } } }));
    expect(r).toMatchObject({ service: "api", truth: { verdict: "serving_previous" } });
  });

  it("says nothing when there is no service or no version address", async () => {
    db.watchService.findMany.mockResolvedValue([]);
    expect(await servingNow("org1", "env_prod", "acme/api")).toBeNull();
    db.watchService.findMany.mockResolvedValue([{ id: "svc1", name: "api", repositoryFullName: "acme/api" }]);
    db.liveTruthSource.findFirst.mockResolvedValue(null);
    expect(await servingNow("org1", "env_prod", "acme/api")).toBeNull();
  });
});
