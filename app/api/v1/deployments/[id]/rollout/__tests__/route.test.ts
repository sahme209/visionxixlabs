// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Ev = { kind: string; action: string; weight: number; stepIndex: number; reason: string; createdAt: Date; metrics?: unknown; apiKeyId?: string };
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  execution: vi.fn(async (): Promise<unknown> => ({ id: "dep_1", environmentId: "env_1", status: "in_progress", repositoryFullName: "acme/shop" })),
  environment: vi.fn(async (): Promise<unknown> => ({ tags: ["rollout:canary", "rollout-steps:10,50,100", "rollout-wait:1", "rollout-min-requests:10"], slug: "prod" })),
  events: [] as Array<{ kind: string; action: string; weight: number; stepIndex: number; reason: string; createdAt: Date }>,
  audit: vi.fn(async () => true),
  lock: vi.fn(async () => 1),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => {
  const deploymentRolloutEvent = {
    findMany: vi.fn(async () => m.events.slice()),
    create: vi.fn(async ({ data }: { data: Ev }) => { m.events.push({ ...data, createdAt: new Date() }); return data; }),
  };
  const prisma = {
    deploymentExecution: { findFirst: m.execution },
    environment: { findFirst: m.environment },
    deploymentRolloutEvent,
    $transaction: async (fn: (tx: unknown) => unknown) => fn({ $executeRaw: m.lock, deploymentRolloutEvent }),
  };
  return { prisma };
});
import { GET, POST } from "../route";

const ctx = { params: Promise.resolve({ id: "dep_1" }) };
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/deployments/dep_1/rollout", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }), ctx);
const good = { candidate: { requests: 100, errors: 0 }, baseline: { requests: 1000, errors: 1 } };
const ago = (min: number) => new Date(Date.now() - min * 60_000);
beforeEach(() => { vi.clearAllMocks(); m.events.length = 0; m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:outputs"] }); });

it("starts a canary at its first step, then holds, advances and promotes on passing metrics", async () => {
  const first = await (await post(good)).json() as { data: { action: string; weight: number } };
  expect(first.data).toMatchObject({ action: "advance", weight: 10, strategy: "canary", steps: [10, 50, 100] });
  expect(m.lock).toHaveBeenCalled();
  expect((await (await post(good)).json() as { data: { action: string } }).data.action).toBe("wait");
  m.events[0].createdAt = ago(2);
  expect((await (await post(good)).json() as { data: { action: string; weight: number } }).data).toMatchObject({ action: "advance", weight: 50 });
  m.events.at(-1)!.createdAt = ago(2);
  expect((await (await post(good)).json() as { data: { action: string; weight: number } }).data).toMatchObject({ action: "advance", weight: 100 });
  m.events.at(-1)!.createdAt = ago(2);
  expect((await (await post(good)).json() as { data: { action: string } }).data.action).toBe("promote");
  // A finished rollout keeps its answer, so a retry can't restart it.
  expect((await (await post({ candidate: { requests: 100, errors: 90 } })).json() as { data: { action: string } }).data.action).toBe("promote");
  const kinds = (m.audit.mock.calls as unknown as Array<[unknown, { kind: string; summary: string }]>).map(([, a]) => a.kind);
  expect(kinds.every((k) => k === "deployment.rollout_step")).toBe(true);
  expect(kinds).toHaveLength(4); // three advances and the promote; waits are not audited
});

it("rolls back on a bad error rate and honours a person's abort and pause", async () => {
  await post(good);
  const bad = await (await post({ candidate: { requests: 100, errors: 10 }, baseline: { requests: 100, errors: 0 } })).json() as { data: { action: string; weight: number } };
  expect(bad.data).toMatchObject({ action: "rollback", weight: 0 });

  m.events.length = 0;
  m.events.push({ kind: "manual", action: "pause", weight: 0, stepIndex: -1, reason: "", createdAt: ago(1) });
  expect((await (await post(good)).json() as { data: { action: string; weight: number } }).data).toMatchObject({ action: "paused", weight: 0 });
  m.events.push({ kind: "manual", action: "abort", weight: 0, stepIndex: -1, reason: "", createdAt: new Date() });
  expect((await (await post(good)).json() as { data: { action: string } }).data.action).toBe("rollback");
});

it("refuses bad metrics, environments without a rollout and finished deployments", async () => {
  expect((await post({ candidate: { requests: 5, errors: 9 } })).status).toBe(422);
  expect((await post({ candidate: "lots" })).status).toBe(422);
  m.environment.mockResolvedValueOnce({ tags: [], slug: "prod" });
  expect(await (await post(good)).json()).toMatchObject({ error: "rollout_not_configured" });
  m.environment.mockResolvedValueOnce({ tags: ["rollout:canary", "rollout:blue-green"], slug: "prod" });
  expect(await (await post(good)).json()).toMatchObject({ error: "rollout_policy_invalid" });
  m.execution.mockResolvedValueOnce({ id: "dep_1", environmentId: "env_1", status: "completed", repositoryFullName: "acme/shop" });
  expect(await (await post(good)).json()).toMatchObject({ error: "deployment_finished" });
  m.execution.mockResolvedValueOnce(null);
  expect((await post(good)).status).toBe(404);
  expect(m.events).toHaveLength(0);
});

it("blue-green switches all traffic at once once green passes", async () => {
  m.environment.mockResolvedValue({ tags: ["rollout:blue-green", "rollout-min-requests:10"], slug: "prod" });
  expect((await (await post({ candidate: { requests: 2, errors: 0 } })).json() as { data: { action: string } }).data.action).toBe("wait");
  expect((await (await post(good)).json() as { data: { action: string; weight: number } }).data).toMatchObject({ action: "advance", weight: 100 });
  m.environment.mockReset();
});

it("reads the policy, progress and every decision", async () => {
  await post(good);
  const res = await GET(new NextRequest("http://localhost/api/v1/deployments/dep_1/rollout", { headers: { authorization: "Bearer k" } }), ctx);
  const body = await res.json() as { data: { policy: { strategy: string }; progress: { phase: string }; events: unknown[] } };
  expect(body.data.policy.strategy).toBe("canary");
  expect(body.data.progress.phase).toBe("running");
  expect(body.data.events).toHaveLength(1);
});
