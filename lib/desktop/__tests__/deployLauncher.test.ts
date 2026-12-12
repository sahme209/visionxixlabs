/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const m = vi.hoisted(() => ({
  toDecide: vi.fn(), mine: vi.fn(), decide: vi.fn(), fanOut: vi.fn(), preflight: vi.fn(), deploy: vi.fn(), observe: vi.fn(),
  envs: vi.fn(), execs: vi.fn(), repos: vi.fn(), checks: vi.fn(), changeRequests: vi.fn(), preview: vi.fn(), gateway: vi.fn(), calendar: vi.fn(), guard: vi.fn(), decisions: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", async (orig) => {
  const actual = await orig<typeof import("../../../desktop/src/lib/desktopClient")>();
  return { ...actual, desktopClient: Object.assign(Object.create(Object.getPrototypeOf(actual.desktopClient)), actual.desktopClient, {
    listDeployApprovalsToDecide: m.toDecide, listMyDeployApprovals: m.mine, decideDeployApproval: m.decide, fanOutStatus: m.fanOut,
    preflightAwsDeploy: m.preflight, triggerAwsDeploy: m.deploy, observeDeploymentExecution: m.observe, listEnvironments: m.envs,
    listDeploymentExecutions: m.execs, listRepositories: m.repos, listBlockingDeploymentChecks: m.checks, deploymentRequests: m.changeRequests, getPreview: m.preview, listGatewayRequestsToDecide: m.gateway, deployCalendar: m.calendar, getGuard: m.guard, getOtherDecisions: m.decisions,
  }) };
});
import { DeployApprovalsPanel } from "../../../desktop/src/components/deploy/DeployApprovalsPanel";
import { FanOutPanel } from "../../../desktop/src/components/deploy/FanOutPanel";
import { EnvironmentDeployPanel } from "../../../desktop/src/components/deploy/EnvironmentDeployPanel";
import { DeployLauncher } from "../../../desktop/src/components/deploy/DeployLauncher";
import { StartDeploymentsHint } from "../../../desktop/src/views/SettingsView";
import { openDeployForChange, openDeployForEnvironment } from "../../../desktop/src/lib/deploymentEvents";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
beforeEach(() => { m.changeRequests.mockResolvedValue({ ok: true, data: [] }); m.preview.mockResolvedValue({ ok: false, error: "preview_unavailable" }); m.gateway.mockResolvedValue({ ok: true, data: { requests: [] } }); m.calendar.mockResolvedValue({ ok: false, error: "deploy_calendar_unavailable" }); m.guard.mockResolvedValue({ ok: false, error: "guard_unavailable" }); m.decisions.mockResolvedValue({ ok: false, error: "decisions_unavailable" }); });
const C = "a".repeat(40);
const env = (id: string, name: string, tier: string, over: Record<string, unknown> = {}) => ({ id, slug: id, name, tier, displayOrder: 1, hasApprovalPolicy: false, tags: [] as string[], ...over });
const environments = [env("stage", "Staging", "stage"), env("prod", "Production", "prod")];
const request = (over: Record<string, unknown> = {}) => ({ id: "r1", environmentId: "prod", repositoryFullName: "acme/web", commitSha: C, status: "pending", requiredApprovals: 2, approvals: 0, createdAt: new Date().toISOString(), expiresAt: "2099-01-01T00:00:00Z", kind: "deploy", reason: "Ship the fix", ...over });
const identity = { kind: "desktop_session", role: "owner", capabilities: ["deploy:execute", "deploy:production_bypass"], organizationId: "o", userId: "u" } as never;

describe("Deployments → Approvals", () => {
  it("lets an approver vote once: after approving it shows progress instead of a second Approve (AP01b)", async () => {
    m.toDecide.mockResolvedValueOnce({ ok: true, data: { requests: [request()] } }).mockResolvedValue({ ok: true, data: { requests: [request({ approvals: 1, youApproved: true })] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.decide.mockResolvedValue({ ok: true, data: { status: "pending", approvals: 1, requiredApprovals: 2 } });
    render(createElement(DeployApprovalsPanel, { environments }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Looks right" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText("You approved (1 of 2). Waiting for the other approvers.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull());
    expect(screen.getByText(/You approved one more request still waiting for other approvers/)).toBeTruthy();
  });

  it("never leaves Approve silently disabled: without a reason it says what's missing and sends nothing", async () => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [request()] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    const approve = await screen.findByRole("button", { name: "Approve…" });
    expect((approve as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(approve);
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText("Add a short reason first. It's recorded with your name.")).toBeTruthy();
    expect(m.decide).not.toHaveBeenCalled();
    // One tap fills a reason.
    fireEvent.click(screen.getByRole("button", { name: "Reviewed the changes" }));
    expect((screen.getByLabelText("Reason") as HTMLInputElement).value).toBe("Reviewed the changes");
  });

  it("explains a refused second vote in plain words, never 'couldn't be saved'", async () => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [request()] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.decide.mockResolvedValue({ ok: false, error: "already_approved_by_you" });
    render(createElement(DeployApprovalsPanel, { environments }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Looks right" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText(/You already approved this request/)).toBeTruthy();
  });

  it("says what each pull request is: title, number, branch, who asked, what approving does, grouped by kind", async () => {
    const merge = request({ id: "m1", kind: "merge", repositoryFullName: "github:acme/web", requiredApprovals: 1, reason: "Merge acme/web#41 into main: Old title", requester: "dana on GitHub", automatic: true, pull: { number: 41, title: "Fix the login page", url: "https://github.com/acme/web/pull/41", author: "dana", targetBranch: "main" } });
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [merge, request({ id: "d1" })] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    const prs = await screen.findByRole("region", { name: "Pull requests to merge" });
    expect(within(prs).getByText("Fix the login page")).toBeTruthy();
    expect(within(prs).getByText("#41")).toBeTruthy();
    expect(within(prs).getByText(/Asked by dana on GitHub \(V19 asked automatically/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Deployments" })).toBeTruthy();
    fireEvent.click(within(prs).getByRole("button", { name: "Approve…" }));
    expect(within(prs).getByText(/Lets #41 merge into main at commit aaaaaaa, which feeds Production\. It doesn't deploy anything\./)).toBeTruthy();
  });

  it("says when your approval can't count because you wrote the change (two-person rule), and offers no Approve", async () => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [request({ kind: "merge", repositoryFullName: "github:acme/web", wroteIt: true, reason: "Merge acme/web#7 into main: Mine", pull: { number: 7, title: "Mine", url: "https://github.com/acme/web/pull/7", author: "me", targetBranch: "main" } })] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    expect(await screen.findByText(/your approval can't count: someone else on the team has to approve it \(two-person rule\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull();
    expect(screen.getByText("Needs someone else")).toBeTruthy();
  });

  it("dismisses a request with a reason, without approving or rejecting it", async () => {
    m.toDecide.mockResolvedValueOnce({ ok: true, data: { requests: [request()] } }).mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.decide.mockResolvedValue({ ok: true, data: { status: "dismissed" } });
    render(createElement(DeployApprovalsPanel, { environments }));
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss Ship the fix" }));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate request" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("Dismissed.")).toBeTruthy();
    expect(m.decide).toHaveBeenCalledWith("r1", "dismiss", "Duplicate request");
  });

  it("approves selected requests at once, leaving emergency bypasses and changes you wrote out", async () => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [request({ id: "a" , reason: "One" }), request({ id: "b", reason: "Two" }), request({ id: "c", kind: "bypass", reason: "Hotfix now" })] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.decide.mockResolvedValue({ ok: true, data: { status: "approved", approvals: 2, requiredApprovals: 2 } });
    render(createElement(DeployApprovalsPanel, { environments }));
    fireEvent.click(await screen.findByLabelText("Select One"));
    fireEvent.click(screen.getByLabelText("Select Two"));
    fireEvent.click(screen.getByLabelText("Select Hotfix now"));
    fireEvent.change(screen.getByLabelText("Reason for the selected requests"), { target: { value: "Release review done" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve 2" }));
    expect(await screen.findByText(/Approved 2 of 2\. 1 skipped/)).toBeTruthy();
    expect(m.decide.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
  });

  it("shows the requester their own requests with progress: 1 of 2 approvals (AP01c)", async () => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [request({ approvals: 1 }), request({ id: "r2", status: "rejected", decidedNote: "Wait for the freeze" })] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    const mine = await screen.findByRole("region", { name: "Your approval requests" });
    await waitFor(() => expect(within(mine).getByText("1 of 2 approvals")).toBeTruthy());
    expect(within(mine).getByText(/Wait for the freeze/)).toBeTruthy();
  });
});

describe("See it running in the approvals list", () => {
  const address = { host: "staging.acme.com", url: "https://staging.acme.com/", label: "Web · Staging", source: "hosting", environmentId: "stage", environmentName: "Staging", repositoryFullName: "acme/web", pullRequestNumber: null, liveCommitSha: C, liveSince: null };
  const look = { id: "v1", host: "staging.acme.com", actor: "person", byName: "Dana", byYou: false, approvalId: null, pullRequestNumber: null, gatewayRequestId: "g2", repositoryFullName: "acme/web", commitSha: null, liveCommitSha: C, match: "unknown", buildChanged: false, startedAt: new Date().toISOString(), seconds: 60, pages: [{ path: "/", title: "", at: "" }], refusedCount: 0, probe: null, screenshots: [], phase: "after_outcome" };
  beforeEach(() => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.preview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [address], visits: [] } });
  });

  it("is offered on a merge approval, which approves a change nobody has to merge unseen", async () => {
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [request({ kind: "merge", repositoryFullName: "github:acme/web" })] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    expect(screen.getByText(/It doesn't deploy anything/)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "See it running" })).toBeTruthy();
  });

  it("is offered on an agent's request that names an environment, and not on one that names none", async () => {
    const gw = (over: Record<string, unknown>) => ({ id: "g1", agentName: "release-bot", actionKind: "deploy", environment: "staging", target: "acme/web", summary: "Deploy 1.4", riskLevel: "medium", awaitingSecondApprover: false, createdAt: new Date().toISOString(), expiresAt: "2099-01-01T00:00:00Z", visits: [], ...over });
    m.gateway.mockResolvedValue({ ok: true, data: { requests: [gw({ environmentId: "stage" }), gw({ id: "g3", agentName: "docs-bot", environmentId: null })], toCheck: [] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    await screen.findByText("docs-bot");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "See it running" })).toHaveLength(1));
  });

  it("lists agent changes to check, saying the result is the agent's own report and when people looked", async () => {
    const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
    const done = { id: "g2", agentName: "release-bot", environment: "staging", environmentId: "stage", target: "acme/web", summary: "Deploy 1.4", decidedAt: hourAgo, outcome: "succeeded", outcomeAt: hourAgo, visits: [look] };
    m.gateway.mockResolvedValue({ ok: true, data: { requests: [], toCheck: [done, { ...done, id: "g4", agentName: "infra-bot", environmentId: "prod", visits: [] }] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    const group = await screen.findByRole("region", { name: "Agent changes to check" });
    expect(within(group).getByText(/That is its own report\. Looked at once after the agent reported its result\./)).toBeTruthy();
    expect(within(group).getByText(/^Seen running by Dana, /)).toBeTruthy();
    expect(within(group).getByRole("button", { name: "See it running" })).toBeTruthy();
    // No registered address for production and nobody looked: nothing to show, so it is not listed.
    expect(within(group).queryByText(/infra-bot/)).toBeNull();
  });

  it("puts the agent change that did not succeed first, then the one nobody has seen", async () => {
    const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
    const row = (id: string, agentName: string, over: Record<string, unknown>) => ({ id, agentName, environment: "staging", environmentId: "stage", target: "acme/web", summary: "", decidedAt: hourAgo, outcome: "succeeded", outcomeAt: hourAgo, visits: [], ...over });
    m.gateway.mockResolvedValue({ ok: true, data: { requests: [], toCheck: [row("a", "seen-bot", { visits: [look] }), row("b", "unseen-bot", {}), row("c", "failed-bot", { outcome: "failed", visits: [look] })] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    const group = await screen.findByRole("region", { name: "Agent changes to check" });
    const text = group.textContent ?? "";
    expect(text.indexOf("failed-bot")).toBeGreaterThan(-1);
    expect(text.indexOf("failed-bot")).toBeLessThan(text.indexOf("unseen-bot"));
    expect(text.indexOf("unseen-bot")).toBeLessThan(text.indexOf("seen-bot", text.indexOf("unseen-bot") + 8));
    expect(within(group).getByText("Nobody has seen this running yet.")).toBeTruthy();
  });

  it("makes your own look the reason for your decision in one press", async () => {
    const gw = { id: "g1", agentName: "release-bot", actionKind: "deploy", environment: "staging", environmentId: "stage", target: "acme/web", summary: "Deploy 1.4", riskLevel: "medium", awaitingSecondApprover: false, createdAt: new Date().toISOString(), expiresAt: "2099-01-01T00:00:00Z", visits: [{ ...look, gatewayRequestId: "g1", byYou: true, byName: "You", phase: "before_decision" }] };
    m.gateway.mockResolvedValue({ ok: true, data: { requests: [gw], toCheck: [] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    const approve = await screen.findByRole("button", { name: "Approve" });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: "Use your look as the reason" }));
    expect((screen.getByLabelText("Reason for your decision") as HTMLInputElement).value).toBe("Saw it running on staging.acme.com");
    expect((approve as HTMLButtonElement).disabled).toBe(false);
    // Once it is the reason, the offer goes away; nothing was decided by pressing it.
    expect(screen.queryByRole("button", { name: "Use your look as the reason" })).toBeNull();
  });

  it("offers your own look at this commit as a ready reason on a deploy approval", async () => {
    const q = request({});
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [q] } });
    m.preview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [address], visits: [{ ...look, approvalId: q.id, gatewayRequestId: null, byYou: true, commitSha: q.commitSha, liveCommitSha: q.commitSha, match: "same" }] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Saw it running on staging.acme.com, serving this commit" }));
    expect((screen.getByLabelText("Reason") as HTMLInputElement).value).toBe("Saw it running on staging.acme.com, serving this commit");
  });

  it("shows no such group when the workspace has no address for what the agent changed", async () => {
    m.preview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [], visits: [] } });
    m.gateway.mockResolvedValue({ ok: true, data: { requests: [], toCheck: [{ id: "g2", agentName: "release-bot", environment: "staging", environmentId: "stage", target: "acme/web", summary: "", decidedAt: new Date().toISOString(), outcome: null, outcomeAt: null, visits: [] }] } });
    render(createElement(DeployApprovalsPanel, { environments }));
    await screen.findByText("Nothing is waiting for your decision.");
    expect(screen.queryByRole("region", { name: "Agent changes to check" })).toBeNull();
  });
});

describe("tenant and ring rollout", () => {
  const ringEnvs = [env("c", "Canary", "prod", { tags: ["tenant:internal", "ring:0"] }), env("m", "Mercy", "prod", { tags: ["tenant:mercy", "ring:0"] })];
  const status = (envs: Array<Record<string, unknown>>) => ({ ok: true, data: { commit: C, matched: envs.length, complete: false, nextRing: 0, rings: [{ ring: 0, state: "ready", environments: envs }] } });
  const fill = () => {
    fireEvent.change(screen.getByLabelText("Repository for the rollout"), { target: { value: "acme/ehr" } });
    fireEvent.change(screen.getByLabelText("Tag or branch to roll out"), { target: { value: "v1.4.0" } });
  };

  it("runs each next-ring environment's readiness check, shows why one is blocked, and deploys only the ready one with its promotion (DP08, DP08c)", async () => {
    m.fanOut.mockResolvedValue(status([
      { id: "c", name: "Canary", tier: "prod", state: "ready", executionId: null, promotion: { fromEnvironmentId: "stage", fromEnvironmentName: "Staging", executionId: "s1" } },
      { id: "m", name: "Mercy", tier: "prod", state: "ready", executionId: null },
    ]));
    m.preflight.mockImplementation(async (input: { environmentId: string }) => input.environmentId === "c" ? { ok: true, data: { sourceCommitSha: C, blockers: [] } } : { ok: false, error: "branch_policy_production_policy_required" });
    m.deploy.mockResolvedValue({ ok: true, data: { execution: null } });
    render(createElement(FanOutPanel, { environments: ringEnvs }));
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Check rollout" }));
    const reasons = await screen.findByRole("list", { name: "Why these environments can't deploy yet" });
    expect(reasons.textContent).toContain("Mercy:");
    expect(m.preflight).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "c", promotedFromExecutionId: "s1" }));
    fireEvent.click(screen.getByRole("button", { name: "Deploy ring 0 (1 ready)" }));
    await waitFor(() => expect(m.deploy).toHaveBeenCalledTimes(1));
    expect(m.deploy).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "c", promotedFromExecutionId: "s1" }));
  });

  it("clears the previous check's per-environment messages on every new check (DP08d)", async () => {
    m.fanOut.mockResolvedValue(status([{ id: "m", name: "Mercy", tier: "prod", state: "ready", executionId: null }]));
    m.preflight.mockResolvedValueOnce({ ok: false, error: "deployment_freeze_active" }).mockResolvedValue({ ok: true, data: { sourceCommitSha: C, blockers: [] } });
    render(createElement(FanOutPanel, { environments: ringEnvs }));
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Check rollout" }));
    expect(await screen.findByText(/Mercy: A deployment freeze is active/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check rollout" }));
    await waitFor(() => expect(screen.queryByText(/Mercy: A deployment freeze is active/)).toBeNull());
    expect(await screen.findByRole("button", { name: "Deploy ring 0" })).toBeTruthy();
  });
});

describe("deploying one environment", () => {
  it("keeps the emergency bypass hint, the client check and the server at 20 characters (DP07)", async () => {
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [{ id: "1", displayName: "acme/web", provider: "github" }] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    render(createElement(EnvironmentDeployPanel, { environment: environments[1], environments, identity, executions: [], onDeployed: vi.fn() }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Emergency bypass reason"), { target: { value: "x".repeat(15) } });
    expect(screen.getByText(/15 of at least 20 characters/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Check readiness" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Emergency bypass reason"), { target: { value: "x".repeat(20) } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Check readiness" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("checks readiness on its own once the form names a repository and ref, so Dispatch is ready without an extra press", async () => {
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [{ id: "1", displayName: "acme/web", provider: "github" }] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    m.preflight.mockResolvedValue({ ok: true, data: { sourceCommitSha: C, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [] } });
    render(createElement(EnvironmentDeployPanel, { environment: environments[0], environments, identity, executions: [], onDeployed: vi.fn() }));
    await waitFor(() => expect(m.preflight).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await waitFor(() => expect((screen.getByRole("button", { name: "Dispatch workflow" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(m.preflight).toHaveBeenCalledTimes(1); // once per form state, never a loop
  });

  it("offers Promote from an earlier deployment and points approvers to Deployments → Approvals (AP01d)", async () => {
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [{ id: "1", displayName: "acme/web", provider: "github" }] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    m.deploy.mockResolvedValue({ ok: false, error: "deploy_approval_required" });
    m.preflight.mockResolvedValue({ ok: true, data: { sourceCommitSha: C, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [] } });
    const executions = [{ id: "s1", environmentId: "stage", repositoryFullName: "acme/web", sourceRef: "main", sourceKind: "branch", sourceCommitSha: C, status: "completed", conclusion: "success", createdAt: "2026-12-01T10:00:00Z" }] as never;
    render(createElement(EnvironmentDeployPanel, { environment: environments[1], environments, identity, executions, onDeployed: vi.fn() }));
    expect(await screen.findByRole("option", { name: /Staging · acme\/web · aaaaaaaaaaaa/ })).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "Check readiness" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Check readiness" }));
    fireEvent.click(await screen.findByRole("button", { name: "Dispatch workflow" }));
    expect(await screen.findByText(/needs approval from its approvers/)).toBeTruthy();
    const mod = await import("../../../desktop/src/lib/desktopClient");
    (mod.desktopClient as unknown as { requestDeployApproval: unknown }).requestDeployApproval = vi.fn(async () => ({ ok: true, data: { request: { id: "r", status: "pending", requiredApprovals: 1, approvals: 0, expiresAt: "" }, existing: false } }));
    fireEvent.change(screen.getByLabelText(/Why this deployment is needed/), { target: { value: "Customer fix for checkout" } });
    fireEvent.click(screen.getByRole("button", { name: "Request approval" }));
    const note = await screen.findByText(/Approval requested for aaaaaaaaaaaa/);
    expect(note.textContent).toContain("Deployments → Approvals");
    expect(note.textContent).not.toContain("under Governance");
  });
});

describe("Deploy area", () => {
  it("shows a freeze started elsewhere as a Frozen until badge on the environment (RS04b)", async () => {
    const frozen = { freezes: [{ startUtc: "2026-12-03T00:00:00Z", endUtc: "2026-12-05T00:00:00Z", reason: "Incident" }] };
    m.envs.mockResolvedValue({ ok: true, data: { environments: [env("prod", "Production", "prod", { changeWindowRule: frozen })] } });
    m.execs.mockResolvedValue({ ok: true, data: { executions: [] } });
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    render(createElement(DeployLauncher, { identity, now: new Date("2026-12-03T12:00:00Z") }));
    const choice = await screen.findByRole("radio", { name: /Production/ });
    expect(choice.textContent).toMatch(/Frozen until Sat, Dec 5, 00:00 UTC/);
    expect(await screen.findByText("No deployment recorded here yet.")).toBeTruthy();
  });

  it("Deploy in window opens Deploy with the change's environment selected and the request linked, and says so when the environment is unknown", async () => {
    m.envs.mockResolvedValue({ ok: true, data: { environments } });
    m.execs.mockResolvedValue({ ok: true, data: { executions: [] } });
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.changeRequests.mockResolvedValue({ ok: true, data: [
      { id: "cr1", title: "Rotate TLS certificates", status: "submitted", submittedAt: "2026-12-05T10:00:00Z", closedAt: null },
      { id: "cr2", title: "Other change", status: "submitted", submittedAt: "2026-12-05T10:00:00Z", closedAt: null },
    ] });
    render(createElement(DeployLauncher, { identity }));
    expect((await screen.findByRole("radio", { name: /Staging/ })).getAttribute("aria-checked")).toBe("true");
    openDeployForChange({ requestId: "cr1", requestTitle: "Rotate TLS certificates", environment: "production" });
    await waitFor(() => expect(screen.getByRole("radio", { name: /Production/ }).getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByText(/Deploying to/).textContent).toContain("Production");
    const link = await screen.findByLabelText<HTMLSelectElement>(/Release request this deployment carries out/);
    await waitFor(() => expect(link.value).toBe("cr1"));
    openDeployForChange({ requestId: "cr2", requestTitle: "Other change", environment: "qa-eu" });
    expect(await screen.findByText(/“qa-eu” isn't one of your environments/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/isn't one of your environments/)).toBeNull();
  });

  it("Deploy now from the calendar selects that environment and says whose slot it is, without refusing", async () => {
    m.envs.mockResolvedValue({ ok: true, data: { environments } });
    m.execs.mockResolvedValue({ ok: true, data: { executions: [] } });
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    const at = new Date("2026-12-03T12:00:00Z");
    m.calendar.mockResolvedValue({ ok: true, data: { meId: "u", slots: [
      { id: "s1", environmentId: "prod", title: "card-portal v3.2", startsAt: "2026-12-03T11:30:00Z", endsAt: "2026-12-03T13:00:00Z", bookedBy: "Dana Park", bookedByUserId: "u2", status: "booked", createdAt: "2026-12-02T00:00:00Z" },
    ] } });
    render(createElement(DeployLauncher, { identity, now: at }));
    expect((await screen.findByRole("radio", { name: /Staging/ })).getAttribute("aria-checked")).toBe("true");
    openDeployForEnvironment("prod");
    await waitFor(() => expect(screen.getByRole("radio", { name: /Production/ }).getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByRole("radio", { name: /Production/ }).textContent).toContain("Booked");
    const line = await screen.findByTestId("deploy-slot-line");
    expect(line.textContent).toContain("Dana Park has this environment booked for card-portal v3.2");
    expect(line.textContent).toContain("You can still deploy");
  });

  it("Deploy now still lands on the environment when Deploy opens only after the calendar asked for it", async () => {
    m.envs.mockResolvedValue({ ok: true, data: { environments } });
    m.execs.mockResolvedValue({ ok: true, data: { executions: [] } });
    m.repos.mockResolvedValue({ ok: true, data: { repositories: [] } });
    m.checks.mockResolvedValue({ ok: true, data: { checks: [] } });
    m.toDecide.mockResolvedValue({ ok: true, data: { requests: [] } });
    m.mine.mockResolvedValue({ ok: true, data: { requests: [] } });
    openDeployForEnvironment("prod");
    render(createElement(DeployLauncher, { identity }));
    await waitFor(() => expect(screen.getByRole("radio", { name: /Production/ }).getAttribute("aria-checked")).toBe("true"));
  });

  it("Settings points to the Deployments tab instead of starting deployments", () => {
    const onOpenDeployments = vi.fn();
    render(createElement(StartDeploymentsHint, { onOpenDeployments }));
    expect(screen.getByText(/Deployments are started from the Deployments tab/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Deployments" }));
    expect(onOpenDeployments).toHaveBeenCalled();
  });
});
