// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ policies: vi.fn(async (...args: unknown[]) => args.length < 0 ? [] : [] as Array<{ organizationId: string }>), run: vi.fn(async () => ({ purged: 2, events: 10, records: 1, stoppedBy: "done" })), secret: "s3cret" as string | undefined, groups: vi.fn(async () => [{ organizationId: "a" }, { organizationId: "b" }]), seal: vi.fn(), records: vi.fn(async () => [{ organizationId: "b" }]), deletions: vi.fn(async () => ({ started: 0, completed: 0, incomplete: 0, blocked: 0, continuing: 0 })) }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { groupBy: m.groups }, secureAuditRecord: { groupBy: m.records }, auditRetentionPolicy: { findMany: m.policies } } }));
vi.mock("@/lib/audit/retentionServer", () => ({ auditRetention: { run: m.run } }));
vi.mock("@/lib/audit/sealService", () => ({ sealOrganizationAudit: m.seal }));
vi.mock("@/lib/security/workspaceDeletionServer", () => ({ runDueDeletions: m.deletions }));
import { GET } from "../route";
/** Mirrors SEAL_CONCURRENCY in the route (route files may only export route fields). */
const SEAL_CONCURRENCY = 4;

const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/seal-audit", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s3cret"; m.seal.mockResolvedValueOnce({ ok: true, sealed: { sequence: 3 } }).mockResolvedValueOnce({ ok: true, sealed: null }); });

it("seals every workspace with recent events", async () => {
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ ok: true, workspaces: 2, sealed: 1, unchanged: 1, failed: 0 });
  expect(m.seal).toHaveBeenCalledWith("a");
});
it("needs the cron secret", async () => {
  expect((await call("Bearer nope")).status).toBe(401);
  m.secret = undefined;
  expect((await call("Bearer s3cret")).status).toBe(503);
});
it("round 18: also seals workspaces that only have workforce records", async () => {
  m.records.mockResolvedValueOnce([{ organizationId: "c" }]);
  m.seal.mockReset(); m.seal.mockResolvedValue({ ok: true, sealed: null });
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ workspaces: 3, unchanged: 3 });
  expect(m.seal).toHaveBeenCalledWith("c");
});

it("applies retention only for workspaces whose owners set a retention period", async () => {
  m.policies.mockResolvedValueOnce([{ organizationId: "a" }]);
  const body = await (await call("Bearer s3cret")).json();
  expect(body.retention).toEqual({ runs: 1, windowsRemoved: 2, failed: 0 });
  expect(m.run).toHaveBeenCalledWith("a");
  expect((m.policies.mock.calls[0] as unknown[])[0]).toMatchObject({ where: { OR: [{ retentionDays: { not: null } }, { pendingRetentionDays: { not: null } }] } });
});

it("round 39: a failed retention read still runs due deletions, and the run reports failure", async () => {
  m.policies.mockRejectedValueOnce(new Error("db down"));
  const res = await call("Bearer s3cret");
  const body = await res.json();
  expect(res.status).toBe(500);
  expect(body).toMatchObject({ ok: false, sealed: 1, unchanged: 1, retention: { error: "retention_unavailable" } });
  expect(m.deletions).toHaveBeenCalledTimes(1);
});

it("round 39: deletions that cannot run fail the run but keep the seals and retention", async () => {
  m.policies.mockResolvedValueOnce([{ organizationId: "a" }]);
  m.deletions.mockRejectedValueOnce(new Error("db down"));
  const res = await call("Bearer s3cret");
  const body = await res.json();
  expect(res.status).toBe(500);
  expect(body).toMatchObject({ ok: false, sealed: 1, unchanged: 1, retention: { runs: 1 }, deletions: { error: "deletions_unavailable" } });
});

it("round 39: seals a few workspaces at a time, never more than the limit", async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ organizationId: `w${i}` }));
  m.groups.mockResolvedValueOnce(many);
  m.records.mockResolvedValueOnce([]);
  m.seal.mockReset();
  let active = 0, peak = 0;
  m.seal.mockImplementation(async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 2)); active--; return { ok: true, sealed: null }; });
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ ok: true, workspaces: 12, unchanged: 12 });
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(SEAL_CONCURRENCY);
});

it("round 39: one workspace that throws is counted and the others are still sealed", async () => {
  m.seal.mockReset();
  m.seal.mockImplementation(async (id: string) => { if (id === "a") throw new Error("boom"); return { ok: true, sealed: { sequence: 1 } }; });
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ ok: true, sealed: 1, failed: 1 });
});
