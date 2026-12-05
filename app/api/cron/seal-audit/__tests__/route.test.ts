// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ policies: vi.fn(async (...args: unknown[]) => args.length < 0 ? [] : [] as Array<{ organizationId: string }>), run: vi.fn(async () => ({ purged: 2, events: 10, records: 1, stoppedBy: "done" })), secret: "s3cret" as string | undefined, groups: vi.fn(async () => [{ organizationId: "a" }, { organizationId: "b" }]), seal: vi.fn(), records: vi.fn(async () => [{ organizationId: "b" }]) }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { groupBy: m.groups }, secureAuditRecord: { groupBy: m.records }, auditRetentionPolicy: { findMany: m.policies } } }));
vi.mock("@/lib/audit/retentionServer", () => ({ auditRetention: { run: m.run } }));
vi.mock("@/lib/audit/sealService", () => ({ sealOrganizationAudit: m.seal }));
import { GET } from "../route";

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
