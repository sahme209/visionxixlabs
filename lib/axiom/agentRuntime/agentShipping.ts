import "server-only";
/**
 * The V19 Agent ships what it builds: it reads the workspace's V19 Hosting apps, deploys one to an
 * environment, and merges a reviewed pull request. Each action runs through V19's existing governed
 * paths, as the person the Agent works for:
 *
 *   - deploy: lib/hosting/appDeploy.ts (every gate of a governed deploy: environment approval rule,
 *     freezes, change tickets, branch policy, checks, audit). On top of that, an Agent deploy to a
 *     staging-like or production environment always needs at least one approval of the exact commit,
 *     even where the environment's own rule needs none;
 *   - merge: one approval of the exact head commit (kind "merge"), green CI on that commit, and
 *     GitHub's own merge precondition on the same SHA. Nobody approves their own request, except the
 *     owner of a one-person workspace (lib/releaseops/soloSelfApproval.ts).
 *
 * When an approval is missing, the Agent files the request for the person and says who decides; it
 * never approves anything itself (approve controls are also excluded from App control).
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { hostingOverview } from "@/lib/hosting/hostingApps";
import { governedAppDeploy, deployOutcome } from "@/lib/hosting/appDeploy";
import { approvalRequestStatus, bindApprovalClaim, findUsableApproval, markApprovalUsed, releaseUnboundApprovalClaim, requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";
import { deployApprovalsRequired } from "@/lib/releaseops/deployRisk";
import { requestApprovalFor } from "@/lib/releaseops/requestDeployApproval";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { getCommitCiStatus, getPullRequestForMerge, mergePullRequest, resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";

/** Environment tiers where an Agent deploy always needs a person's approval of the exact commit. */
export const AGENT_APPROVAL_TIERS = ["uat", "stage", "preprod", "prod"] as const;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TIER_ORDER = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"];

export type ShippingResult = { ok: true; result: unknown } | { ok: false; error: string };

/** Read-only: the workspace's hosted apps, where each runs, its URL and what is live; servers; environments. */
export async function listHostingAppsForAgent(organizationId: string): Promise<ShippingResult> {
  try {
    const overview = await hostingOverview(organizationId);
    return { ok: true, result: {
      apps: overview.apps.map((app) => ({
        appId: app.id, name: app.name, repositoryFullName: app.repositoryFullName, buildMode: app.buildMode,
        environments: app.environments.map((e) => ({ environmentId: e.environmentId, environmentName: e.environmentName, tier: e.tier, url: e.url, server: e.serverName, serverHealth: e.serverHealth, running: e.running, lastDeploy: e.last })),
      })),
      servers: overview.servers.map((s) => ({ name: s.name, health: s.health })),
      environments: overview.environments.map((e) => ({ environmentId: e.id, name: e.name, tier: e.tier })),
      ...(overview.servers.length === 0 ? { note: "No V19 Hosting server is connected to this workspace yet. A workspace owner or admin adds one in the cockpit under Hosting → Servers before anything can be deployed." } : {}),
      ...(overview.apps.length === 0 ? { appsNote: "No hosted apps yet. A workspace owner or admin creates one in the cockpit under Hosting → New app (repository, root directory, environments)." } : {}),
    } };
  } catch {
    return { ok: false, error: "hosting_unavailable" };
  }
}

async function auditAgent(organizationId: string, userId: string, kind: string, subjectId: string, summary: string, detailJson: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "agent_shipping", subjectId, summary, actorUserId: userId, detailJson: { origin: "v19_agent", ...detailJson } }).catch(() => undefined);
}

/** Deploy one hosted app's branch or tag to one environment, as the person the Agent works for. */
export async function deployHostingAppForAgent(input: { organizationId: string; userId: string; args: Record<string, unknown>; operationId: string }): Promise<ShippingResult> {
  const { organizationId, userId, args } = input;
  const appId = typeof args.appId === "string" ? args.appId : "";
  const environmentId = typeof args.environmentId === "string" ? args.environmentId : "";
  const ref = typeof args.ref === "string" ? args.ref.trim() : "";
  const refKind = args.refKind === "tag" ? "tag" : "branch";
  if (!ID.test(appId) || !ID.test(environmentId) || !ref || ref.length > 250 || /[\s~^:?*[\\]|\.\./.test(ref)) return { ok: false, error: "invalid_payload" };

  const [app, environment, target] = await Promise.all([
    prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true, name: true, repositoryFullName: true } }),
    prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, name: true, tier: true, tags: true, changeWindowRuleJson: true } }),
    prisma.hostingTarget.findFirst({ where: { appId, organizationId, environmentId }, select: { id: true, domains: true } }),
  ]).catch(() => [undefined, undefined, undefined] as const);
  if (app === undefined) return { ok: false, error: "hosting_unavailable" };
  if (!app) return { ok: false, error: "app_not_found" };
  if (!environment) return { ok: false, error: "environment_not_found" };
  if (!target) return { ok: false, error: "app_not_in_environment" };

  // Staging-like and production environments: always a person's approval of the exact commit.
  let agentApprovalId: string | null = null;
  if ((AGENT_APPROVAL_TIERS as readonly string[]).includes(environment.tier)) {
    const parsed = parseRepositoryFullName(app.repositoryFullName);
    if (!parsed) return { ok: false, error: "invalid_repository_full_name" };
    const token = await resolveTenantScopedToken(organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error };
    const resolved = await resolveGitReference({ owner: parsed.owner, repo: parsed.repo, ref, kind: refKind, installationToken: token.token });
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const commitSha = resolved.data.commitSha;
    const rule = await deployApprovalsRequired(organizationId, environment, new Date()).catch(() => ({ required: -1 }));
    if (rule.required < 0) return { ok: false, error: "deploy_approvals_unavailable" };
    const required = Math.max(1, rule.required);
    const usable = await findUsableApproval({ organizationId, environmentId, repositoryFullName: app.repositoryFullName, commitSha, now: new Date(), deployerUserId: userId, requiredApprovals: required }).catch(() => null);
    if (!usable) {
      const reason = typeof args.reason === "string" && args.reason.trim().length >= 10 ? args.reason.trim() : `V19 Agent: deploy ${app.name} (${ref}) to ${environment.name}.`;
      const request = await requestApprovalFor({ organizationId, userId, environmentId, repositoryFullName: app.repositoryFullName, commitSha, reason, requiredApprovals: required, kind: "deploy" });
      if (!request.ok) return { ok: false, error: request.error };
      const status = await approvalRequestStatus({ organizationId, environmentId, repositoryFullName: app.repositoryFullName, commitSha, deployerUserId: userId, requiredApprovals: required, now: new Date() }).catch(() => "Waiting for an approver in Deployments → Approvals.");
      await auditAgent(organizationId, userId, "agent.deploy_waiting_for_approval", app.id, `V19 Agent is waiting for approval to deploy ${app.name}@${commitSha.slice(0, 12)} to ${environment.name}`, { environmentId, commitSha, requestId: request.id });
      return { ok: true, result: { deployed: false, waitingForApproval: true, environment: environment.name, commitSha, approvalRequestId: request.id, nextStep: status } };
    }
    // The environment's own rule needs none, so the governed deploy won't claim it: claim it here.
    if (rule.required === 0) agentApprovalId = usable.id;
  }

  if (agentApprovalId && !(await markApprovalUsed(agentApprovalId, null).catch(() => false))) return { ok: false, error: "approval_already_used" };
  const outcome = await governedAppDeploy({ organizationId, userId, appId, input: { environmentId, ref, refKind }, idempotencyKey: input.operationId })
    .then(deployOutcome)
    .catch(() => ({ status: 503, ok: false, error: "deploy_unavailable", executionId: null, approvalRequired: false }));
  if (agentApprovalId) await settleAgentApprovalClaim(organizationId, agentApprovalId, input.operationId, outcome);
  if (outcome.approvalRequired) {
    // The environment's own rule asks for more than the Agent's floor: file it and say who decides.
    return { ok: true, result: { deployed: false, waitingForApproval: true, environment: environment.name, nextStep: "This environment's approval rule needs approvals for this exact commit. Ask an approver to decide it in Deployments → Approvals, then deploy again." } };
  }
  if (!outcome.ok) return { ok: false, error: outcome.error ?? `deploy_failed_${outcome.status}` };
  const url = target.domains[0] ? `https://${target.domains[0]}` : null;
  await auditAgent(organizationId, userId, "agent.deploy_started", app.id, `V19 Agent started a governed deploy of ${app.name} (${ref}) to ${environment.name}`, { environmentId, ref, executionId: outcome.executionId });
  return { ok: true, result: { deployed: true, app: app.name, environment: environment.name, ref, executionId: outcome.executionId, url, nextStep: "The deploy runs on the V19 Hosting server: it builds, starts the new version and checks health before switching traffic. Call list_hosting_apps to see when it is live." } };
}

/**
 * The Agent claimed an approval before the governed deploy, which only binds the approvals it claims itself.
 * A deploy that started records which deployment used it; a deploy refused before it reserved anything (a
 * freeze, a gate, a busy lane) gives it back, so the person doesn't have to approve the same commit again.
 * Whether anything was reserved is read from the deploy's own idempotency key; when that read fails the
 * approval stays used (never handed back for a deploy that may have started).
 */
async function settleAgentApprovalClaim(organizationId: string, approvalId: string, operationId: string, outcome: { ok: boolean; executionId: string | null }): Promise<void> {
  if (outcome.executionId) {
    await bindApprovalClaim(approvalId, outcome.executionId).catch(() => undefined);
    return;
  }
  if (outcome.ok) return;
  const reserved = await prisma.deploymentExecution.findFirst({ where: { organizationId, idempotencyKey: operationId }, select: { id: true } }).catch(() => undefined);
  if (reserved === null) await releaseUnboundApprovalClaim(approvalId).catch(() => undefined);
  else if (reserved) await bindApprovalClaim(approvalId, reserved.id).catch(() => undefined);
}

/** The environments a merge into this base branch feeds: branch policies first, else the highest tier. */
async function mergeEnvironment(organizationId: string, repositoryFullName: string, baseBranch: string): Promise<{ id: string; name: string } | null> {
  const [owner, name] = repositoryFullName.split("/");
  const repository = await prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: owner, remoteName: name }, select: { id: true } }).catch(() => null);
  if (repository) {
    const policies = await prisma.branchEnvironmentPolicy.findMany({ where: { organizationId, repositoryId: repository.id, enabled: true }, select: { branchPattern: true, environment: { select: { id: true, name: true, tier: true } } } }).catch(() => []);
    const fed = policies.filter((p) => matchesPattern(baseBranch, p.branchPattern)).map((p) => p.environment).sort((a, b) => TIER_ORDER.indexOf(b.tier) - TIER_ORDER.indexOf(a.tier));
    if (fed[0]) return { id: fed[0].id, name: fed[0].name };
  }
  const environments = await prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, tier: true }, take: 200 }).catch(() => []);
  const top = environments.sort((a, b) => TIER_ORDER.indexOf(b.tier) - TIER_ORDER.indexOf(a.tier))[0];
  return top ? { id: top.id, name: top.name } : null;
}

/** Merge one pull request after a person approved its exact head commit and its CI passed. */
export async function mergePullRequestForAgent(input: { organizationId: string; userId: string; args: Record<string, unknown> }): Promise<ShippingResult> {
  const { organizationId, userId, args } = input;
  const repositoryFullName = typeof args.repositoryFullName === "string" ? args.repositoryFullName : "";
  const parsed = parseRepositoryFullName(repositoryFullName);
  const number = typeof args.pullRequestNumber === "number" ? args.pullRequestNumber : Number.NaN;
  const method = args.mergeMethod === "merge" || args.mergeMethod === "rebase" ? args.mergeMethod : "squash";
  if (!parsed || !Number.isSafeInteger(number) || number < 1) return { ok: false, error: "invalid_payload" };
  const token = await resolveTenantScopedToken(organizationId, parsed);
  if (!token.ok) return { ok: false, error: token.error };
  const pull = await getPullRequestForMerge({ owner: parsed.owner, repo: parsed.repo, pullRequestNumber: number, installationToken: token.token });
  if (!pull.ok) return { ok: false, error: pull.error };
  const pr = pull.data;
  if (pr.merged) return { ok: true, result: { merged: true, alreadyMerged: true, pullRequest: pr.htmlUrl } };
  if (pr.state !== "open") return { ok: false, error: "pull_request_closed" };
  if (pr.draft) return { ok: false, error: "pull_request_is_draft" };
  if (pr.headRepository.toLowerCase() !== repositoryFullName.toLowerCase()) return { ok: false, error: "pull_request_from_fork" };

  // CI on the exact head commit must have passed (a repository with no checks is said so, not hidden).
  const ci = await getCommitCiStatus({ owner: parsed.owner, repo: parsed.repo, commitSha: pr.headSha, installationToken: token.token });
  if (!ci.ok) return { ok: false, error: ci.error };
  if (ci.data.state === "pending") return { ok: true, result: { merged: false, waitingForChecks: true, pullRequest: pr.htmlUrl, nextStep: "Checks are still running on this commit. Read them again with read_github_checks and merge once they pass." } };
  if (ci.data.state === "failure") return { ok: true, result: { merged: false, checksFailed: true, failedChecks: "failedChecks" in ci.data ? ci.data.failedChecks : [], pullRequest: pr.htmlUrl, nextStep: "Fix the failing checks on the branch first; a merge needs green checks on the exact commit." } };

  // A person's approval of this exact head commit.
  const environment = await mergeEnvironment(organizationId, repositoryFullName, pr.baseRef);
  if (!environment) return { ok: false, error: "no_environment_for_merge" };
  const subject = `github:${parsed.owner}/${parsed.repo}`;
  const required = Math.max(1, await requiredApprovalsFor(organizationId, environment.id).catch(() => 1));
  const usable = await findUsableApproval({ organizationId, environmentId: environment.id, repositoryFullName: subject, commitSha: pr.headSha, now: new Date(), deployerUserId: userId, requiredApprovals: required, kind: "merge" }).catch(() => null);
  if (!usable) {
    const reason = typeof args.reason === "string" && args.reason.trim().length >= 10 ? args.reason.trim() : `V19 Agent: merge pull request #${number} "${pr.title.slice(0, 120)}" into ${pr.baseRef}.`;
    const request = await requestApprovalFor({ organizationId, userId, environmentId: environment.id, repositoryFullName: subject, commitSha: pr.headSha, reason, requiredApprovals: required, kind: "merge" });
    if (!request.ok) return { ok: false, error: request.error };
    await auditAgent(organizationId, userId, "agent.merge_waiting_for_approval", subject, `V19 Agent is waiting for approval to merge ${repositoryFullName}#${number} at ${pr.headSha.slice(0, 12)}`, { pullRequestNumber: number, commitSha: pr.headSha, requestId: request.id });
    return { ok: true, result: { merged: false, waitingForApproval: true, pullRequest: pr.htmlUrl, commitSha: pr.headSha, approvalRequestId: request.id, checks: ci.data.state, nextStep: "Approval requested for this exact commit. It is decided in the app under Deployments → Approvals; a new push needs a new approval. Merge again once it is approved." } };
  }
  if (!(await markApprovalUsed(usable.id, null).catch(() => false))) return { ok: false, error: "approval_already_used" };
  const beforeWrite = () => assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, organizationId, AbortSignal.timeout(15_000));
  const merged = await mergePullRequest({ owner: parsed.owner, repo: parsed.repo, pullRequestNumber: number, expectedHeadSha: pr.headSha, method, installationToken: token.token, beforeWrite });
  if (!merged.ok) {
    // Only a definite refusal gives the approval back; an unknown outcome keeps it used.
    if (merged.error !== "action_outcome_unknown") await releaseUnboundApprovalClaim(usable.id).catch(() => undefined);
    return { ok: false, error: merged.error };
  }
  await auditAgent(organizationId, userId, "agent.merge_executed", subject, `V19 Agent merged ${repositoryFullName}#${number} at ${pr.headSha.slice(0, 12)} into ${pr.baseRef}${usable.selfApproved ? " (self-approved in a one-person workspace)" : ""}`, { pullRequestNumber: number, commitSha: pr.headSha, mergeCommitSha: merged.data.sha, approvalId: usable.id, method });
  return { ok: true, result: { merged: true, pullRequest: pr.htmlUrl, mergeCommitSha: merged.data.sha, into: pr.baseRef, checks: ci.data.state === "no_checks" ? "This repository has no CI checks on that commit." : "passed" } };
}
