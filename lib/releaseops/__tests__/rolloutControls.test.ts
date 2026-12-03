// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const audit = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));
import { applyRolloutControl, listActiveRollouts } from "../rolloutControls";

type Ev = { executionId: string; kind: string; action: string; weight: number; stepIndex: number; reason: string; createdAt: Date; actorUserId?: string };
let events: Ev[];
let status: string;
const env = { id: "env_1", name: "Production", slug: "prod", tags: ["rollout:canary", "rollout-steps:10,100"] };
const db = {
  environment: { findMany: vi.fn(async () => [env]), findFirst: vi.fn(async (): Promise<typeof env | null> => env) },
  deploymentExecution: {
    findMany: vi.fn(async () => [{ id: "dep_1", environmentId: "env_1", repositoryFullName: "acme/shop", sourceRef: "main", sourceCommitSha: "a".repeat(40), status, createdAt: new Date("2026-12-03T10:00:00Z") }]),
    findFirst: vi.fn(async (): Promise<{ id: string; environmentId: string; status: string; repositoryFullName: string } | null> => ({ id: "dep_1", environmentId: "env_1", status, repositoryFullName: "acme/shop" })),
  },
  deploymentRolloutEvent: {
    findMany: vi.fn(async () => events.slice()),
    create: vi.fn(async ({ data }: { data: Omit<Ev, "createdAt"> }) => { events.push({ ...data, createdAt: new Date() }); return data; }),
  },
};
beforeEach(() => { vi.clearAllMocks(); status = "in_progress"; events = [{ executionId: "dep_1", kind: "decision", action: "advance", weight: 10, stepIndex: 0, reason: "Starting the canary at 10%.", createdAt: new Date() }]; });

it("lists running rollouts with their weight, latest decision and any pause", async () => {
  events.push({ executionId: "dep_1", kind: "manual", action: "pause", weight: 0, stepIndex: -1, reason: "", createdAt: new Date() });
  const [r] = await listActiveRollouts(db, "o");
  expect(r).toMatchObject({ executionId: "dep_1", strategy: "canary", steps: [10, 100], weight: 10, lastReason: "Starting the canary at 10%.", manual: "pause", environment: { name: "Production" } });
  expect(r.progress).toMatchObject({ phase: "running", state: { stepIndex: 0, manual: "pause" } });
});

it("records a control for the workflow's next step and audits who gave it", async () => {
  expect(await applyRolloutControl(db, { organizationId: "o", executionId: "dep_1", control: "abort", actorUserId: "u1", reason: "Checkout errors\nrising" })).toEqual({ ok: true, control: "abort" });
  expect(events.at(-1)).toMatchObject({ kind: "manual", action: "abort", actorUserId: "u1", reason: "Aborted the rollout of acme/shop to Production: Checkout errors rising" });
  const [, a] = (audit.mock.calls as unknown as Array<[unknown, { kind: string; actorUserId: string }]>)[0];
  expect(a).toMatchObject({ kind: "deployment.rollout_control", actorUserId: "u1" });
});

it("refuses finished deployments and rollouts and environments without one", async () => {
  status = "completed";
  expect(await applyRolloutControl(db, { organizationId: "o", executionId: "dep_1", control: "pause", actorUserId: "u1" })).toEqual({ ok: false, error: "deployment_finished" });
  status = "in_progress";
  events.push({ executionId: "dep_1", kind: "decision", action: "rollback", weight: 0, stepIndex: 0, reason: "", createdAt: new Date() });
  expect(await applyRolloutControl(db, { organizationId: "o", executionId: "dep_1", control: "promote", actorUserId: "u1" })).toEqual({ ok: false, error: "rollout_finished" });
  db.environment.findFirst.mockResolvedValueOnce({ ...env, tags: [] });
  expect(await applyRolloutControl(db, { organizationId: "o", executionId: "dep_1", control: "promote", actorUserId: "u1" })).toEqual({ ok: false, error: "rollout_not_configured" });
  db.deploymentExecution.findFirst.mockResolvedValueOnce(null);
  expect(await applyRolloutControl(db, { organizationId: "o", executionId: "nope", control: "promote", actorUserId: "u1" })).toEqual({ ok: false, error: "deployment_execution_not_found" });
  expect(audit).not.toHaveBeenCalled();
});
