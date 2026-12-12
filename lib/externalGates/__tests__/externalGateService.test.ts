import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findMany: vi.fn(),
  createRequest: vi.fn(), getRequest: vi.fn(), audit: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/db", () => ({ prisma: { externalDeployGate: { findUnique: m.findUnique, create: m.create, updateMany: m.updateMany, update: m.update, findMany: m.findMany } } }));
vi.mock("@/lib/security/customerKeyServer", async () => { const v = await import("@/lib/security/credentialVault"); return { encryptSecretValue: async (_o: string, p: string, c: string) => v.encryptScopedCredential(p, c), decryptSecretValue: async (_o: string, x: string, c: string) => v.decryptScopedCredential(x, c) }; });
vi.mock("@/lib/security/credentialVault", () => ({
  encryptScopedCredential: (plain: string, ctx: string) => `enc|${ctx}|${plain}`,
  decryptScopedCredential: (enc: string, ctx: string) => { const [, c, ...rest] = enc.split("|"); if (c !== ctx) throw new Error("context"); return rest.join("|"); },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ createGatewayRequest: m.createRequest, getGatewayRequest: m.getRequest }));
const lane = vi.hoisted(() => ({ turn: vi.fn(), started: vi.fn(), abandon: vi.fn(), finish: vi.fn() }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ externalGateLaneTurn: lane.turn, markExternalGateStarted: lane.started, abandonExternalGateClaims: lane.abandon, finishExternalGateClaims: lane.finish }));
beforeEach(() => { lane.turn.mockResolvedValue({ kind: "go", claimId: null }); lane.finish.mockResolvedValue(0); });

import { finishExternalRun, openAzureDevOpsGate, settleGate, sweepExternalGates } from "../externalGateService";

const G = (n: number) => `${String(n).repeat(8)}-1111-2222-3333-444455556666`;
const H: Record<string, string> = { planurl: "https://dev.azure.com/contoso/", projectid: G(1), hubname: "build", planid: G(2), jobid: G(3), taskinstanceid: G(5), authtoken: "eyJ0eXAiOiJKV1Qi.job-token-value", buildid: "4821" };
const get = (name: string) => H[name.toLowerCase()] ?? null;
const caller = { organizationId: "org1", apiKeyId: "key1" };
const now = new Date("2026-12-05T19:00:00Z");

function gateRow(over: Record<string, unknown> = {}) {
  const cb = { planUrl: "https://dev.azure.com/contoso/", organization: "contoso", projectId: G(1), hubName: "build", planId: G(2), jobId: G(3), timelineId: null, taskInstanceId: G(5), authToken: "eyJ0eXAiOiJKV1Qi.job-token-value", buildId: "4821" };
  const externalKey = `${G(2)}:${G(5)}`;
  return { id: "gate1", organizationId: "org1", apiKeyId: "key1", gatewayRequestId: "req1", provider: "azure_devops", externalKey, callbackEncrypted: `enc|external-deploy-gate:org1:azure_devops:${externalKey}|${JSON.stringify(cb)}`, label: "contoso · pipeline · run 4821", state: "waiting", result: null, attempts: 0, lastError: null, nextAttemptAt: now, expiresAt: new Date(now.getTime() + 3600_000), reportedAt: null, createdAt: now, updatedAt: now, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.updateMany.mockResolvedValue({ count: 1 });
  m.update.mockResolvedValue({});
});

describe("openAzureDevOpsGate", () => {
  it("turns the deployment into a V19 deploy request for the named environment and stores the callback encrypted", async () => {
    m.findUnique.mockResolvedValue(null);
    m.createRequest.mockResolvedValue({ ok: true, request: { id: "req1", status: "pending" } });
    m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "gate1", state: "waiting", ...data }));
    const r = await openAzureDevOpsGate(caller, get, { pipeline: "web-release" }, { environment: "prod-eu" }, now);
    expect(r.ok).toBe(true);
    expect(m.createRequest).toHaveBeenCalledWith(caller, expect.objectContaining({ agentName: "azure-devops", actionKind: "deploy", environment: "prod-eu", target: "Azure DevOps contoso / web-release run 4821" }), now);
    const data = m.create.mock.calls[0][0].data;
    expect(data.externalKey).toBe(`${G(2)}:${G(5)}`);
    expect(data.callbackEncrypted).toContain("external-deploy-gate:org1:azure_devops:");
    expect(data.expiresAt.getTime() - now.getTime()).toBe(47 * 3600_000);
  });

  it("needs an environment and valid Azure headers", async () => {
    expect(await openAzureDevOpsGate(caller, get, {}, {}, now)).toMatchObject({ ok: false, error: "environment_required" });
    expect(await openAzureDevOpsGate(caller, (n) => (n === "planurl" ? "https://evil.example/" : get(n)), { environment: "prod" }, {}, now)).toMatchObject({ ok: false, error: "invalid_plan_url" });
    expect(m.createRequest).not.toHaveBeenCalled();
  });

  it("reuses the gate when Azure retries the same evaluation, and refuses another workspace's", async () => {
    m.findUnique.mockResolvedValue(gateRow());
    expect(await openAzureDevOpsGate(caller, get, { environment: "prod" }, {}, now)).toMatchObject({ ok: true, created: false });
    expect(await openAzureDevOpsGate({ organizationId: "other", apiKeyId: "k" }, get, { environment: "prod" }, {}, now)).toMatchObject({ ok: false, status: 409 });
    expect(m.createRequest).not.toHaveBeenCalled();
  });

  it("passes a gateway refusal through without storing a gate", async () => {
    m.findUnique.mockResolvedValue(null);
    m.createRequest.mockResolvedValue({ ok: false, error: "invalid_summary" });
    expect(await openAzureDevOpsGate(caller, get, { environment: "prod" }, {}, now)).toMatchObject({ ok: false, error: "invalid_summary", status: 400 });
    expect(m.create).not.toHaveBeenCalled();
  });
});

describe("settleGate", () => {
  it("keeps waiting while a person hasn't decided", async () => {
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    const fetchImpl = vi.fn();
    expect(await settleGate(gateRow() as never, now, fetchImpl)).toBe("waiting");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("deploy calendar round 5: waits for a booked slot, says why on the gate and audits the hold once", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: false, reason: "deploy_slot_holds", slot: { message: "Production takes deploys only in a booked slot, and none that covers this is open now." } });
    const fetchImpl = vi.fn();
    expect(await settleGate(gateRow() as never, now, fetchImpl)).toBe("waiting");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(m.updateMany.mock.calls.at(-1)![0].data).toMatchObject({ lastError: "deploy_slot_holds" });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_calendar.external_held", summary: expect.stringContaining("none that covers this is open now") }));
    m.audit.mockClear();
    expect(await settleGate(gateRow({ lastError: "deploy_slot_holds" }) as never, now, fetchImpl)).toBe("waiting");
    expect(m.audit).not.toHaveBeenCalled();
    // The slot opened but a person still has to decide: the hold note is cleared.
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    expect(await settleGate(gateRow({ lastError: "deploy_slot_holds" }) as never, now, fetchImpl)).toBe("waiting");
    expect(m.updateMany.mock.calls.at(-1)![0].data).toMatchObject({ lastError: null });
  });

  it("production guard round 3: holds while the guard holds, says why on the gate and audits the hold once", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: false, reason: "production_guard_holds", guard: { message: "Watch says web is failing.", rules: [] } });
    const fetchImpl = vi.fn();
    expect(await settleGate(gateRow() as never, now, fetchImpl)).toBe("waiting");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(m.updateMany.mock.calls.at(-1)![0].data).toMatchObject({ lastError: "production_guard_holds" });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "guard.external_held", summary: expect.stringContaining("Watch says web is failing.") }));
    m.audit.mockClear();
    expect(await settleGate(gateRow({ lastError: "production_guard_holds" }) as never, now, fetchImpl)).toBe("waiting");
    expect(m.audit).not.toHaveBeenCalled();
    // Refused (Watch or on-call missing): the deployment is told no at once.
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: false, reason: "production_guard_refuses" });
    const sent = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    expect(await settleGate(gateRow() as never, now, sent)).toBe("reported");
    expect(JSON.parse(sent.mock.calls[0][1].body).result).toBe("failed");
  });

  it("reports an approval to Azure with the job token and records it", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    expect(await settleGate(gateRow() as never, now, fetchImpl)).toBe("reported");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain(`https://dev.azure.com/contoso/${G(1)}/_apis/distributedtask/hubs/build/plans/${G(2)}/events`);
    expect(JSON.parse(init.body).result).toBe("succeeded");
    expect(init.redirect).toBe("manual");
    expect(m.getRequest).toHaveBeenCalledWith(caller, "req1");
    expect(m.update.mock.calls.at(-1)![0].data).toMatchObject({ state: "reported", result: "succeeded" });
    expect(m.audit).toHaveBeenCalled();
  });

  it("fails the check on a rejection, and when the request is gone", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    m.getRequest.mockResolvedValue({ status: "rejected", mayProceed: false, reason: "rejected" });
    await settleGate(gateRow() as never, now, fetchImpl);
    m.getRequest.mockResolvedValue(null);
    await settleGate(gateRow() as never, now, fetchImpl);
    expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(init.body).result)).toEqual(["failed", "failed"]);
  });

  it("doesn't post twice when another run holds the lease", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    m.updateMany.mockResolvedValueOnce({ count: 0 });
    const fetchImpl = vi.fn();
    expect(await settleGate(gateRow() as never, now, fetchImpl)).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("retries a failed report with backoff, and gives up once the job token has expired", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    expect(await settleGate(gateRow() as never, now, vi.fn().mockResolvedValue({ ok: false, status: 503 }))).toBe("retry");
    expect(m.update.mock.calls.at(-1)![0].data).toMatchObject({ attempts: 1, lastError: "azure_devops_http_503", nextAttemptAt: new Date(now.getTime() + 60_000) });
    expect(await settleGate(gateRow({ expiresAt: now }) as never, now, vi.fn())).toBe("gave_up");
  });

  it("gives up when the stored callback can't be read in this workspace", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    const fetchImpl = vi.fn();
    expect(await settleGate(gateRow({ organizationId: "other" }) as never, now, fetchImpl)).toBe("gave_up");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("sweepExternalGates", () => {
  it("counts each gate's outcome", async () => {
    m.findMany.mockResolvedValue([gateRow(), gateRow({ id: "gate2", expiresAt: now })]);
    m.getRequest.mockResolvedValue({ status: "pending", mayProceed: false, reason: "awaiting_approval" });
    expect(await sweepExternalGates(now)).toMatchObject({ waiting: 1, gave_up: 1 });
  });
});

describe("one deploy at a time (deploy lanes)", () => {
  it("holds an approved deployment while the environment is busy, without telling Azure anything", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    lane.turn.mockResolvedValue({ kind: "wait" });
    const fetchImpl = vi.fn();
    expect(await settleGate(gateRow() as never, now, fetchImpl)).toBe("waiting");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(lane.turn).toHaveBeenCalledWith(expect.objectContaining({ id: "gate1" }), now);
  });

  it("reports on its turn and starts the hold", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    lane.turn.mockResolvedValue({ kind: "go", claimId: "claim1" });
    expect(await settleGate(gateRow() as never, now, vi.fn().mockResolvedValue({ ok: true, status: 204 }))).toBe("reported");
    expect(lane.started).toHaveBeenCalledWith("org1", "claim1", now);
  });

  it("never asks the lane about a rejection", async () => {
    m.getRequest.mockResolvedValue({ status: "rejected", mayProceed: false, reason: "rejected" });
    await settleGate(gateRow() as never, now, vi.fn().mockResolvedValue({ ok: true, status: 204 }));
    expect(lane.turn).not.toHaveBeenCalled();
    expect(lane.started).not.toHaveBeenCalled();
  });

  it("gives its place back when V19 gives up reporting", async () => {
    expect(await settleGate(gateRow({ expiresAt: now }) as never, now, vi.fn())).toBe("gave_up");
    expect(lane.abandon).toHaveBeenCalledWith("org1", "gate1", expect.stringContaining("job token expired"), now);
  });
});

describe("finishExternalRun", () => {
  it("frees the hold of the Azure run V19 let go, matched by its plan id", async () => {
    m.findMany.mockResolvedValue([{ id: "gate1", label: "contoso · web · run 4821" }]);
    lane.finish.mockResolvedValue(1);
    const r = await finishExternalRun("azure_devops", caller, { planId: G(2).toUpperCase() }, now);
    expect(r).toEqual({ ok: true, runs: 1, freed: 1 });
    expect(m.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", provider: "azure_devops", state: "reported", result: "succeeded", externalKey: { startsWith: `${G(2)}:` } });
    expect(lane.finish).toHaveBeenCalledWith("org1", ["gate1"], "finished in Azure DevOps", now);
  });

  it("refuses a missing plan id, an unknown result and an unknown tool", async () => {
    expect(await finishExternalRun("azure_devops", caller, {}, now)).toMatchObject({ ok: false, error: "invalid_plan_id" });
    expect(await finishExternalRun("azure_devops", caller, { planId: G(2), result: "maybe" }, now)).toMatchObject({ ok: false, error: "invalid_result" });
    expect(await finishExternalRun("jenkins", caller, {}, now)).toMatchObject({ ok: false, error: "unknown_provider", status: 404 });
    expect(m.findMany).not.toHaveBeenCalled();
  });
});
