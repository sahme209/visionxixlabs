import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn(),
  connFindFirst: vi.fn(), connUpsert: vi.fn(), connUpdateMany: vi.fn(),
  createRequest: vi.fn(), getRequest: vi.fn(), audit: vi.fn(), destination: vi.fn(async () => ({ ok: true })),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  externalDeployGate: { findUnique: m.findUnique, create: m.create, updateMany: m.updateMany, update: m.update },
  externalGateConnection: { findFirst: m.connFindFirst, upsert: m.connUpsert, updateMany: m.connUpdateMany },
} }));
vi.mock("@/lib/security/customerKeyServer", async () => { const v = await import("@/lib/security/credentialVault"); return { encryptSecretValue: async (_o: string, p: string, c: string) => v.encryptScopedCredential(p, c), decryptSecretValue: async (_o: string, x: string, c: string) => v.decryptScopedCredential(x, c) }; });
vi.mock("@/lib/security/credentialVault", () => ({
  encryptScopedCredential: (plain: string, ctx: string) => `enc|${ctx}|${plain}`,
  decryptScopedCredential: (enc: string, ctx: string) => { const [, c, ...rest] = enc.split("|"); if (c !== ctx) throw new Error("context"); return rest.join("|"); },
}));
vi.mock("@/lib/webhooks/selectDeliveriesForEvent", () => ({ checkWebhookDestination: m.destination }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ createGatewayRequest: m.createRequest, getGatewayRequest: m.getRequest }));
const lane = vi.hoisted(() => ({ turn: vi.fn(), started: vi.fn(), abandon: vi.fn(), finish: vi.fn() }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ externalGateLaneTurn: lane.turn, markExternalGateStarted: lane.started, abandonExternalGateClaims: lane.abandon, finishExternalGateClaims: lane.finish }));
beforeEach(() => { lane.turn.mockResolvedValue({ kind: "go", claimId: null }); lane.finish.mockResolvedValue(0); });

import { connectApprovalProvider, openApprovalGate, settleGate } from "../externalGateService";

const caller = { organizationId: "org1", apiKeyId: "key1" };
const now = new Date("2026-12-05T20:00:00Z");
const OCTO = "https://octo.acme.example";
const octoConn = { id: "c2", provider: "octopus", baseUrl: OCTO, tokenEncrypted: `enc|external-gate-connection:org1:octopus:${OCTO}|${JSON.stringify({ token: "API-X" })}` };
const HARNESS = "https://app.harness.io";
const harnessConn = { id: "c3", provider: "harness", baseUrl: HARNESS, tokenEncrypted: `enc|external-gate-connection:org1:harness:${HARNESS}|${JSON.stringify({ token: "pat.x", account: "acct1" })}` };

beforeEach(() => {
  vi.clearAllMocks();
  m.updateMany.mockResolvedValue({ count: 1 }); m.update.mockResolvedValue({});
  m.destination.mockResolvedValue({ ok: true });
  m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "gate1", state: "waiting", ...data }));
});

describe("openApprovalGate", () => {
  it("opens a V19 deploy request for a waiting Octopus task", async () => {
    m.connFindFirst.mockResolvedValue({ id: "c2", baseUrl: OCTO });
    m.findUnique.mockResolvedValue(null);
    m.createRequest.mockResolvedValue({ ok: true, request: { id: "req1" } });
    const r = await openApprovalGate("octopus", caller, { taskId: "ServerTasks-88", spaceId: "Spaces-1", project: "Web", release: "1.4.2", environment: "Production" }, {}, now);
    expect(r).toMatchObject({ ok: true, created: true });
    expect(m.createRequest).toHaveBeenCalledWith(caller, expect.objectContaining({ agentName: "octopus", actionKind: "deploy", environment: "Production", target: "Octopus Web 1.4.2 (ServerTasks-88)" }), now);
    expect(m.create.mock.calls[0][0].data.externalKey).toBe(`${OCTO}:Spaces-1:ServerTasks-88`);
  });
  it("needs a connection, an environment and the tool's ids", async () => {
    m.connFindFirst.mockResolvedValue(null);
    expect(await openApprovalGate("harness", caller, {}, {}, now)).toMatchObject({ ok: false, error: "harness_not_connected" });
    m.connFindFirst.mockResolvedValue({ id: "c3", baseUrl: HARNESS });
    expect(await openApprovalGate("harness", caller, { executionId: "e1", orgIdentifier: "o", projectIdentifier: "p" }, {}, now)).toMatchObject({ ok: false, error: "environment_required" });
    expect(await openApprovalGate("harness", caller, { executionId: "<+x>", orgIdentifier: "o", projectIdentifier: "p" }, { environment: "prod" }, now)).toMatchObject({ ok: false, error: "missing_harness_ids" });
    expect(m.createRequest).not.toHaveBeenCalled();
  });
  it("reuses the gate for the same run and refuses another workspace's", async () => {
    m.connFindFirst.mockResolvedValue({ id: "c3", baseUrl: HARNESS });
    m.findUnique.mockResolvedValue({ id: "gate1", organizationId: "org1" });
    expect(await openApprovalGate("harness", caller, { executionId: "e1", orgIdentifier: "o", projectIdentifier: "p" }, { environment: "prod" }, now)).toMatchObject({ ok: true, created: false });
    m.findUnique.mockResolvedValue({ id: "gate1", organizationId: "other" });
    expect(await openApprovalGate("harness", caller, { executionId: "e1", orgIdentifier: "o", projectIdentifier: "p" }, { environment: "prod" }, now)).toMatchObject({ ok: false, status: 409 });
  });
});

const gateFor = (provider: string, externalKey: string, cb: unknown) => ({ id: "gate1", organizationId: "org1", apiKeyId: "key1", gatewayRequestId: "req1", provider, externalKey, callbackEncrypted: `enc|external-deploy-gate:org1:${provider}:${externalKey}|${JSON.stringify(cb)}`, label: "x", state: "waiting", result: null, attempts: 0, lastError: null, nextAttemptAt: now, expiresAt: new Date(now.getTime() + 3600_000), reportedAt: null, createdAt: now, updatedAt: now });

describe("reporting to Octopus and Harness", () => {
  const octoGate = () => gateFor("octopus", `${OCTO}:Spaces-1:ServerTasks-88`, { origin: OCTO, connectionId: "c2", octopus: { taskId: "ServerTasks-88", spaceId: "Spaces-1", project: "Web", release: "1.4.2", environment: "Production" } });
  const pending = (over: Record<string, unknown> = {}) => ({ ok: true, status: 200, json: async () => ({ Items: [{ Id: "Interruptions-7", IsPending: true, TaskId: "ServerTasks-88", Type: "ManualIntervention", CanTakeResponsibility: true, HasResponsibility: false, ...over }] }) });

  it("takes responsibility for the manual intervention, then submits Proceed", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    m.connFindFirst.mockResolvedValue(octoConn);
    const fetchImpl = vi.fn().mockResolvedValueOnce(pending()).mockResolvedValue({ ok: true, status: 200 });
    expect(await settleGate(octoGate() as never, now, fetchImpl)).toBe("reported");
    expect(fetchImpl.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      `GET ${OCTO}/api/Spaces-1/interruptions?regarding=ServerTasks-88&pendingOnly=true&take=30`,
      `PUT ${OCTO}/api/Spaces-1/interruptions/Interruptions-7/responsible`,
      `POST ${OCTO}/api/Spaces-1/interruptions/Interruptions-7/submit`,
    ]);
    expect(JSON.parse(fetchImpl.mock.calls[2][1].body).Result).toBe("Proceed");
  });

  it("retries while the intervention hasn't been reached, and stops if the account isn't responsible", async () => {
    m.getRequest.mockResolvedValue({ status: "rejected", mayProceed: false, reason: "rejected" });
    m.connFindFirst.mockResolvedValue(octoConn);
    expect(await settleGate(octoGate() as never, now, vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ Items: [] }) }))).toBe("retry");
    expect(m.update.mock.calls.at(-1)![0].data.lastError).toBe("octopus_no_pending_intervention");
    const fetchImpl = vi.fn().mockResolvedValue(pending({ CanTakeResponsibility: false }));
    expect(await settleGate(octoGate() as never, now, fetchImpl)).toBe("retry");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(m.update.mock.calls.at(-1)![0].data.lastError).toBe("octopus_account_not_in_responsible_team");
  });

  it("rejects a Harness approval step when V19 refuses", async () => {
    m.getRequest.mockResolvedValue({ status: "rejected", mayProceed: false, reason: "rejected" });
    m.connFindFirst.mockResolvedValue(harnessConn);
    const gate = gateFor("harness", `${HARNESS}:o:p:e1:`, { origin: HARNESS, connectionId: "c3", harness: { executionId: "e1", orgIdentifier: "o", projectIdentifier: "p", callbackId: null } });
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    expect(await settleGate(gate as never, now, fetchImpl)).toBe("reported");
    expect(fetchImpl.mock.calls[0][0]).toBe(`${HARNESS}/gateway/pipeline/api/v1/orgs/o/projects/p/approvals/execution/e1`);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ action: "REJECT", comments: "Not approved in V19: rejected (request req1)." });
  });
});

describe("connectApprovalProvider", () => {
  const ok = async () => ({ ok: true });
  it("checks the Harness key with the account id and stores both encrypted", async () => {
    m.connUpdateMany.mockResolvedValue({ count: 0 });
    m.connUpsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => ({ id: "c3", ...create }));
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { email: "v19@acme.example" } }) });
    const r = await connectApprovalProvider("harness", { organizationId: "org1", userId: "u1", baseUrl: "https://app.harness.io", token: "pat.abcdefgh", account: "acct1" }, { fetchImpl, checkDestination: ok });
    expect(r.ok).toBe(true);
    expect(m.connUpsert.mock.calls[0][0].create.tokenEncrypted).toBe(`enc|external-gate-connection:org1:harness:${HARNESS}|${JSON.stringify({ token: "pat.abcdefgh", account: "acct1" })}`);
  });
  it("refuses a missing Harness account id and a rejected key", async () => {
    expect(await connectApprovalProvider("harness", { organizationId: "org1", userId: "u1", baseUrl: HARNESS, token: "pat.abcdefgh" }, { checkDestination: ok })).toEqual({ ok: false, error: "invalid_account_id" });
    expect(await connectApprovalProvider("octopus", { organizationId: "org1", userId: "u1", baseUrl: OCTO, token: "API-ABCDEFGH" }, { checkDestination: ok, fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 401 }) })).toEqual({ ok: false, error: "token_rejected" });
    expect(m.connUpsert).not.toHaveBeenCalled();
  });
});
