import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { matchesPattern } from "@/lib/releaseops/branchValidationEvaluator";
import { approvalsOf, approverGroupFor } from "@/lib/releaseops/deployApprovals";
import { readGroupMembers, readMembership } from "@/lib/releaseops/approverGroupStore";
import { approvalsStillValid, eligibleApprovers } from "@/lib/releaseops/approverGroups";
import { emailWroteChange } from "@/lib/releaseops/approvalQueueKernel";
import { loadForgejoCredential } from "./forgejoConnection";
import { createForgejoMergeCheckClient, type ForgejoOpenPullRequest, type PullForApproval } from "./forgejoMergeCheckClient";
import { mergeApprovalSubject } from "./forgejoMergeApprovals";
import { loadMergeRules } from "./forgejoMergeCheckRun";
import {
  EXCEPTION_REASON_MAX, EXCEPTION_REASON_MIN, EXCEPTION_VALID_HOURS, exceptionPlan, exceptionReasonText, exceptionRuleNames,
  MERGE_EXCEPTION_KIND, parseExceptionReason, parseExceptionRules, type ExceptionRule,
} from "./mergeExceptions";
import type { TrialRule } from "./ruleTrials";

/**
 * Exceptions to V19 Code merge rules: asking, reading back the approved ones, and marking them used.
 * Rules in mergeExceptions.ts (pure). Stored as a DeployApprovalRequest of kind "exception" with a
 * `forgejo:` subject, so it can never be used as a deploy or merge approval (those ask for their own kinds),
 * and it shows in every approvals queue (desktop, cockpit, bell, Needs you) like any other decision.
 */

export type RequestExceptionError =
  | "invalid_rules" | "reason_required" | "rule_not_enforced" | "exceptions_not_allowed" | "head_changed"
  | "pull_request_closed" | "pull_request_not_found" | "repository_not_registered"
  | "forgejo_not_connected" | "forgejo_auth_failed" | "forgejo_api_failed";

export type RequestExceptionResult =
  | { ok: true; requests: Array<{ id: string; environment: string; status: string; created: boolean }> }
  | { ok: false; error: RequestExceptionError; detail?: string[] };

async function registeredRepository(organizationId: string, repository: string) {
  const credential = await loadForgejoCredential(organizationId);
  if (!credential) return { ok: false as const, error: "forgejo_not_connected" as const };
  const [owner, name, extra] = repository.split("/");
  if (!owner || !name || extra !== undefined) return { ok: false as const, error: "repository_not_registered" as const };
  const registered = (await prisma.repository.findMany({
    where: { organizationId, provider: "forgejo", remoteOwner: owner, remoteName: name },
    select: { id: true, remoteUrl: true },
    take: 5,
  })).find((row) => { try { return new URL(row.remoteUrl).origin === credential.baseUrl; } catch { return false; } });
  if (!registered) return { ok: false as const, error: "repository_not_registered" as const };
  return { ok: true as const, credential, owner, name, repositoryId: registered.id };
}

export async function requestMergeException(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  /** The head commit the person looked at; a newer push refuses. */
  headSha: string;
  rules: unknown;
  reason: unknown;
  fetchImpl?: typeof fetch;
}): Promise<RequestExceptionResult> {
  const rules = parseExceptionRules(input.rules);
  if (!rules) return { ok: false, error: "invalid_rules" };
  const why = typeof input.reason === "string" ? input.reason.trim().replace(/\s+/g, " ") : "";
  if (why.length < EXCEPTION_REASON_MIN || why.length > EXCEPTION_REASON_MAX) return { ok: false, error: "reason_required" };

  const repo = await registeredRepository(input.organizationId, input.repository);
  if (!repo.ok) return { ok: false, error: repo.error };
  let pull: ForgejoOpenPullRequest | null;
  try {
    pull = await createForgejoMergeCheckClient(repo.credential, { owner: repo.owner, name: repo.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}).getPullRequest(input.number);
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === "forgejo_auth_failed" ? "forgejo_auth_failed" : "forgejo_api_failed" };
  }
  if (!pull) return { ok: false, error: "pull_request_not_found" };
  if (!pull.open) return { ok: false, error: "pull_request_closed" };
  if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };

  const applying = (await loadMergeRules(input.organizationId, repo.repositoryId, "v19_code")).filter((rule) => matchesPattern(pull!.targetBranch, rule.branchPattern));
  const plan = exceptionPlan(applying, rules);
  if (!plan.ok) return { ok: false, error: plan.error, detail: plan.error === "rule_not_enforced" ? plan.rules : plan.environments };

  const environments = await prisma.environment.findMany({ where: { organizationId: input.organizationId, name: { in: plan.environments } }, select: { id: true, name: true } });
  const subject = mergeApprovalSubject(repo.owner, repo.name);
  const reason = exceptionReasonText({ owner: repo.owner, name: repo.name, number: pull.number, targetBranch: pull.targetBranch, rules, why });
  const now = new Date();
  const requests: Array<{ id: string; environment: string; status: string; created: boolean }> = [];
  for (const environment of environments) {
    const open = await prisma.deployApprovalRequest.findMany({
      where: { organizationId: input.organizationId, environmentId: environment.id, repositoryFullName: subject, commitSha: pull.headSha, kind: MERGE_EXCEPTION_KIND, status: { in: ["pending", "approved"] }, expiresAt: { gt: now } },
      select: { id: true, status: true, reason: true },
      take: 20,
    });
    const same = open.find((row) => {
      const parsed = parseExceptionReason(row.reason);
      return parsed?.number === pull!.number && parsed.rules.join(",") === rules.join(",");
    });
    if (same) { requests.push({ id: same.id, environment: environment.name, status: same.status, created: false }); continue; }
    const created = await prisma.deployApprovalRequest.create({
      data: {
        organizationId: input.organizationId,
        environmentId: environment.id,
        repositoryFullName: subject,
        commitSha: pull.headSha,
        reason,
        requestedBy: input.userId,
        requiredApprovals: 1,
        approverGroupId: await approverGroupFor(input.organizationId, environment.id),
        kind: MERGE_EXCEPTION_KIND,
        expiresAt: new Date(now.getTime() + EXCEPTION_VALID_HOURS * 3_600_000),
      },
      select: { id: true, status: true },
    });
    requests.push({ id: created.id, environment: environment.name, status: created.status, created: true });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.merge_exception_requested",
      subjectKind: "repository",
      subjectId: repo.repositoryId,
      summary: `Asked for an exception from ${exceptionRuleNames(rules)} to merge ${repo.owner}/${repo.name}#${pull.number} (${pull.headSha.slice(0, 12)}) into ${pull.targetBranch}, which feeds ${environment.name}`,
      actorUserId: input.userId,
      detailJson: { requestId: created.id, environment: environment.name, number: pull.number, headSha: pull.headSha, targetBranch: pull.targetBranch, rules, reason: why },
    }).catch(() => undefined);
  }
  return { ok: true, requests };
}

/**
 * Exceptions approved inside V19 for this pull request's head commit, by environment name.
 * Counted only while: still within 24 hours, for this pull request, approved by someone other
 * than the requester who wrote and committed no part of the change, under the environment's
 * approver rule as it is now, by someone who may still approve. Used exceptions don't count again.
 */
export async function v19ExceptionsFor(
  organizationId: string,
  owner: string,
  name: string,
  pull: Pick<PullForApproval, "number" | "headSha" | "authorEmail" | "contributorEmails">,
  now: Date = new Date(),
): Promise<Record<string, TrialRule[]>> {
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId, repositoryFullName: mergeApprovalSubject(owner, name), commitSha: pull.headSha, kind: MERGE_EXCEPTION_KIND, status: "approved", expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { environmentId: true, requestedBy: true, approvals: true, approverGroupId: true, reason: true, requiredApprovals: true },
    take: 50,
  });
  if (rows.length === 0) return {};
  const writers = [pull.authorEmail, ...(pull.contributorEmails ?? [])].filter(Boolean);
  const membership = await readMembership(organizationId);
  const granted = new Map<string, Set<ExceptionRule>>();
  for (const row of rows) {
    const parsed = parseExceptionReason(row.reason);
    if (!parsed || parsed.number !== pull.number) continue;
    const groupId = await approverGroupFor(organizationId, row.environmentId);
    if ((row.approverGroupId ?? null) !== groupId) continue;
    const approvals = approvalsOf(row.approvals) as Array<{ userId: string; email?: string }>;
    if (approvals.length < Math.max(1, row.requiredApprovals)) continue;
    if (approvals.some((approval) => approval.userId === row.requestedBy)) continue;
    if (approvals.some((approval) => emailWroteChange(approval.email, writers))) continue;
    const eligible = eligibleApprovers({ groupMembers: await readGroupMembers(organizationId, groupId), ownersAndAdmins: membership.ownersAndAdmins, acceptedMembers: membership.accepted, requestedBy: row.requestedBy });
    if (!approvalsStillValid(approvals.map((approval) => approval.userId), eligible)) continue;
    const set = granted.get(row.environmentId) ?? new Set<ExceptionRule>();
    for (const rule of parsed.rules) set.add(rule);
    granted.set(row.environmentId, set);
  }
  if (granted.size === 0) return {};
  const environments = await prisma.environment.findMany({ where: { organizationId, id: { in: [...granted.keys()] } }, select: { id: true, name: true } });
  return Object.fromEntries(environments.map((environment) => [environment.name, [...(granted.get(environment.id) ?? [])]]));
}

/** After a merge from V19 used them: the approved exceptions for that head commit can't be used again. */
export async function markExceptionsUsed(organizationId: string, owner: string, name: string, headSha: string): Promise<void> {
  await prisma.deployApprovalRequest.updateMany({
    where: { organizationId, repositoryFullName: mergeApprovalSubject(owner, name), commitSha: headSha, kind: MERGE_EXCEPTION_KIND, status: "approved" },
    data: { status: "used", usedAt: new Date() },
  });
}

/**
 * Approving an exception the merge check wouldn't count: the approver's email is on a commit of the
 * pull request. Refused at approval time with the reason, like merge approvals on GitHub.
 * Unreadable commits refuse too, because then V19 can't tell.
 */
export async function exceptionApprovalRefusal(organizationId: string, userId: string, row: { repositoryFullName: string; reason: string }): Promise<{ error: "approver_wrote_change" | "change_writers_unverifiable"; message: string } | null> {
  const parsed = parseExceptionReason(row.reason);
  if (!parsed) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
  const repo = await registeredRepository(organizationId, `${parsed.owner}/${parsed.name}`);
  const unverifiable = { error: "change_writers_unverifiable" as const, message: "V19 couldn't read who wrote this pull request on V19 Code, so it can't tell whether you did. Try again in a moment." };
  if (!repo.ok || !user?.email) return unverifiable;
  try {
    const client = createForgejoMergeCheckClient(repo.credential, { owner: repo.owner, name: repo.name });
    const [pull, contributors] = await Promise.all([client.getPullRequest(parsed.number), client.listCommitContributors(parsed.number)]);
    if (!contributors.complete) return unverifiable;
    if (!emailWroteChange(user.email, [pull?.authorEmail ?? "", ...contributors.emails].filter(Boolean))) return null;
  } catch {
    return unverifiable;
  }
  return { error: "approver_wrote_change", message: `You wrote or committed part of #${parsed.number}, so you can't approve an exception for it. Ask another person who may approve this environment.` };
}

/**
 * The decision on an exception, also written against the repository so the pull request's
 * activity and change record show it (the approvals queue records it against the environment).
 */
export async function recordExceptionDecision(organizationId: string, userId: string, row: { id: string; reason: string; commitSha: string }, decision: "approve" | "reject", note: string): Promise<void> {
  const parsed = parseExceptionReason(row.reason);
  if (!parsed) return;
  const repo = await prisma.repository.findFirst({ where: { organizationId, provider: "forgejo", remoteOwner: parsed.owner, remoteName: parsed.name }, select: { id: true } });
  if (!repo) return;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId,
    kind: decision === "approve" ? "forgejo.merge_exception_approved" : "forgejo.merge_exception_rejected",
    subjectKind: "repository",
    subjectId: repo.id,
    summary: `${decision === "approve" ? "Approved" : "Rejected"} an exception from ${exceptionRuleNames(parsed.rules)} for ${parsed.owner}/${parsed.name}#${parsed.number} at ${row.commitSha.slice(0, 12)}: ${note.slice(0, 300)}`,
    actorUserId: userId,
    detailJson: { requestId: row.id, number: parsed.number, headSha: row.commitSha, rules: parsed.rules, note: note.slice(0, 2000) },
  });
}

export interface ExceptionView {
  id: string;
  environment: string;
  rules: ExceptionRule[];
  why: string;
  status: string;
  requestedBy: string;
  approvedBy: string | null;
  createdAt: string;
  expiresAt: string;
}

/** Exceptions asked for on this pull request's head commit, newest first, for the pull request page. */
export async function listExceptionsFor(organizationId: string, owner: string, name: string, number: number, headSha: string): Promise<ExceptionView[]> {
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId, repositoryFullName: mergeApprovalSubject(owner, name), commitSha: headSha, kind: MERGE_EXCEPTION_KIND },
    orderBy: { createdAt: "desc" },
    select: { id: true, environmentId: true, reason: true, status: true, requestedBy: true, approvals: true, createdAt: true, expiresAt: true },
    take: 20,
  });
  const views = rows.map((row) => ({ row, parsed: parseExceptionReason(row.reason) })).filter((item) => item.parsed?.number === number);
  if (views.length === 0) return [];
  const ids = [...new Set(views.flatMap(({ row }) => [row.requestedBy, ...(approvalsOf(row.approvals) as Array<{ userId: string }>).map((a) => a.userId)]))];
  const [people, environments] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }),
    prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(views.map(({ row }) => row.environmentId))] } }, select: { id: true, name: true } }),
  ]);
  const who = (id: string) => { const person = people.find((p) => p.id === id); return person?.name ?? person?.email ?? "Someone no longer in this workspace"; };
  const now = Date.now();
  return views.map(({ row, parsed }) => {
    const approver = (approvalsOf(row.approvals) as Array<{ userId: string }>)[0];
    return {
      id: row.id,
      environment: environments.find((env) => env.id === row.environmentId)?.name ?? "An environment",
      rules: parsed!.rules,
      why: parsed!.why,
      status: (row.status === "pending" || row.status === "approved") && row.expiresAt.getTime() <= now ? "expired" : row.status,
      requestedBy: who(row.requestedBy),
      approvedBy: approver ? who(approver.userId) : null,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  });
}

export { EXCEPTION_REASON_MAX, EXCEPTION_REASON_MIN };
