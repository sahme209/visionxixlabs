import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn(),
  envFindFirst: vi.fn(), reqUpdateMany: vi.fn(), planFindMany: vi.fn(),
  createRequest: vi.fn(), getRequest: vi.fn(), audit: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  externalDeployGate: { findUnique: m.findUnique, findMany: m.findMany, create: m.create, updateMany: m.updateMany, update: m.update },
  environment: { findFirst: m.envFindFirst },
  agentGatewayRequest: { updateMany: m.reqUpdateMany },
  terraformPlanReview: { findMany: m.planFindMany },
} }));
vi.mock("@/lib/security/customerKeyServer", () => ({ encryptSecretValue: vi.fn(), decryptSecretValue: vi.fn() }));
vi.mock("@/lib/security/credentialVault", () => ({
  encryptScopedCredential: (plain: string, ctx: string) => `enc|${ctx}|${plain}`,
  decryptScopedCredential: (enc: string, ctx: string) => { const [, c, ...rest] = enc.split("|"); if (c !== ctx) throw new Error("context"); return rest.join("|"); },
}));
vi.mock("@/lib/webhooks/selectDeliveriesForEvent", () => ({ checkWebhookDestination: vi.fn() }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ createGatewayRequest: m.createRequest, getGatewayRequest: m.getRequest }));
const lane = vi.hoisted(() => ({ turn: vi.fn(), started: vi.fn(), abandon: vi.fn(), finish: vi.fn() }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ externalGateLaneTurn: lane.turn, markExternalGateStarted: lane.started, abandonExternalGateClaims: lane.abandon, finishExternalGateClaims: lane.finish }));

import { parseTfApplyQuestion, tfApplyAnswer, tfApplyExternalKey, tfApplySummary, type TfApplyQuestion } from "../tfApplyGate";
import { askTerraformApplyGate } from "../tfApplyGateService";
import { finishExternalRun } from "@/lib/externalGates/externalGateService";
import { parseTfPlanUpload } from "../tfPlanKernel";

const commit = "a".repeat(40);
const digest = "d".repeat(64);
const caller = { organizationId: "org1", apiKeyId: "key1" };
const now = new Date("2026-12-12T12:00:00Z");
const body = (over: Record<string, unknown> = {}) => ({ repository: "acme/infra", commit, root: "./envs/prod/", workspace: "blue", environment: "Prod", planDigest: digest, ...over });
const q = (over: Record<string, unknown> = {}): TfApplyQuestion => { const p = parseTfApplyQuestion(body(over)); if (!p.ok) throw new Error(p.error); return p.value; };
const rc = (address: string, type: string, actions: string[]) => ({ address, mode: "managed", type, name: address.split(".").pop(), provider_name: "registry.terraform.io/hashicorp/aws", change: { actions, before: null, after: null, after_unknown: {} } });
const facts = (changes: unknown[]) => { const r = parseTfPlanUpload({ repository: "acme/infra", commit, root: "envs/prod", workspace: "blue", environment: "prod", plan: { format_version: "1.2", terraform_version: "1.9.5", resource_changes: changes } }); if (!r.ok) throw new Error(r.error); return r.value; };

describe("tfApplyGate kernel", () => {
  it("parses the question CI sends, with the same names as the plan upload", () => {
    expect(q()).toEqual({ repository: "acme/infra", commit, root: "envs/prod", workspace: "blue", environment: "prod", planDigest: digest, execution: null });
    expect(q({ workspace: "default", execution: "cmexec1" })).toMatchObject({ workspace: null, execution: "cmexec1" });
    expect(parseTfApplyQuestion(null)).toEqual({ ok: false, error: "invalid_body" });
    expect(parseTfApplyQuestion(body({ environment: "" }))).toEqual({ ok: false, error: "environment_required" });
    expect(parseTfApplyQuestion(body({ planDigest: "abc" }))).toEqual({ ok: false, error: "invalid_plan_digest" });
    expect(parseTfApplyQuestion(body({ commit: "xyz" }))).toEqual({ ok: false, error: "invalid_commit" });
    expect(parseTfApplyQuestion(body({ root: "../etc" }))).toEqual({ ok: false, error: "invalid_root" });
    expect(parseTfApplyQuestion(body({ execution: "$(id)" }))).toEqual({ ok: false, error: "invalid_execution" });
  });

  it("keys one gate per workspace, place and plan", () => {
    expect(tfApplyExternalKey("org1", q())).toBe(`org1:acme/infra/envs/prod#blue@prod:${digest}`);
    expect(tfApplyExternalKey("org2", q())).not.toBe(tfApplyExternalKey("org1", q()));
    expect(tfApplyExternalKey("org1", q({ planDigest: "e".repeat(64) }))).not.toBe(tfApplyExternalKey("org1", q()));
  });

  it("says that approving covers this plan only", () => {
    const s = tfApplySummary(q(), { tool: "opentofu", counts: { create: 1, update: 0, replace: 0, delete: 2, read: 0, move: 0, import: 0, forget: 0 } }, "Review.");
    expect(s).toContain("OpenTofu wants to apply a saved plan of acme/infra/envs/prod (workspace blue) at commit aaaaaaaaaaaa to prod");
    expect(s).toContain("Approving lets CI apply this plan only (plan dddddddddddd); a new plan asks again.");
  });

  it("words the answer for an apply", () => {
    expect(tfApplyAnswer({ state: "reported", result: "succeeded", lastError: null }, null).message).toBe("Approved in V19. Apply exactly this plan.");
    const refused = tfApplyAnswer({ state: "reported", result: "failed", lastError: "terraform_plan_stop" }, null);
    expect(refused).toMatchObject({ decision: "refused" });
    expect(refused.message).toContain("Do not apply this plan.");
    expect(tfApplyAnswer({ state: "waiting", result: null, lastError: null }, "awaiting_approval").decision).toBe("waiting");
  });
});

let rows: Record<string, Record<string, unknown>>;
beforeEach(() => {
  vi.clearAllMocks();
  rows = {};
  lane.turn.mockResolvedValue({ kind: "wait" });
  m.findUnique.mockImplementation(async ({ where }: { where: { id?: string; provider_externalKey?: { externalKey: string } } }) => where.id ? rows[where.id] ?? null : Object.values(rows).find((r) => r.externalKey === where.provider_externalKey?.externalKey) ?? null);
  m.findMany.mockResolvedValue([]);
  m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: "gate1", state: "waiting", result: null, lastError: null, attempts: 0, nextAttemptAt: new Date(0), expiresAt: new Date(now.getTime() + 3_600_000), ...data }; rows.gate1 = row; return row; });
  m.updateMany.mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { if (rows[where.id]) Object.assign(rows[where.id], data); return { count: 1 }; });
  m.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { const d = { ...data }; delete d.attempts; Object.assign(rows[where.id], d); return rows[where.id]; });
  m.envFindFirst.mockResolvedValue({ slug: "prod", name: "Production", tags: [] });
  m.planFindMany.mockResolvedValue([{ facts: facts([rc("aws_instance.web", "aws_instance", ["create"])]), digest, updatedAt: new Date("2026-12-12T11:59:00Z"), environment: "prod" }]);
  m.createRequest.mockResolvedValue({ ok: true, request: { id: "req1" } });
  m.reqUpdateMany.mockResolvedValue({ count: 1 });
});

describe("askTerraformApplyGate", () => {
  it("opens one infrastructure-change request for the plan and waits", async () => {
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    const r = await askTerraformApplyGate(caller, q(), now);
    expect(r).toMatchObject({ ok: true, created: true, answer: { decision: "waiting", reason: "awaiting_approval" } });
    expect(m.planFindMany.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", repository: "acme/infra", commit, root: "envs/prod", workspace: "blue", digest });
    expect(m.createRequest).toHaveBeenCalledWith(caller, expect.objectContaining({ agentName: "terraform", actionKind: "infra_change", environment: "prod" }), now);
    expect(m.createRequest.mock.calls[0][1].summary).toContain("Terraform plan: nothing unusual found");
    expect(m.create.mock.calls[0][0].data).toMatchObject({ provider: "terraform", externalKey: tfApplyExternalKey("org1", q()) });
  });

  it("approves from the same gate later, without waiting on the deploy lane", async () => {
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    await askTerraformApplyGate(caller, q(), now);
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    const r = await askTerraformApplyGate(caller, q(), now);
    expect(r).toMatchObject({ ok: true, created: false, answer: { decision: "approved", message: "Approved in V19. Apply exactly this plan." } });
    expect(m.createRequest).toHaveBeenCalledTimes(1);
    expect(lane.turn).not.toHaveBeenCalled();
    expect(rows.gate1).toMatchObject({ state: "reported", result: "succeeded" });
  });

  it("refuses at once a plan the environment's rules stop, and closes the request", async () => {
    m.planFindMany.mockResolvedValue([{ facts: facts([rc("aws_db_instance.main", "aws_db_instance", ["delete"])]), digest, updatedAt: new Date("2026-12-12T11:59:00Z"), environment: "prod" }]);
    const r = await askTerraformApplyGate(caller, q(), now);
    expect(r).toMatchObject({ ok: true, answer: { decision: "refused", reason: "terraform_plan_stop" } });
    expect(m.reqUpdateMany.mock.calls[0][0].data).toMatchObject({ status: "rejected", policyDecision: "deny" });
    expect(m.audit.mock.calls.map((c) => c[1].kind)).toContain("terraform_gate.plan_stopped");
  });

  it("says plan_not_found when V19 has no plan with that digest", async () => {
    m.planFindMany.mockResolvedValue([]);
    expect(await askTerraformApplyGate(caller, q(), now)).toEqual({ ok: false, error: "plan_not_found", status: 404 });
    expect(m.createRequest).not.toHaveBeenCalled();
  });

  it("never answers another workspace's gate", async () => {
    rows.other = { id: "other", organizationId: "org2", externalKey: tfApplyExternalKey("org1", q()), state: "waiting" };
    expect(await askTerraformApplyGate(caller, q(), now)).toMatchObject({ ok: false, error: "plan_belongs_to_another_workspace" });
  });

  it("records that the approved plan applied", async () => {
    m.findMany.mockResolvedValue([{ id: "gate1", label: "acme/infra/envs/prod · prod" }]);
    lane.finish.mockResolvedValue(0);
    const r = await finishExternalRun("terraform", caller, body({ result: "succeeded" }), now);
    expect(r).toMatchObject({ ok: true, runs: 1 });
    expect(m.findMany.mock.calls[0][0].where).toMatchObject({ provider: "terraform", externalKey: tfApplyExternalKey("org1", q()) });
    expect(await finishExternalRun("terraform", caller, body({ planDigest: "x" }), now)).toMatchObject({ ok: false, error: "invalid_plan_digest" });
  });
});
