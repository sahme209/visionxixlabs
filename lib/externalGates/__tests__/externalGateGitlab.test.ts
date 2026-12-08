import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findMany: vi.fn(),
  connFindFirst: vi.fn(), connUpsert: vi.fn(), connUpdateMany: vi.fn(),
  createRequest: vi.fn(), getRequest: vi.fn(), audit: vi.fn(), destination: vi.fn(async () => ({ ok: true })),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  externalDeployGate: { findUnique: m.findUnique, create: m.create, updateMany: m.updateMany, update: m.update, findMany: m.findMany },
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

import { connectGitlab, receiveGitlabDeployment, settleGate } from "../externalGateService";
import { blockedEvent } from "./gitlabFixtures";

const caller = { organizationId: "org1", apiKeyId: "key1" };
const now = new Date("2026-12-05T19:00:00Z");
const ORIGIN = "https://gitlab.example.com";
const conn = { id: "c1", baseUrl: ORIGIN, tokenEncrypted: `enc|external-gate-connection:org1:gitlab:${ORIGIN}|glpat-secret`, provider: "gitlab", organizationId: "org1" };
const gitlabDeployment = (over: Record<string, unknown> = {}) => ({ ok: true, status: 200, json: async () => ({ status: "blocked", sha: "279484c09fbe69ededfced8c1bb6e6d24616b468", environment: { name: "production" }, ...over }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.updateMany.mockResolvedValue({ count: 1 });
  m.update.mockResolvedValue({});
  m.destination.mockResolvedValue({ ok: true });
});

describe("receiveGitlabDeployment", () => {
  it("reads the blocked deployment back from GitLab and opens a V19 deploy request", async () => {
    m.findUnique.mockResolvedValue(null);
    m.connFindFirst.mockResolvedValue(conn);
    m.createRequest.mockResolvedValue({ ok: true, request: { id: "req1" } });
    m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "gate1", state: "waiting", ...data }));
    const fetchImpl = vi.fn().mockResolvedValue(gitlabDeployment());
    const r = await receiveGitlabDeployment(caller, blockedEvent(), {}, now, fetchImpl);
    expect(r).toMatchObject({ ok: true, created: true });
    expect(fetchImpl.mock.calls[0][0]).toBe(`${ORIGIN}/api/v4/projects/30/deployments/15`);
    expect(fetchImpl.mock.calls[0][1].headers["PRIVATE-TOKEN"]).toBe("glpat-secret");
    expect(m.createRequest).toHaveBeenCalledWith(caller, expect.objectContaining({ agentName: "gitlab", actionKind: "deploy", environment: "production", target: "acme/web@279484c09fbe → production" }), now);
    const data = m.create.mock.calls[0][0].data;
    expect(data.provider).toBe("gitlab");
    expect(JSON.parse(data.callbackEncrypted.split("|").slice(2).join("|"))).toEqual({ origin: ORIGIN, projectId: 30, deploymentId: 15, connectionId: "c1" });
  });

  it("uses ?environment= as the V19 environment", async () => {
    m.findUnique.mockResolvedValue(null); m.connFindFirst.mockResolvedValue(conn);
    m.createRequest.mockResolvedValue({ ok: true, request: { id: "req1" } });
    m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "gate1", state: "waiting", ...data }));
    await receiveGitlabDeployment(caller, blockedEvent(), { environment: "prod-eu" }, now, vi.fn().mockResolvedValue(gitlabDeployment()));
    expect(m.createRequest.mock.calls[0][1].environment).toBe("prod-eu");
  });

  it("refuses when GitLab isn't connected, or GitLab says the deployment isn't blocked", async () => {
    m.findUnique.mockResolvedValue(null);
    m.connFindFirst.mockResolvedValue(null);
    expect(await receiveGitlabDeployment(caller, blockedEvent(), {}, now, vi.fn())).toMatchObject({ ok: false, error: "gitlab_not_connected" });
    m.connFindFirst.mockResolvedValue(conn);
    expect(await receiveGitlabDeployment(caller, blockedEvent(), {}, now, vi.fn().mockResolvedValue(gitlabDeployment({ status: "running" })))).toMatchObject({ ok: false, error: "deployment_not_blocked_in_gitlab" });
    expect(await receiveGitlabDeployment(caller, blockedEvent(), {}, now, vi.fn().mockResolvedValue(gitlabDeployment({ environment: { name: "staging" } })))).toMatchObject({ ok: false, error: "deployment_not_blocked_in_gitlab" });
    expect(m.createRequest).not.toHaveBeenCalled();
  });

  it("ignores other statuses and stops a waiting gate when GitLab finishes or cancels the deployment", async () => {
    m.findUnique.mockResolvedValue(null);
    expect(await receiveGitlabDeployment(caller, blockedEvent({ status: "running" }), {}, now, vi.fn())).toEqual({ ok: true, ignored: "deployment_running" });
    m.findUnique.mockResolvedValue({ id: "gate1", organizationId: "org1", state: "waiting", label: "x" });
    expect(await receiveGitlabDeployment(caller, blockedEvent({ status: "canceled" }), {}, now, vi.fn())).toEqual({ ok: true, ignored: "deployment_canceled" });
    expect(m.updateMany.mock.calls[0][0].data).toMatchObject({ state: "gave_up", lastError: "deployment_canceled_in_gitlab" });
    expect(lane.abandon).toHaveBeenCalledWith("org1", "gate1", "the deployment was canceled in GitLab", now);
  });

  it("ends the environment hold when a deployment V19 let go finishes in GitLab", async () => {
    m.findUnique.mockResolvedValue({ id: "gate1", organizationId: "org1", state: "reported", label: "x" });
    expect(await receiveGitlabDeployment(caller, blockedEvent({ status: "success" }), {}, now, vi.fn())).toEqual({ ok: true, ignored: "deployment_success" });
    expect(lane.finish).toHaveBeenCalledWith("org1", ["gate1"], "finished in GitLab", now);
    await receiveGitlabDeployment(caller, blockedEvent({ status: "failed" }), {}, now, vi.fn());
    expect(lane.finish).toHaveBeenLastCalledWith("org1", ["gate1"], "ended in GitLab (failed)", now);
  });

  it("refuses a deployment another workspace already holds", async () => {
    m.findUnique.mockResolvedValue({ id: "gate1", organizationId: "other", state: "waiting" });
    expect(await receiveGitlabDeployment(caller, blockedEvent(), {}, now, vi.fn())).toMatchObject({ ok: false, status: 409 });
  });
});

describe("reporting to GitLab", () => {
  const gate = (over: Record<string, unknown> = {}) => {
    const externalKey = `${ORIGIN}:30:15`;
    return { id: "gate1", organizationId: "org1", apiKeyId: "key1", gatewayRequestId: "req1", provider: "gitlab", externalKey, callbackEncrypted: `enc|external-deploy-gate:org1:gitlab:${externalKey}|${JSON.stringify({ origin: ORIGIN, projectId: 30, deploymentId: 15, connectionId: "c1" })}`, label: "acme/web · production · deployment 15", state: "waiting", result: null, attempts: 0, lastError: null, nextAttemptAt: now, expiresAt: new Date(now.getTime() + 3600_000), reportedAt: null, createdAt: now, updatedAt: now, ...over };
  };

  it("approves as the connected user once V19 approves", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    m.connFindFirst.mockResolvedValue(conn);
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    expect(await settleGate(gate() as never, now, fetchImpl)).toBe("reported");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${ORIGIN}/api/v4/projects/30/deployments/15/approval`);
    expect(init.headers["PRIVATE-TOKEN"]).toBe("glpat-secret");
    expect(JSON.parse(init.body)).toEqual({ status: "approved", comment: "Approved in V19 (request req1)." });
  });

  it("rejects with the reason when V19 refuses", async () => {
    m.getRequest.mockResolvedValue({ status: "rejected", mayProceed: false, reason: "rejected" });
    m.connFindFirst.mockResolvedValue(conn);
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    await settleGate(gate() as never, now, fetchImpl);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ status: "rejected", comment: "Not approved in V19: rejected (request req1)." });
  });

  it("gives up when the GitLab connection was disconnected", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    m.connFindFirst.mockResolvedValue(null);
    const fetchImpl = vi.fn();
    expect(await settleGate(gate() as never, now, fetchImpl)).toBe("gave_up");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("doesn't send the token when the address now points somewhere private", async () => {
    m.getRequest.mockResolvedValue({ status: "approved", mayProceed: true, reason: "approved" });
    m.connFindFirst.mockResolvedValue(conn);
    m.destination.mockResolvedValue({ ok: false, reason: "private_ip_blocked" } as never);
    const fetchImpl = vi.fn();
    expect(await settleGate(gate() as never, now, fetchImpl)).toBe("retry");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("connectGitlab", () => {
  const ok = async () => ({ ok: true });
  it("checks the token with GitLab and stores it encrypted for that address", async () => {
    m.connUpsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => ({ id: "c1", ...create }));
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ username: "v19-approver" }) });
    const r = await connectGitlab({ organizationId: "org1", userId: "u1", baseUrl: "https://gitlab.com/", token: "glpat-abcdefgh" }, { fetchImpl, checkDestination: ok });
    expect(r.ok).toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://gitlab.com/api/v4/user");
    expect(m.connUpsert.mock.calls[0][0].create).toMatchObject({ baseUrl: "https://gitlab.com", accountName: "v19-approver", tokenEncrypted: "enc|external-gate-connection:org1:gitlab:https://gitlab.com|glpat-abcdefgh" });
  });
  it("refuses bad addresses, private addresses and rejected tokens", async () => {
    expect(await connectGitlab({ organizationId: "org1", userId: "u1", baseUrl: "http://gitlab.com", token: "glpat-abcdefgh" }, { checkDestination: ok })).toEqual({ ok: false, error: "invalid_gitlab_address" });
    expect(await connectGitlab({ organizationId: "org1", userId: "u1", baseUrl: "https://git.internal", token: "glpat-abcdefgh" }, { checkDestination: async () => ({ ok: false, reason: "private_ip_blocked" }) })).toEqual({ ok: false, error: "gitlab_address_private_ip_blocked" });
    expect(await connectGitlab({ organizationId: "org1", userId: "u1", baseUrl: "https://gitlab.com", token: "glpat-abcdefgh" }, { checkDestination: ok, fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 401 }) })).toEqual({ ok: false, error: "gitlab_token_rejected" });
    expect(m.connUpsert).not.toHaveBeenCalled();
  });
});
