// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "api_key", apiKeyId: "key1" } })),
  env: vi.fn(async (): Promise<unknown> => ({ id: "env1", slug: "prod", tier: "prod", tags: [], changeWindowRuleJson: null })),
  deployments: vi.fn(async (): Promise<unknown[]> => []),
  window: vi.fn((): unknown => ({ ok: true })),
  budget: vi.fn(async (): Promise<unknown> => null),
  sign: vi.fn(async (): Promise<string | null> => "h.p.s"),
  audit: vi.fn(async () => true),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ resolveApiKeyDeployActor: m.actor, hasExplicitDeployScope: (s: string[]) => s.includes("deploy:request") || s.includes("deploy:*") }));
vi.mock("@/lib/releaseops/releaseGates", () => ({ changeWindowGate: m.window }));
vi.mock("@/lib/releaseops/archivedTenant", () => ({ archivedTenantOf: vi.fn(async () => null) }));
vi.mock("@/lib/slo/sloSampleStore", () => ({ readErrorBudget: m.budget }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/credentials/credentialSigner", () => ({ signDeployToken: m.sign }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, deploymentExecution: { findMany: m.deployments } } }));
import { POST } from "../token/route";

const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/deploy-credentials/token", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:request"] }); });

it("issues a short-lived token when the gates allow and audits it", async () => {
  const res = await post({ environment: "prod" });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, data: { token: "h.p.s", subject: "org:o:env:prod", audience: "sts.amazonaws.com" } });
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_credentials.issued", outcome: "ok" }));
});

it("refuses during a freeze and when the production error budget is spent", async () => {
  m.window.mockReturnValueOnce({ ok: false, error: "deployment_freeze_active" });
  const frozen = await post({ environment: "prod" });
  expect(frozen.status).toBe(409);
  expect(await frozen.json()).toMatchObject({ error: "deployment_freeze_active" });
  m.budget.mockResolvedValueOnce({ policy: { gate: true }, evaluation: { verdict: "exhausted", exhausted: ["api"] } });
  expect(await (await post({ environment: "prod" })).json()).toMatchObject({ error: "error_budget_exhausted" });
  expect(m.sign).not.toHaveBeenCalled();
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_credentials.refused", outcome: "rejected" }));
});

it("in a governed environment issues only for a running V19 deployment", async () => {
  m.env.mockResolvedValue({ id: "env1", slug: "prod", tier: "prod", tags: ["credentials:governed"], changeWindowRuleJson: null });
  expect(await (await post({ environment: "prod" })).json()).toMatchObject({ error: "no_running_deployment" });
  m.deployments.mockResolvedValueOnce([{ id: "d1", status: "in_progress", workflowRunId: "77", createdAt: new Date(), repositoryFullName: "acme/api" }]);
  const res = await post({ environment: "prod", workflowRunId: "77" });
  expect(await res.json()).toMatchObject({ ok: true, data: { subject: "org:o:env:prod:governed", deploymentId: "d1" } });
  expect(m.window).not.toHaveBeenCalled();
  m.env.mockReset();
});

it("refuses catch-all keys, unknown environments and an unconfigured issuer", async () => {
  m.env.mockResolvedValue({ id: "env1", slug: "prod", tier: "prod", tags: [], changeWindowRuleJson: null });
  m.auth.mockResolvedValueOnce({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["*"] });
  expect((await post({ environment: "prod" })).status).toBe(403);
  m.env.mockResolvedValueOnce(null);
  expect((await post({ environment: "nope" })).status).toBe(404);
  m.sign.mockResolvedValueOnce(null);
  expect(await (await post({ environment: "prod" })).json()).toMatchObject({ error: "credential_issuer_not_configured" });
  expect((await post({ environment: "prod", extra: 1 })).status).toBe(422);
});
