// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
const m = vi.hoisted(() => ({ gates: vi.fn(async () => [] as unknown[]), keys: vi.fn(), envs: vi.fn(), requests: vi.fn(async () => [] as unknown[]), users: vi.fn(async () => [] as unknown[]), who: vi.fn(async () => new Map()), elsewhere: vi.fn(async () => [] as unknown[]), close: vi.fn(async () => 0) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => ({ isAuthenticated: true, organizationId: "org1", sessionUserId: "u9", email: "me@example.test", roles: ["admin"] }) }));
vi.mock("@/lib/workspace/workspaceNames", () => ({ readWorkspaceNames: async () => new Map([["org2", "Acme"]]), workspaceDisplayLabel: (id: string, names: Map<string, string>) => names.get(id) ?? id }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ listGatewayRequests: m.requests, listAgentScorecards: async () => [], describeGatewayDeciders: m.who, gatewayRequestsWaitingElsewhere: m.elsewhere, closeSupersededGatewayRequests: m.close }));
vi.mock("@/components/portal/ModuleIntro", () => ({ ModuleIntro: () => null }));
vi.mock("@/components/agentGateway/AgentGatewayDecision", async () => {
  const { createElement } = await import("react");
  return { AgentGatewayDecision: (p: { who?: { sentence: string; canDecide: boolean } | null; title?: string }) => createElement("p", { "data-testid": "decision" }, `${p.title} | ${p.who ? `${p.who.canDecide ? "can" : "cannot"}: ${p.who.sentence}` : "who unknown"}`) };
});
vi.mock("@/lib/governance/outageFallbackService", () => ({ listFallbackRules: async () => ({ ok: true, rules: [], trustedKey: null, awaitingReview: 1 }) }));
vi.mock("@/components/governance/OutageFallbackPanel", async () => {
  const { createElement } = await import("react");
  return { OutageFallbackPanel: (p: { awaitingReview: number }) => createElement("p", null, `Fallback panel, ${p.awaitingReview} to review`), EmergencyChangeReview: () => createElement("button", { type: "button" }, "Mark reviewed") };
});
vi.mock("@/lib/externalGates/externalGateService", () => ({ listExternalGates: m.gates, listGateConnections: async () => [{ id: "c1", provider: "gitlab", baseUrl: "https://gitlab.com", accountName: "v19-approver" }, { id: "c2", provider: "octopus", baseUrl: "https://octo.acme.example", accountName: "v19-service" }] }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findMany: m.keys }, environment: { findMany: m.envs }, user: { findMany: m.users } } }));
import Page from "../page";

beforeEach(() => { m.keys.mockResolvedValue([{ name: "ci-all", scopes: ["*"], expiresAt: null, revokedAt: null }]); m.envs.mockResolvedValue([{ name: "Prod", tier: "prod", changeWindowRuleJson: null, approvalPolicyId: "p" }]); });
afterEach(cleanup);
it("shows the always-enforced agent rules and this workspace's findings", async () => {
  render(await Page());
  expect(screen.getByRole("heading", { name: "Agent firewall" })).toBeTruthy();
  expect(screen.getByText(/same change window, freezes, deployment checks and rings/)).toBeTruthy();
  const findings = screen.getByRole("list", { name: "Firewall findings" });
  expect(findings.textContent).toContain("API keys that can start pipelines without the gateway: ci-all");
  expect(findings.textContent).toContain("Production environments that accept deployments at any time: Prod");
  expect(m.keys.mock.calls[0][0].where).toEqual({ organizationId: "org1", revokedAt: null });
});
it("shows no findings rather than guessing when configuration cannot be read", async () => {
  m.keys.mockRejectedValue(new Error("db"));
  render(await Page());
  expect(screen.getByRole("status").textContent).toMatch(/could not be read/);
});

it("shows each request's change passport with named owner and approver", async () => {
  m.requests.mockResolvedValueOnce([{ id: "r1", agentName: "claude-code", actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship", status: "approved", riskLevel: "high", policyDecision: "require_approval", decidedByUserId: "u2", passport: { v: 1, origin: "external_agent", agent: "claude-code", model: "claude-opus", tools: ["git"], ownerUserId: "u1", createdAt: "2026-11-26T00:00:00.000Z", digest: "d" } }, { id: "r2", agentName: "cursor", actionKind: "read", environment: "development", target: "x", summary: "Look", status: "approved", riskLevel: "low", policyDecision: "allow", decidedByUserId: null, passport: null }]);
  m.users.mockResolvedValueOnce([{ id: "u1", name: "Dana", email: null }, { id: "u2", name: null, email: "lee@example.test" }]);
  render(await Page());
  expect(screen.getByText(/Passport: claude-code · model claude-opus · tools git · owner Dana · decided by lee@example.test/)).toBeTruthy();
  expect(screen.getByText(/No change passport recorded/)).toBeTruthy();
});

it("shows the review lane and when a second approver is needed", async () => {
  m.requests.mockResolvedValueOnce([{ id: "r1", agentName: "claude-code", actionKind: "deploy", environment: "production", target: "acme/web", summary: "Ship", status: "pending", riskLevel: "high", policyDecision: "require_approval", decidedByUserId: null, passport: null, triage: { lane: "two_person", approvalsRequired: 2, reason: "A production change that touches database migration: two different admins must approve." }, awaitingSecondApprover: true }]);
  render(await Page());
  expect(screen.getAllByText("Two approvers").length).toBeGreaterThan(0);
  expect(screen.getByText(/a different admin must approve too/)).toBeTruthy();
});

it("shows the outage fallback and asks for a review of each emergency change", async () => {
  m.requests.mockResolvedValueOnce([{ id: "e1", agentName: "deploy-api", actionKind: "deploy", environment: "production", target: "acme/api@abc", summary: "Emergency change under the outage fallback rule", status: "emergency_unreviewed", riskLevel: "high", policyDecision: "outage_fallback", decidedByUserId: null, passport: null }]);
  render(await Page());
  expect(screen.getByText("Fallback panel, 1 to review")).toBeTruthy();
  expect(screen.getByText("emergency, needs review")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Mark reviewed" })).toBeTruthy();
});

it("shows Azure DevOps and GitLab deployments waiting on V19 and how to set them up", async () => {
  m.gates.mockResolvedValueOnce([
    { id: "g1", provider: "azure_devops", label: "contoso · web-release · run 4821", state: "waiting", result: null, gatewayRequestId: "r1", lastError: null, createdAt: new Date(), reportedAt: null },
    { id: "g2", provider: "azure_devops", label: "contoso · web-release · run 4820", state: "reported", result: "failed", gatewayRequestId: "r0", lastError: null, createdAt: new Date(), reportedAt: new Date() },
    { id: "g4", provider: "octopus", label: "Web 1.4.2 · ServerTasks-88", state: "reported", result: "failed", gatewayRequestId: "r3", lastError: null, createdAt: new Date(), reportedAt: new Date() },
    { id: "g3", provider: "gitlab", label: "acme/web · production · deployment 15", state: "reported", result: "succeeded", gatewayRequestId: "r2", lastError: null, createdAt: new Date(), reportedAt: new Date() },
  ]);
  render(await Page());
  expect(screen.getByRole("heading", { name: "Deployments in other CI/CD tools" })).toBeTruthy();
  const list = screen.getByRole("list", { name: "Deployments waiting on V19" });
  expect(list.textContent).toContain("Waiting on a decision below");
  expect(list.textContent).toContain("Check failed in Azure DevOps");
  expect(list.textContent).toContain("GitLab · acme/web · production · deployment 15");
  expect(list.textContent).toContain("Approved in GitLab");
  expect(list.textContent).toContain("Rejected in Octopus Deploy");
  expect(screen.getByText(/\/api\/v1\/gates\/azure-devops$/)).toBeTruthy();
  expect(screen.getByText(/\/api\/v1\/gates\/gitlab$/)).toBeTruthy();
  expect(screen.getByRole("list", { name: "GitLab approver connections" }).textContent).toContain("https://gitlab.com as v19-approver");
  expect(screen.getByRole("list", { name: "Octopus Deploy approver connections" }).textContent).toContain("https://octo.acme.example as v19-service");
  expect(screen.getByText(/\/api\/v1\/gates\/harness$/)).toBeTruthy();
  expect(screen.getByLabelText("Harness account ID")).toBeTruthy();
});

it("puts what needs a decision first, with a short headline and who can decide it", async () => {
  m.requests.mockResolvedValueOnce([
    { id: "new", agentName: "v19-desktop-release", actionKind: "deploy", environment: "production", target: "acme/app@desktop-v0.1.39", summary: "Publish desktop desktop-v0.1.39 to customers: 15 verified files. Build run 2.", status: "pending", riskLevel: "high", policyDecision: "require_approval", decidedByUserId: null, passport: null, createdAt: new Date() },
    { id: "old", agentName: "v19-desktop-release", actionKind: "deploy", environment: "production", target: "acme/app@desktop-v0.1.39", summary: "Publish desktop desktop-v0.1.39 to customers: build run 1.", status: "superseded", riskLevel: "high", policyDecision: "require_approval", decidedByUserId: null, decisionNote: "Closed by V19: the same agent asked again for the same change (request new).", passport: null, createdAt: new Date(Date.now() - 3_600_000) },
  ]);
  m.who.mockResolvedValueOnce(new Map([["new", { canDecide: false, block: "you_created_key", deciders: ["Fatima"], nobody: false, sentence: "You created this agent's key, so Fatima decides." }]]));
  render(await Page());
  expect(m.close).toHaveBeenCalledWith("org1");
  const waiting = screen.getByRole("list", { name: "Agent requests waiting for a decision" });
  expect(waiting.textContent).toContain("Publish desktop-v0.1.39 to customers");
  expect(screen.getByTestId("decision").textContent).toBe("Publish desktop-v0.1.39 to customers | cannot: You created this agent's key, so Fatima decides.");
  const earlier = screen.getByRole("list", { name: "Agent requests" });
  expect(earlier.textContent).toContain("replaced by a newer request");
  expect(earlier.textContent).toContain("Closed by V19: the same agent asked again");
  expect((m.who.mock.calls[0] as unknown[])[2]).toEqual({ userId: "u9", email: "me@example.test", roles: ["admin"] });
});

it("points to another workspace where requests are waiting, and says when the admin role is needed", async () => {
  m.elsewhere.mockResolvedValueOnce([{ organizationId: "org2", role: "member", waiting: 2 }]);
  render(await Page());
  const notice = screen.getByRole("list", { name: "Waiting in your other workspaces" });
  expect(notice.textContent).toContain("2 agent requests are waiting in Acme, where you're a member: only owners and admins decide them.");
  expect(screen.getByRole("button", { name: "Open that workspace" })).toBeTruthy();
  expect((notice.querySelector('input[name="next"]') as HTMLInputElement).value).toBe("/control/agent-gateway");
});
