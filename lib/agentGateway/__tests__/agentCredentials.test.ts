// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  row: vi.fn(async (): Promise<unknown> => null),
  view: vi.fn(async (): Promise<unknown> => ({ mayProceed: true, reason: "approved" })),
  env: vi.fn(async (): Promise<unknown> => ({ id: "env1", slug: "prod", tier: "prod", tags: [], changeWindowRuleJson: null })),
  window: vi.fn((): unknown => ({ ok: true })),
  budget: vi.fn(async (): Promise<unknown> => null),
  archived: vi.fn(async (): Promise<unknown> => null),
  sign: vi.fn(async (): Promise<string | null> => "h.p.s"),
  claim: vi.fn(async (): Promise<unknown> => ({ id: "c1" })),
  audit: vi.fn(async () => true),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { agentGatewayRequest: { findFirst: m.row }, environment: { findFirst: m.env }, idempotencyRecord: { create: m.claim } } }));
vi.mock("../gatewayService", () => ({ getGatewayRequest: m.view }));
vi.mock("@/lib/releaseops/releaseGates", () => ({ changeWindowGate: m.window }));
vi.mock("@/lib/releaseops/archivedTenant", () => ({ archivedTenantOf: m.archived }));
vi.mock("@/lib/slo/sloSampleStore", () => ({ readErrorBudget: m.budget }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/credentials/credentialSigner", () => ({ signDeployToken: m.sign }));
import { issueAgentCredential } from "../agentCredentials";

const caller = { organizationId: "o", apiKeyId: "key1" };
const now = new Date("2026-12-03T12:00:00Z");
const approved = { id: "r1", organizationId: "o", apiKeyId: "key1", agentName: "claude-code", actionKind: "infra_change", environmentId: "env1", environment: "production", status: "approved", policyDecision: "require_approval", decidedByUserId: "u1", outcome: null, actionDigest: "d".repeat(64), expiresAt: new Date(now.getTime() + 3_600_000) };
beforeEach(() => { vi.clearAllMocks(); m.row.mockResolvedValue(approved); });

it("issues one agent-subject token for a person-approved action and audits it", async () => {
  const r = await issueAgentCredential(caller, "r1", {}, now);
  expect(r).toMatchObject({ ok: true, data: { token: "h.p.s", subject: "org:o:env:prod:agent", audience: "sts.amazonaws.com", environment: "prod" } });
  expect(m.row).toHaveBeenCalledWith({ where: { id: "r1", organizationId: "o", apiKeyId: "key1" } });
  expect(m.claim).toHaveBeenCalledWith({ data: expect.objectContaining({ organizationId: "o", idempotencyKey: "agent-credential:r1", expiresAt: approved.expiresAt }) });
  expect(m.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: "org:o:env:prod:agent", agent_request: "r1", agent_action: "infra_change", actor: "u1" }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_credentials.issued", subjectKind: "agent_gateway_request", subjectId: "r1", outcome: "ok" }));
});

it("refuses a second token for the same request", async () => {
  m.claim.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, status: 409, error: "already_issued" });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_credentials.refused", outcome: "rejected" }));
});

it("refuses requests no person approved, unknown requests and other keys' requests", async () => {
  m.row.mockResolvedValueOnce({ ...approved, policyDecision: "allow" });
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, error: "not_approved_by_a_person" });
  m.row.mockResolvedValueOnce(null);
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, status: 404, error: "not_found" });
  expect(m.sign).not.toHaveBeenCalled();
  expect(m.claim).not.toHaveBeenCalled();
});

it("applies freezes, change windows and the production error budget at issue time", async () => {
  m.view.mockResolvedValueOnce({ mayProceed: false, reason: "deployment_freeze_active" });
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, error: "deployment_freeze_active" });
  m.window.mockReturnValueOnce({ ok: false, error: "outside_change_window" });
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, error: "outside_change_window" });
  m.budget.mockResolvedValueOnce({ policy: { gate: true }, evaluation: { verdict: "exhausted", exhausted: ["api"] } });
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, error: "error_budget_exhausted" });
  m.archived.mockResolvedValueOnce("acme");
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, error: "tenant_archived" });
  expect(m.sign).not.toHaveBeenCalled();
  expect(m.claim).not.toHaveBeenCalled();
});

it("does not consume the request when the issuer is unavailable, and validates the audience", async () => {
  m.sign.mockResolvedValueOnce(null);
  expect(await issueAgentCredential(caller, "r1", {}, now)).toMatchObject({ ok: false, status: 503, error: "credential_issuer_not_configured" });
  expect(m.claim).not.toHaveBeenCalled();
  expect(await issueAgentCredential(caller, "r1", { audience: "bad audience!" }, now)).toMatchObject({ ok: false, status: 422, error: "invalid_audience" });
  expect(await issueAgentCredential(caller, "r1", { audience: "api://AzureADTokenExchange" }, now)).toMatchObject({ ok: true, data: { audience: "api://AzureADTokenExchange" } });
});
