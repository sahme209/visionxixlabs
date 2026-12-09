// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  config: { apiBase: "https://fixture.test" },
  createReleaseResolutionDraft: vi.fn(), preflightAwsDeploy: vi.fn(), requestDeployApproval: vi.fn(), triggerAwsDeploy: vi.fn(),
  listDeploymentExecutions: vi.fn(), rollbackDeployment: vi.fn(), observeDeploymentExecution: vi.fn(),
  rollbackConfig: vi.fn(), rollbackConfigRestore: vi.fn(),
}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: client }));
import { environmentCandidates, environmentFromText, environmentMentioned, goalFromText, handoffText, needsChangeRequest, planSteps, repositoryFromText, runStatusText, sourceFromText, type PlanTarget } from "../../../desktop/src/lib/homePlan";
import { HomePlanRunner } from "../../../desktop/src/components/home/HomePlanRunner";
import { takeNavigationIntent } from "../../../desktop/src/lib/navigationIntent";

const environments = [
  { id: "e1", slug: "dev", name: "Development", tier: "dev" },
  { id: "e2", slug: "staging", name: "Staging", tier: "staging" },
  { id: "e3", slug: "prod", name: "Production", tier: "production" },
];
const production = environments[2];
const sha = "a1b2c3d4e5".padEnd(40, "0");

describe("reading a goal", () => {
  it("finds the environment by slug, name or tier word, only when unambiguous", () => {
    expect(environmentFromText("ship checkout to production", environments)?.id).toBe("e3");
    expect(environmentFromText("deploy to prod please", environments)?.id).toBe("e3");
    expect(environmentFromText("push it to staging", environments)?.id).toBe("e2");
    expect(environmentFromText("ship it somewhere", environments)).toBeUndefined();
    expect(environmentFromText("prod", [...environments, { id: "e4", slug: "prod-eu", name: "Prod EU", tier: "production" }])?.id).toBe("e3");
    expect(environmentFromText("production", [{ id: "a", slug: "a", name: "A", tier: "production" }, { id: "b", slug: "b", name: "B", tier: "production" }])).toBeUndefined();
  });
  it("reads a name at the end of a sentence", () => {
    expect(environmentFromText("Deploy main to Development.", environments)?.id).toBe("e1");
    expect(environmentFromText("Roll back acme/web in staging.", environments)?.id).toBe("e2");
    expect(repositoryFromText("Ship acme/web.", ["acme/payments-api", "acme/web"])).toBe("acme/web");
  });
  it("knows when a goal names an environment it can't pick out, so the plan won't use another one", () => {
    const twoProd = [{ id: "a", slug: "a", name: "A", tier: "production" }, { id: "b", slug: "b", name: "B", tier: "production" }];
    expect(environmentMentioned("deploy to production", twoProd)).toBe(true);
    expect(environmentMentioned("deploy to b", twoProd)).toBe(true);
    expect(environmentMentioned("ship it somewhere", environments)).toBe(false);
  });
  it("prefers the environment whose whole name was typed, as on the Mac (Development · dev beside V19 development)", () => {
    const mac = [
      { id: "d", slug: "dev", name: "Development", tier: "dev" },
      { id: "v", slug: "development", name: "V19 development", tier: "dev" },
      { id: "p", slug: "prod", name: "Production", tier: "production" },
    ];
    expect(environmentFromText("Deploy main to Development.", mac)?.id).toBe("d");
    expect(environmentFromText("Deploy main to V19 development", mac)?.id).toBe("v");
    expect(environmentCandidates("deploy to dev", mac).map((e) => e.id)).toEqual(["d"]);
    expect(environmentCandidates("ship to the sandbox", mac).map((e) => e.id)).toEqual(["d", "v"]);
  });
  it("finds the repository by full or short name", () => {
    expect(repositoryFromText("roll back payments-api in staging", ["acme/payments-api", "acme/web"])).toBe("acme/payments-api");
    expect(repositoryFromText("ship acme/web", ["acme/payments-api", "acme/web"])).toBe("acme/web");
    expect(repositoryFromText("ship it", ["acme/payments-api", "acme/web"])).toBeUndefined();
    expect(repositoryFromText("ship the checkout fix", ["acme/checkout-web", "acme/payments-api"])).toBe("acme/checkout-web");
    expect(repositoryFromText("ship the api fix", ["acme/checkout-api", "acme/payments-api"])).toBeUndefined();
  });
  it("reads a version tag, a named branch, or defaults to main", () => {
    expect(sourceFromText("ship v1.4.2 to prod")).toEqual({ sourceRef: "v1.4.2", sourceKind: "tag" });
    expect(sourceFromText("ship the fix from release/2026-12 to staging")).toEqual({ sourceRef: "release/2026-12", sourceKind: "branch" });
    expect(sourceFromText("ship the checkout fix from the hotfix branch")).toEqual({ sourceRef: "main", sourceKind: "branch" });
    expect(sourceFromText("ship the checkout fix")).toEqual({ sourceRef: "main", sourceKind: "branch" });
  });
  it("treats roll back, revert and undo as a rollback goal", () => {
    expect(goalFromText("Roll back payments in prod", "ship")).toBe("rollback");
    expect(goalFromText("revert yesterday's deploy", "ship")).toBe("rollback");
    expect(goalFromText("ship the fix", "ship")).toBe("ship");
  });
});

describe("plan steps", () => {
  const ship: PlanTarget = { goal: "ship", text: "Ship the checkout fix to production", repository: "acme/web", environment: production, sourceRef: "main", sourceKind: "branch" };
  it("ships through change request, checks, approval, deploy, watch and the Agent", () => {
    expect(planSteps(ship).map((step) => step.id)).toEqual(["change_request", "checks", "approval", "deploy", "watch", "agent"]);
  });
  it("skips the change request for dev environments only", () => {
    expect(needsChangeRequest(environments[0])).toBe(false);
    expect(needsChangeRequest({ id: "x", slug: "x", name: "X" })).toBe(true);
    expect(planSteps({ ...ship, environment: environments[0] })[0].id).toBe("checks");
  });
  it("rolls back through the last good version", () => {
    expect(planSteps({ ...ship, goal: "rollback" }).map((step) => step.id)).toEqual(["change_request", "find_version", "rollback", "watch", "agent"]);
  });
  it("hands the Agent the goal, scope and every recorded outcome", () => {
    const text = handoffText(ship, [{ step: "checks", summary: "Run deployment checks: Commit a1b2c3d passes the checks." }]);
    expect(text).toContain("Goal (ship a change): Ship the checkout fix to production");
    expect(text).toContain('Environment: "prod"');
    expect(text).toContain("- Run deployment checks: Commit a1b2c3d passes the checks.");
  });
  it("words run states plainly", () => {
    expect(runStatusText("completed", "success")).toEqual({ text: "Finished successfully.", finished: true, ok: true });
    expect(runStatusText("completed", "failure").ok).toBe(false);
    expect(runStatusText("in_progress", null).finished).toBe(false);
  });
});

describe("running a plan", () => {
  beforeEach(() => {
    Object.values(client).forEach((value) => { if (typeof value === "function") value.mockReset(); });
    client.rollbackConfig.mockResolvedValue({ ok: true, data: { canRestoreSecrets: true, canRestoreFlags: true, report: { verdict: "code_only", headline: "No V19 secret or flag changed since then", variables: "current", items: [], unchangedSecrets: 0, unchangedFlags: 0 } } });
  });
  afterEach(cleanup);
  const target: PlanTarget = { goal: "ship", text: "Ship the checkout fix to production", repository: "acme/web", environment: production, sourceRef: "main", sourceKind: "branch" };
  const step = (name: RegExp) => screen.getByRole("listitem", { name });

  it("runs each step for real, in order, through the server's gates", async () => {
    const onHandOff = vi.fn(), onOpenRelease = vi.fn(), onOpenDeployments = vi.fn();
    client.createReleaseResolutionDraft.mockResolvedValue({ ok: true, data: { id: "rr_1", title: "Ship the checkout fix to production", status: "draft", version: 1, correlationId: "c", submittedAt: null, replayed: false } });
    client.preflightAwsDeploy.mockResolvedValueOnce({ ok: true, data: { ready: false, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [{ error: "deploy_approval_required" }], risk: { level: "medium", reasons: [] } } })
      .mockResolvedValueOnce({ ok: true, data: { ready: true, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [] } });
    client.requestDeployApproval.mockResolvedValue({ ok: true, data: { request: { id: "ap_1", status: "pending", requiredApprovals: 1, approvals: 0, expiresAt: "2026-12-06T00:00:00Z" }, existing: false } });
    client.triggerAwsDeploy.mockResolvedValue({ ok: true, data: { dispatched: true, execution: { id: "x1", status: "in_progress", conclusion: null }, trackingAvailable: true, policyId: null, sourceRef: "main", sourceKind: "branch", governanceMode: "policy_enforced" } });
    client.observeDeploymentExecution.mockResolvedValue({ ok: true, data: { id: "x1", status: "completed", conclusion: "success" } });
    render(createElement(HomePlanRunner, { target, onOpenDeployments, onHandOff, onOpenRelease, onClose: vi.fn() }));
    expect(screen.getByText("0 of 6 done")).toBeTruthy();
    expect(within(step(/Deploy to Production/)).getByRole<HTMLButtonElement>("button", { name: "Deploy now" }).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save change request" }));
    await screen.findByRole("button", { name: "Open request" });
    expect(client.createReleaseResolutionDraft.mock.calls[0][0]).toMatchObject({ title: "Ship the checkout fix to production", applications: ["web"] });
    fireEvent.click(screen.getByRole("button", { name: "Open request" }));
    expect(onOpenRelease).toHaveBeenCalledWith({ id: "rr_1", version: 1 });

    fireEvent.click(screen.getByRole("button", { name: "Run checks" }));
    await screen.findByText(/Commit a1b2c3d passes the checks, but it needs approval\. Risk: medium\./);
    expect(client.preflightAwsDeploy).toHaveBeenCalledWith({ repositoryFullName: "acme/web", environmentId: "e3", sourceRef: "main", sourceKind: "branch" });

    fireEvent.click(screen.getByRole("button", { name: "Request approval" }));
    await screen.findByText(/Requested for a1b2c3d: 0 of 1 approvals/);
    expect(client.requestDeployApproval).toHaveBeenCalledWith(expect.objectContaining({ commitSha: sha, environmentId: "e3", repositoryFullName: "acme/web" }));
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await screen.findByText(/Approved: a1b2c3d no longer needs approval/);

    fireEvent.click(screen.getByRole("button", { name: "Deploy now" }));
    await screen.findByText("Finished successfully.");
    expect(client.triggerAwsDeploy).toHaveBeenCalledWith(expect.objectContaining({ repositoryFullName: "acme/web", environmentId: "e3", sourceRef: "main", idempotencyKey: expect.any(String) }));
    expect(screen.getByText("5 of 6 done")).toBeTruthy();
    // "Open in Deployments" opens this plan's own run, not whichever run is newest.
    fireEvent.click(within(step(/Watch/)).getByRole("button", { name: "Open in Deployments" }));
    expect(onOpenDeployments).toHaveBeenCalledTimes(1);
    expect(takeNavigationIntent("deployment-requests")).toEqual({ view: "deployment-requests", filter: "run", runId: "x1" });

    fireEvent.click(screen.getByRole("button", { name: "Hand off" }));
    expect(onHandOff.mock.calls[0][0]).toContain("- Deploy to Production: Started branch main in Production.");
    expect(screen.getByText("6 of 6 done")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hand off again" })).toBeTruthy();
  });

  it("says why when the server refuses, and never shows a fake success", async () => {
    client.preflightAwsDeploy.mockResolvedValue({ ok: true, data: { ready: false, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [{ error: "github_not_connected" }] } });
    render(createElement(HomePlanRunner, { target: { ...target, environment: environments[0] }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Run checks" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Connect the V19 GitHub App");
    expect(within(step(/Deploy to Development/)).getByRole<HTMLButtonElement>("button", { name: "Deploy now" }).disabled).toBe(true);
    expect(client.triggerAwsDeploy).not.toHaveBeenCalled();
  });

  it("shows the role restriction instead of deploy and rollback buttons", () => {
    render(createElement(HomePlanRunner, { target, deployBlockedReason: "Viewers can't deploy.", onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    expect(within(step(/Deploy to Production/)).getByText("Viewers can't deploy.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deploy now" })).toBeNull();
  });

  it("rolls back to the exact last good version after a confirm", async () => {
    const run = (over: Record<string, unknown>) => ({ id: "d", environmentId: "e1", repositoryFullName: "acme/web", sourceRef: "v1.2.0", sourceKind: "tag", sourceCommitSha: sha, status: "completed", conclusion: "success", createdAt: "2026-12-01T10:00:00Z", ...over });
    client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: [run({ id: "now", sourceRef: "v1.3.0", sourceCommitSha: "f".repeat(40), createdAt: "2026-12-04T10:00:00Z" }), run({ id: "good" })] } });
    client.rollbackDeployment.mockResolvedValue({ ok: true, data: { dispatched: true, rollback: true, rolledBackTo: sha, execution: null, trackingAvailable: false } });
    render(createElement(HomePlanRunner, { target: { ...target, goal: "rollback", environment: environments[0], text: "Roll back web in dev" }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Find version" }));
    await screen.findByText(/Last good version: a1b2c3d \(tag v1\.2\.0\)/);
    fireEvent.click(screen.getByRole("button", { name: "Roll back to a1b2c3d" }));
    expect(client.rollbackDeployment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm: redeploy a1b2c3d" }));
    await screen.findByText(/V19 can't follow this run from here/);
    expect(client.rollbackDeployment).toHaveBeenCalledWith({ executionId: "good", idempotencyKey: expect.any(String) });
  });

  it("lists what the rollback won't undo and files the ticked restores after it starts", async () => {
    const run = (over: Record<string, unknown>) => ({ id: "d", environmentId: "e1", repositoryFullName: "acme/web", sourceRef: "v1.2.0", sourceKind: "tag", sourceCommitSha: sha, status: "completed", conclusion: "success", createdAt: "2026-12-01T10:00:00Z", ...over });
    client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: [run({ id: "now", sourceRef: "v1.3.0", sourceCommitSha: "f".repeat(40), createdAt: "2026-12-04T10:00:00Z" }), run({ id: "good" })] } });
    client.rollbackDeployment.mockResolvedValue({ ok: true, data: { dispatched: true, rollback: true, rolledBackTo: sha, execution: null, trackingAvailable: false } });
    const served = (enabled: boolean) => ({ enabled, onVariant: "on", offVariant: "off", rolloutPercent: 100 });
    client.rollbackConfig.mockResolvedValue({ ok: true, data: { canRestoreSecrets: false, canRestoreFlags: true, report: {
      verdict: "config_changed", headline: "1 flag changed since then", variables: "current", unchangedSecrets: 0, unchangedFlags: 0,
      items: [{ kind: "flag", id: "flag:checkout", key: "checkout", name: "Checkout", state: "changed", then: served(false), now: served(true), restorable: true, why: "Turned on since then." }],
    } } });
    client.rollbackConfigRestore.mockResolvedValue({ ok: true, data: { outcomes: [{ id: "flag:checkout", ok: true, status: "awaiting_approval" }] } });
    render(createElement(HomePlanRunner, { target: { ...target, goal: "rollback", environment: environments[0], text: "Roll back web in dev" }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Find version" }));
    await screen.findByText(/Last good version: a1b2c3d/);
    fireEvent.click(screen.getByRole("button", { name: "Roll back to a1b2c3d" }));
    await screen.findByText(/1 flag changed since then/);
    expect(client.rollbackConfig).toHaveBeenCalledWith("good");
    fireEvent.click(await screen.findByRole("button", { name: "Confirm: redeploy a1b2c3d and restore 1" }));
    await waitFor(() => expect(client.rollbackConfigRestore).toHaveBeenCalledWith("good", ["flag:checkout"]));
    expect(client.rollbackDeployment).toHaveBeenCalledTimes(1);
    await screen.findByText(/Asked to restore 1 of 1/);
  });

  it("refuses honestly when there is nothing to roll back to", async () => {
    client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: [] } });
    render(createElement(HomePlanRunner, { target: { ...target, goal: "rollback", environment: environments[0] }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Find version" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("nothing to roll back"));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Roll back" }).disabled).toBe(true);
  });
  it("runs the whole plan on one press and waits for approvers by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      client.createReleaseResolutionDraft.mockResolvedValue({ ok: true, data: { id: "rr_1", title: "t", status: "draft", version: 1, correlationId: "c", submittedAt: null, replayed: false } });
      client.preflightAwsDeploy.mockResolvedValueOnce({ ok: true, data: { ready: false, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [{ error: "deploy_approval_required" }], risk: { level: "low", reasons: [] } } })
        .mockResolvedValueOnce({ ok: true, data: { ready: false, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [{ error: "deploy_approval_required" }] } })
        .mockResolvedValue({ ok: true, data: { ready: true, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [] } });
      client.requestDeployApproval.mockResolvedValue({ ok: true, data: { request: { id: "ap_1", status: "pending", requiredApprovals: 1, approvals: 0, expiresAt: "2026-12-06T00:00:00Z" }, existing: false } });
      client.triggerAwsDeploy.mockResolvedValue({ ok: true, data: { dispatched: true, execution: { id: "x1", status: "in_progress", conclusion: null }, trackingAvailable: true, policyId: null, sourceRef: "main", sourceKind: "branch", governanceMode: "policy_enforced" } });
      client.observeDeploymentExecution.mockResolvedValue({ ok: true, data: { id: "x1", status: "completed", conclusion: "success" } });
      render(createElement(HomePlanRunner, { target, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onOpenRelease: vi.fn(), onClose: vi.fn() }));
      fireEvent.click(screen.getByRole("button", { name: "Run the plan" }));
      await screen.findByText(/Waiting for approvers\. V19 checks every 15 seconds/);
      expect(client.createReleaseResolutionDraft).toHaveBeenCalledTimes(1);
      expect(client.requestDeployApproval).toHaveBeenCalledTimes(1);
      expect(client.triggerAwsDeploy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(client.triggerAwsDeploy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(15_000);
      await screen.findByText("Finished successfully.");
      expect(client.triggerAwsDeploy).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: /Run the plan/ })).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("stops where a step is refused and offers to run again", async () => {
    client.preflightAwsDeploy.mockResolvedValue({ ok: true, data: { ready: false, sourceCommitSha: sha, policyId: null, pullRequestUrl: null, governanceMode: "policy_enforced", blockers: [{ error: "github_not_connected" }] } });
    render(createElement(HomePlanRunner, { target: { ...target, environment: environments[0] }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Run the plan" }));
    await screen.findByText(/Stopped at "Run deployment checks"/);
    expect(screen.getByRole("button", { name: "Run the plan again" })).toBeTruthy();
    expect(client.triggerAwsDeploy).not.toHaveBeenCalled();
  });

  it("finds the version but leaves the rollback itself to a person", async () => {
    client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: [
      { id: "now", environmentId: "e1", repositoryFullName: "acme/web", sourceRef: "v1.3.0", sourceKind: "tag", sourceCommitSha: "f".repeat(40), status: "completed", conclusion: "success", createdAt: "2026-12-04T10:00:00Z" },
      { id: "good", environmentId: "e1", repositoryFullName: "acme/web", sourceRef: "v1.2.0", sourceKind: "tag", sourceCommitSha: sha, status: "completed", conclusion: "success", createdAt: "2026-12-01T10:00:00Z" },
    ] } });
    render(createElement(HomePlanRunner, { target: { ...target, goal: "rollback", environment: environments[0] }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Run the plan" }));
    await screen.findByText(/Ready to roll back to a1b2c3d\. Confirm it on the Roll back step\./);
    expect(screen.getByRole("button", { name: "Confirm: redeploy a1b2c3d" })).toBeTruthy();
    expect(client.rollbackDeployment).not.toHaveBeenCalled();
  });

  it("asks before closing a plan that is still working", async () => {
    const onClose = vi.fn();
    client.preflightAwsDeploy.mockReturnValue(new Promise(() => {}));
    render(createElement(HomePlanRunner, { target: { ...target, environment: environments[0] }, onOpenDeployments: vi.fn(), onHandOff: vi.fn(), onClose }));
    fireEvent.click(screen.getByRole("button", { name: "Run the plan" }));
    fireEvent.click(screen.getByRole("button", { name: /Close/ }));
    expect(onClose).not.toHaveBeenCalled();
    const ask = screen.getByRole("alertdialog", { name: "Close this plan?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Close/ }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop and close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
