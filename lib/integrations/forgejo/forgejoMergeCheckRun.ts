import "server-only";

import { prisma } from "@/lib/db";
import { loadAppEnv } from "@/lib/config/env";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { loadForgejoCredential, recordForgejoCheck } from "./forgejoConnection";
import { createForgejoMergeCheckClient, runMergeChecks, type MergeCheckOutcome } from "./forgejoMergeCheckClient";
import type { MergeCheckRule } from "./mergeCheck";
import { v19ApprovedEnvironmentsFor } from "./forgejoMergeApprovals";
import { exceptionsAllowed } from "./mergeExceptions";
import { v19ExceptionsFor } from "./forgejoMergeExceptions";
import { codePullPath } from "./codePaths";
import { createForgejoCodeClient } from "./forgejoCodeClient";
import { conversationRuleOn } from "./conversationRule";
import { loadConversationEvidence } from "./conversationEvidenceServer";
import { loadDeploymentEvidence } from "./deployEvidenceServer";
import { nameRulesFromTags } from "./nameRules";
import { commitRulesFromTags } from "./commitRules";
import { fileRulesFromTags } from "./fileRules";
import { secretRuleFromTags } from "./secretRule";
import { loadSecretEvidence } from "./secretEvidenceServer";
import { dependencyPolicyTags, dependencyRuleFromTags } from "./dependencyRule";
import { loadDependencyEvidence } from "./dependencyEvidenceServer";
import { upToDateRuleOn } from "./upToDateRule";
import { loadFreshnessEvidence } from "./upToDateEvidenceServer";
import { trialRulesFromTags } from "./ruleTrials";
import { recordTrialHolds } from "./ruleTrialServer";
import { deployTargetsFromTags, PREVIEW_TARGET } from "./deployRule";
import { syncTagProtection } from "./releaseTagRuleServer";
import { autoRequestRecentPulls } from "./reviewRequestServer";

/**
 * Runs the V19 merge check for every repository the workspace registered on
 * its connected Forgejo / Gitea server. Used by the cockpit's "Check now"
 * button and the 5-minute cron.
 */

export type RepositoryMergeCheckResult =
  | { repository: string; ok: true; outcomes: MergeCheckOutcome[] }
  | { repository: string; ok: false; error: "forgejo_auth_failed" | "forgejo_status_write_denied" | "forgejo_api_failed" };

export interface MergeCheckRunSummary {
  connected: boolean;
  repositories: RepositoryMergeCheckResult[];
}

const KNOWN_ERRORS = new Set(["forgejo_auth_failed", "forgejo_status_write_denied", "forgejo_api_failed"]);

/**
 * The enabled deploy rules of one registered repository, as merge-check rules.
 * The V19 Code-only rules (resolved conversations, approval count, commit rules,
 * deploy before merging, file rules, secret protection, dependency review,
 * up to date before merging, and rules on trial)
 * apply only to repositories on the workspace's own server; GitHub repositories
 * deploying to the same environment get the shared rules alone.
 */
export async function loadMergeRules(organizationId: string, repositoryId: string, host: "v19_code" | "github"): Promise<MergeCheckRule[]> {
  const v19Code = host === "v19_code";
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId, repositoryId, enabled: true },
    select: {
      branchPattern: true, requireChangeTicket: true, requireTestsPassing: true, requiredCheckNames: true, requireCodeowners: true,
      environment: { select: { name: true, tags: true } },
    },
  });
  const targets = v19Code ? [...new Set(policies.flatMap((policy) => deployTargetsFromTags(policy.environment.tags ?? [])))] : [];
  const names: Record<string, string> = {};
  if (targets.some((target) => target !== PREVIEW_TARGET)) {
    // Names only label messages; the evidence reader resolves slugs again and fails closed on unknown ones.
    const rows = await prisma.environment.findMany({ where: { organizationId, slug: { in: targets } }, select: { slug: true, name: true } }).catch(() => []);
    for (const row of rows) names[row.slug] = row.name;
  }
  return policies.map((policy) => {
    const tags = policy.environment.tags ?? [];
    const commitRules = commitRulesFromTags(tags);
    const nameRules = nameRulesFromTags(tags);
    const requiredDeployments = deployTargetsFromTags(tags);
    return {
      branchPattern: policy.branchPattern,
      environmentName: policy.environment.name,
      requireChangeTicket: policy.requireChangeTicket,
      requireTestsPassing: policy.requireTestsPassing,
      requiredCheckNames: policy.requiredCheckNames,
      requireCodeOwners: policy.requireCodeowners,
      ...(v19Code ? {
        requireResolvedConversations: conversationRuleOn(tags),
        requiredApprovals: commitRules.approvals,
        commitMessage: commitRules.message,
        authorDomains: commitRules.domains,
        titleRule: nameRules.title,
        branchPatterns: nameRules.branches,
        requiredDeployments,
        deployTargetNames: Object.fromEntries(requiredDeployments.filter((target) => names[target]).map((target) => [target, names[target]])),
        fileRules: fileRulesFromTags(tags),
        blockSecrets: secretRuleFromTags(tags),
        dependencyPolicy: dependencyRuleFromTags(tags) ? dependencyPolicyTags(tags) : null,
        requireUpToDate: upToDateRuleOn(tags),
        trialRules: trialRulesFromTags(tags),
        allowExceptions: exceptionsAllowed(tags),
      } : {}),
    };
  });
}

export async function runForgejoMergeChecksForOrganization(
  organizationId: string,
  opts: { actorUserId?: string; signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<MergeCheckRunSummary> {
  const credential = await loadForgejoCredential(organizationId);
  if (!credential) return { connected: false, repositories: [] };

  const repositories = (await prisma.repository.findMany({
    where: { organizationId, provider: "forgejo" },
    orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }],
    select: { id: true, remoteOwner: true, remoteName: true, remoteUrl: true },
    take: 25,
  })).filter((repository) => {
    try { return new URL(repository.remoteUrl).origin === credential.baseUrl; } catch { return false; }
  });

  const appUrl = loadAppEnv().appUrl;
  const results: RepositoryMergeCheckResult[] = [];
  let sawAuthFailure = false;
  let sawSuccess = false;

  for (const repository of repositories) {
    const name = `${repository.remoteOwner}/${repository.remoteName}`;
    const rules = await loadMergeRules(organizationId, repository.id, "v19_code");
    try {
      const client = createForgejoMergeCheckClient(credential, { owner: repository.remoteOwner, name: repository.remoteName }, opts);
      const codeClient = createForgejoCodeClient(credential, { owner: repository.remoteOwner, name: repository.remoteName }, opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {});
      // The status links reviewers straight to the pull request in V19 Code.
      const targetUrl = (pull: { number: number }) => new URL(codePullPath(repository.remoteOwner, repository.remoteName, pull.number), appUrl).toString();
      const outcomes = await runMergeChecks(client, rules, targetUrl, {
        v19ApprovedEnvironments: (pull) => v19ApprovedEnvironmentsFor(organizationId, repository.remoteOwner, repository.remoteName, pull).catch(() => []),
        v19Exceptions: (pull) => v19ExceptionsFor(organizationId, repository.remoteOwner, repository.remoteName, pull).catch(() => ({})),
        conversations: (pull) => loadConversationEvidence(organizationId, codeClient, repository.id, pull.number),
        deployments: (pull, targets) => loadDeploymentEvidence(organizationId, name, pull, targets),
        secrets: (pull) => loadSecretEvidence(organizationId, codeClient, repository.id, pull.number),
        dependencies: (pull, policy) => loadDependencyEvidence(codeClient, pull.number, pull.headSha, policy),
        freshness: (pull) => loadFreshnessEvidence(organizationId, codeClient, repository.id, pull),
      });
      sawSuccess = true;
      results.push({ repository: name, ok: true, outcomes });
      // Rules on trial: remember each head they would have held, for the trial insights.
      await recordTrialHolds(organizationId, repository.id, name, outcomes);
      // Pull requests opened in the last 15 minutes: ask their code owners for a review, once (best-effort).
      await autoRequestRecentPulls({ organizationId, registered: { id: repository.id, owner: repository.remoteOwner, name: repository.remoteName }, codeClient, checkClient: client }).catch(() => 0);
      for (const outcome of outcomes.filter((item) => item.result === "posted")) {
        await appendAuditEvent(prisma as unknown as AuditEventRepo, {
          organizationId,
          kind: "forgejo.merge_check.posted",
          subjectKind: "repository",
          subjectId: repository.id,
          outcome: outcome.verdict.state === "success" ? "ok" : "blocked",
          summary: `V19 merge check on ${name}#${outcome.number}: ${outcome.verdict.state} (${outcome.verdict.description})`,
          actorUserId: opts.actorUserId ?? null,
          detailJson: { number: outcome.number, headSha: outcome.headSha, state: outcome.verdict.state, reasons: outcome.verdict.reasons, environments: outcome.verdict.environments, approvedIn: outcome.verdict.approvedIn ?? null, filesWaitingForOwners: outcome.verdict.filesWaitingForOwners ?? [], ignoredApprovals: outcome.verdict.ignoredApprovals ?? [], trialReasons: outcome.verdict.trial?.reasons ?? [], trialRules: outcome.verdict.trial?.rules ?? [] },
        });
      }
    } catch (error) {
      const code = error instanceof Error && KNOWN_ERRORS.has(error.message)
        ? error.message as "forgejo_auth_failed" | "forgejo_status_write_denied" | "forgejo_api_failed"
        : "forgejo_api_failed";
      if (code === "forgejo_auth_failed") sawAuthFailure = true;
      // Reads succeeded before a refused write, so the token itself is fine.
      if (code === "forgejo_status_write_denied") sawSuccess = true;
      results.push({ repository: name, ok: false, error: code });
    }
  }

  if (sawAuthFailure) await recordForgejoCheck(organizationId, "auth_failed");
  else if (sawSuccess) await recordForgejoCheck(organizationId, "ok");
  // Release tags only through V19: put back any tag protection the server lost (never removes one here).
  if (!sawAuthFailure) await syncTagProtection(organizationId, opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}).catch(() => null);
  return { connected: true, repositories: results };
}
