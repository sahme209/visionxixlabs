// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  actor: vi.fn(async (): Promise<unknown> => ({ ok: true, actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "api_key", apiKeyId: "key1" } })),
  run: vi.fn(),
  env: vi.fn(async (): Promise<{ id: string } | null> => ({ id: "env1" })),
  pending: vi.fn(async (): Promise<{ id: string } | null> => null),
  create: vi.fn(async () => ({ id: "apr1" })),
  observe: vi.fn(),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/desktop/apiKeyDeployAuthority", () => ({ resolveApiKeyDeployActor: m.actor, createApiKeyGithubWriteGuard: vi.fn(() => "guard"), hasExplicitDeployScope: (s: string[]) => s.includes("deploy:request") || s.includes("deploy:*") }));
vi.mock("@/lib/releaseops/governedDeploy", () => ({ runGovernedDeploy: m.run }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ APPROVAL_VALID_HOURS: 24, approverGroupFor: vi.fn(async () => null) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => true) }));
vi.mock("@/lib/releaseops/observeDeploymentExecution", () => ({ observeDeploymentExecution: m.observe }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, deployApprovalRequest: { findFirst: m.pending, create: m.create } } }));
import { POST } from "../route";
import { GET } from "../[id]/route";

const post = (body: unknown, headers: Record<string, string> = { "idempotency-key": "ci-run-123456" }) => POST(new NextRequest("http://localhost/api/v1/deployments", { method: "POST", headers: { authorization: "Bearer k", ...headers }, body: JSON.stringify(body) }));
const valid = { repository: "acme/api", environment: "production", ref: "main" };
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:request"] }); m.run.mockResolvedValue(NextResponse.json({ ok: true, data: { dispatched: true } })); });

it("runs the shared gate path as the key's owner with only person-sendable fields", async () => {
  const res = await post(valid);
  expect(res.status).toBe(200);
  const [inner, actor] = m.run.mock.calls[0]!;
  expect(actor).toMatchObject({ userId: "u1", via: "api_key" });
  expect(await (inner as Request).json()).toEqual({ repositoryFullName: "acme/api", environmentId: "env1", sourceRef: "main", sourceKind: "branch" });
  expect((inner as Request).headers.get("idempotency-key")).toBe("ci-run-123456");
});

it("refuses bypass fields, unknown environments, catch-all keys and owners who can't deploy", async () => {
  expect((await post({ ...valid, emergencyBypass: true })).status).toBe(422);
  m.env.mockResolvedValueOnce(null);
  expect((await post(valid)).status).toBe(404);
  m.auth.mockResolvedValueOnce({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["*"] });
  expect((await post(valid)).status).toBe(403);
  m.actor.mockResolvedValueOnce({ ok: false, status: 403, error: "deploy_not_permitted" });
  expect((await post(valid)).status).toBe(403);
  expect(m.run).not.toHaveBeenCalled();
});

it("opens an approval request in the owner's name when the commit needs approval", async () => {
  m.run.mockResolvedValue(NextResponse.json({ ok: false, error: "deploy_approval_required", requiredApprovals: 2, commitSha: "a".repeat(40) }, { status: 409 }));
  const res = await post(valid);
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: "deploy_approval_required", approvalRequestId: "apr1" });
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ requestedBy: "u1", requiredApprovals: 2, commitSha: "a".repeat(40), environmentId: "env1" }) }));
  m.pending.mockResolvedValueOnce({ id: "apr0" });
  expect(await (await post(valid)).json()).toMatchObject({ approvalRequestId: "apr0" });
});

it("reports a deployment's observed status", async () => {
  const row = { id: "x1", environmentId: "env1", repositoryFullName: "acme/api", sourceRef: "main", sourceKind: "branch", sourceCommitSha: "a".repeat(40), branchPolicyId: null, promotedFromExecutionId: null, pullRequestUrl: null, workflowRunId: "9", workflowUrl: "https://github.com/acme/api/actions/runs/9", source: "api", status: "completed", conclusion: "success", rollbackStatus: null, lastObservedAt: null, completedAt: new Date(), createdAt: new Date(), updatedAt: new Date() };
  m.observe.mockResolvedValueOnce({ ok: true, execution: row });
  const res = await GET(new NextRequest("http://localhost/api/v1/deployments/x1", { headers: { authorization: "Bearer k" } }), { params: Promise.resolve({ id: "x1" }) });
  expect(await res.json()).toMatchObject({ ok: true, data: { id: "x1", status: "completed", conclusion: "success", source: "api" } });
  m.observe.mockResolvedValueOnce({ ok: false, error: "deployment_execution_not_found", status: 404 });
  expect((await GET(new NextRequest("http://localhost/api/v1/deployments/zz", { headers: { authorization: "Bearer k" } }), { params: Promise.resolve({ id: "zz" }) })).status).toBe(404);
});

it("tells a missing Idempotency-Key apart from one that breaks the 8-200 character rule", async () => {
  let res = await post(valid, {});
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: "idempotency_key_required" });
  res = await post(valid, { "idempotency-key": "ci-1" });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: "idempotency_key_invalid", minLength: 8, maxLength: 200 });
  res = await post(valid, { "idempotency-key": "x".repeat(201) });
  expect(await res.json()).toMatchObject({ error: "idempotency_key_invalid" });
  expect(m.run).not.toHaveBeenCalled();
});

it("tells a pipeline refused for want of a slot how to book one by API", async () => {
  m.run.mockResolvedValueOnce(NextResponse.json({ ok: false, error: "deploy_slot_required", message: "Production takes deploys only in a booked slot." }, { status: 409 }));
  const res = await post(valid);
  expect(res.status).toBe(409);
  const body = await res.json();
  expect(body).toMatchObject({ error: "deploy_slot_required", bookSlot: { method: "POST", path: "/api/v1/deploy-slots", scope: "deploy:slots", body: { environment: "production", title: "acme/api@main", startsAt: "now" } } });
  expect(m.create).not.toHaveBeenCalled();
});
