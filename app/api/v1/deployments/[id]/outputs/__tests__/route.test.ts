// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(async (): Promise<unknown> => null),
  update: vi.fn(async (): Promise<{ count: number }> => ({ count: 1 })),
  audit: vi.fn(async () => true),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findFirst: m.find, updateMany: m.update } } }));
import { GET, POST } from "../route";

const ctx = { params: Promise.resolve({ id: "dep_2" }) };
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/deployments/dep_2/outputs", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }), ctx);
const row = (over: Record<string, unknown> = {}) => ({ id: "dep_2", environmentId: "env_stg", status: "in_progress", completedAt: null, outputs: { a: "1" }, promotedFromExecutionId: null, updatedAt: new Date("2026-12-01T00:00:00Z"), ...over });
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:outputs"] }); });

it("merges reported outputs over the version read and audits the names only", async () => {
  m.find.mockResolvedValueOnce(row());
  const res = await post({ outputs: { db_host: "db.stg.acme.com", build: 412 } });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ data: { outputs: { a: "1", db_host: "db.stg.acme.com", build: "412" } } });
  expect(m.update).toHaveBeenCalledWith({ where: { id: "dep_2", organizationId: "o", updatedAt: new Date("2026-12-01T00:00:00Z") }, data: { outputs: { a: "1", db_host: "db.stg.acme.com", build: "412" } } });
  const auditInput = (m.audit.mock.calls[0] as unknown as [unknown, { kind: string; detailJson: unknown }])[1];
  expect(auditInput.kind).toBe("deployment.outputs_recorded");
  expect(JSON.stringify(auditInput)).not.toContain("db.stg.acme.com");
});

it("retries a concurrent write, then gives up with a conflict", async () => {
  m.find.mockResolvedValue(row());
  m.update.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
  expect((await post({ outputs: { b: "2" } })).status).toBe(200);
  m.update.mockResolvedValue({ count: 0 });
  expect(await (await post({ outputs: { b: "2" } })).json()).toMatchObject({ error: "outputs_conflict" });
  m.find.mockReset(); m.update.mockReset();
});

it("refuses credentials, finished deployments and unknown ids", async () => {
  expect(await (await post({ outputs: { key: "AKIAABCDEFGHIJKLMNOP" } })).json()).toMatchObject({ error: "outputs_invalid" });
  m.find.mockResolvedValueOnce(row({ status: "completed", completedAt: new Date(Date.now() - 3_600_000) }));
  expect((await post({ outputs: { b: "2" } })).status).toBe(409);
  m.find.mockResolvedValueOnce(null);
  expect((await post({ outputs: { b: "2" } })).status).toBe(404);
  expect(m.update).not.toHaveBeenCalled();
});

it("reads this deployment's outputs and the ones it promotes from", async () => {
  m.find.mockResolvedValueOnce(row({ promotedFromExecutionId: "dep_1" })).mockResolvedValueOnce(row({ id: "dep_1", environmentId: "env_dev", outputs: { db_host: "db.dev.acme.com" } }));
  const res = await GET(new NextRequest("http://localhost/api/v1/deployments/dep_2/outputs", { headers: { authorization: "Bearer k" } }), ctx);
  expect(await res.json()).toEqual({ ok: true, data: { id: "dep_2", environmentId: "env_stg", outputs: { a: "1" }, promotedFrom: { id: "dep_1", environmentId: "env_dev", outputs: { db_host: "db.dev.acme.com" } } } });
  expect(m.find).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: "dep_1", organizationId: "o" } }));
});
