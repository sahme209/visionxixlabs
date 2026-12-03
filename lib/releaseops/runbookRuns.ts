import "server-only";

/**
 * Executable runbooks (parity: Octopus runbook runs, Harness pipelines used as runbooks).
 *
 * A run asks to execute one runbook in one environment it is allowed to run in, with a reason. It needs
 * as many approvals as the strongest step says, or as the environment's approval rule says if that is
 * more, from the environment's approvers (its approver group, or owners and admins) other than the
 * requester, within 24 hours. An environment that requires a change ticket needs one for the run too.
 * Every gate (freeze, change window, change ticket, approvers still eligible) is checked again at the
 * moment the run starts, so an approval given before a freeze never runs inside it. Once approved, V19 verifies the runbook's GitHub Actions workflow
 * still exists at the head of its branch, records that commit, and starts the workflow with inputs
 * { runbook, environment, v19_runbook_run, reason }. The workflow does the work with the customer's own
 * credentials; V19 never runs commands itself. V19 then follows the run, and a run that executed a
 * different commit than the one verified is recorded as a source mismatch, never success.
 */
import { prisma } from "@/lib/db";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { resolveTenantScopedToken, parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { dispatchWorkflow, getWorkflowRun, resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { isDefiniteWorkflowDispatchRejection } from "@/lib/connectors/github/workflowDispatchOutcome";
import { missingRunbookInputs, workflowFileAtCommit } from "./imageWorkflowVerification";
import { appendAuditEvent, type AuditEventRepo } from "./auditEventResponder";
import { approvalsOf, decide, requiredApprovalsFor } from "./deployApprovals";
import { changeTicketGate } from "./changeTicketStore";
import { archivedTenantOf } from "./archivedTenant";
import { readGroupMembers, readMembership } from "./approverGroupStore";
import { approvalsStillValid, eligibleApprovers } from "./approverGroups";
import { runApprovalsRequired, runbookFromRow, validateRunbook } from "./runbookLibrary";
import { changeWindowGate } from "./releaseGates";

export const RUN_VALID_HOURS = 24;
const RUNNER_ROLES = ["owner", "admin", "operator"];
type Outcome<T> = { ok: true; data: T } | { ok: false; error: string; status: number };
const no = (error: string, status = 409) => ({ ok: false as const, error, status });

export interface RunView { id: string; runbookKey: string; runbookTitle: string; environment: string; reason: string; requestedBy: string; requiredApprovals: number; approvals: number; approverIds: string[]; status: string; conclusion: string | null; workflowUrl: string | null; createdAt: string; expiresAt: string }

const audit = (organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null, detailJson: Record<string, unknown>) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "runbook_run", subjectId, summary, actorUserId, detailJson }).catch(() => undefined);

/**
 * Ask to run a runbook in one environment. Dispatches at once when no step needs approval, except a
 * request made with an API key (`via`, for example from a monitoring alert): that always waits for at
 * least one person other than the key's owner to approve, so an alert can never run a runbook alone.
 */
export async function startRunbookRun(input: { organizationId: string; userId: string; roles: string[]; key: string; environment: string; reason: string; changeTicket?: string | null; via?: { apiKeyId: string; source: string | null } }): Promise<Outcome<{ id: string; status: string; requiredApprovals: number }>> {
  if (!input.roles.some((r) => RUNNER_ROLES.includes(r))) return no("runbook_runner_role_required", 403);
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) return no("reason_required", 400);
  const row = await prisma.workspaceRunbook.findFirst({ where: { organizationId: input.organizationId, key: input.key } });
  if (!row) return no("runbook_not_found", 404);
  const valid = validateRunbook(runbookFromRow(row));
  if (!valid.ok || !valid.runbook.enabled) return no("runbook_not_runnable");
  const exec = valid.runbook.execution;
  if (!exec) return no("runbook_not_executable");
  if (!exec.environments.includes(input.environment)) return no("runbook_environment_not_allowed");
  const environment = await prisma.environment.findFirst({ where: { organizationId: input.organizationId, slug: input.environment }, select: { id: true, slug: true, changeWindowRuleJson: true, changeTicketRule: true, approverGroupId: true, tags: true } });
  if (!environment) return no("environment_not_found", 404);
  if (await archivedTenantOf(input.organizationId, environment.tags)) return no("tenant_archived");
  // Runbooks change environments too: freezes and change windows apply to them.
  const window = changeWindowGate(environment.changeWindowRuleJson, new Date());
  if (!window.ok) return no(window.error);
  const ticket = await changeTicketGate({ organizationId: input.organizationId, changeTicketRule: environment.changeTicketRule, environmentSlug: environment.slug, ticketKey: input.changeTicket ?? null, commitSha: null, now: new Date(), actorUserId: input.userId });
  if (!ticket.ok) return no(ticket.error, ticket.error === "change_tickets_unavailable" ? 503 : 409);
  const environmentApprovals = await requiredApprovalsFor(input.organizationId, environment.id);
  const required = Math.max(runApprovalsRequired(valid.runbook), environmentApprovals, input.via ? 1 : 0);
  // A run that needs more approvers than exist (other than the requester) would wait forever; refuse it now.
  if (required > 0) {
    const membership = await readMembership(input.organizationId);
    const eligible = eligibleApprovers({ groupMembers: await readGroupMembers(input.organizationId, environment.approverGroupId ?? null).catch(() => []), ownersAndAdmins: membership.ownersAndAdmins, acceptedMembers: membership.accepted, requestedBy: input.userId });
    if (eligible.length < required) return no("not_enough_approvers", 409);
  }
  const run = await prisma.runbookRun.create({
    data: {
      organizationId: input.organizationId, runbookId: row.id, runbookVersion: row.version, environmentId: environment.id,
      repositoryFullName: exec.repository, workflowFile: exec.workflowFile, reason, requestedBy: input.userId,
      requiredApprovals: required, approverGroupId: environment.approverGroupId ?? null, changeTicket: ticket.ticketKey, status: "awaiting_approval", expiresAt: new Date(Date.now() + RUN_VALID_HOURS * 3_600_000),
    },
  });
  await audit(input.organizationId, "runbook.run_requested", run.id, `Asked to run ${valid.runbook.title} in ${environment.slug}${input.via ? ` with an API key${input.via.source ? ` (${input.via.source})` : ""}` : ""}: ${reason.slice(0, 200)}`, input.userId, { runbook: row.key, version: row.version, environment: environment.slug, requiredApprovals: required, ...(input.via ? { viaApiKey: input.via.apiKeyId, source: input.via.source } : {}) });
  if (required === 0) {
    const dispatched = await dispatchRunbookRun(input.organizationId, run.id, input.userId);
    return dispatched.ok ? { ok: true, data: { ...dispatched.data, requiredApprovals: 0 } } : dispatched;
  }
  return { ok: true, data: { id: run.id, status: "awaiting_approval", requiredApprovals: required } };
}

/** One of the environment's approvers, other than the requester, approves or rejects. The last approval dispatches. */
export async function decideRunbookRun(input: { organizationId: string; userId: string; roles: string[]; runId: string; decision: "approve" | "reject"; note?: string }): Promise<Outcome<{ id: string; status: string; approvals: number; error?: string }>> {
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:runbook_run:${input.runId}`}, 0))`;
    const run = await tx.runbookRun.findFirst({ where: { id: input.runId, organizationId: input.organizationId } });
    if (!run) return no("run_not_found", 404);
    const env = await tx.environment.findFirst({ where: { id: run.environmentId, organizationId: input.organizationId }, select: { approverGroupId: true } });
    if ((env?.approverGroupId ?? null) !== (run.approverGroupId ?? null)) return no("approver_rule_changed");
    if (run.approverGroupId) {
      const group = await tx.approverGroup.findFirst({ where: { id: run.approverGroupId, organizationId: input.organizationId }, select: { memberUserIds: true } });
      if (!group?.memberUserIds.includes(input.userId)) return no("not_in_approver_group", 403);
    } else if (!input.roles.includes("owner") && !input.roles.includes("admin")) return no("workspace_admin_required", 403);
    // A step that says "one admin" or "two different admins" means admins: an operator in the
    // environment's approver group can't stand in for one.
    const book = await tx.workspaceRunbook.findFirst({ where: { id: run.runbookId, organizationId: input.organizationId } });
    const spec = book ? validateRunbook(runbookFromRow(book)) : null;
    if (spec?.ok && runApprovalsRequired(spec.runbook) > 0 && !input.roles.includes("owner") && !input.roles.includes("admin")) return no("workspace_admin_required", 403);
    const next = decide({ status: run.status === "awaiting_approval" ? "pending" : run.status, requestedBy: run.requestedBy, required: run.requiredApprovals, approvals: approvalsOf(run.approvals), expiresAt: run.expiresAt }, { userId: input.userId, decision: input.decision, now: new Date() });
    if (!next.ok) return no(next.error, next.error === "self_approval_forbidden" ? 403 : 409);
    const status = next.status === "approved" ? "approved" : next.status === "rejected" ? "rejected" : "awaiting_approval";
    const note = input.note?.trim().slice(0, 500);
    const approvals = note && input.decision === "approve" ? next.approvals.map((a) => (a.userId === input.userId ? { ...a, note } : a)) : next.approvals;
    await tx.runbookRun.update({ where: { id: run.id }, data: { status, approvals: approvals as unknown as object } });
    return { ok: true as const, data: { id: run.id, status, approvals: next.approvals.length, title: run.repositoryFullName } };
  });
  if (!outcome.ok) return outcome;
  await audit(input.organizationId, input.decision === "approve" ? "runbook.run_approved" : "runbook.run_rejected", input.runId, `${input.decision === "approve" ? "Approved" : "Rejected"} runbook run ${input.runId}`, input.userId, { approvals: outcome.data.approvals });
  // The decision is recorded either way; if the start then fails, say so as the run's status, not as a failed decision.
  if (outcome.data.status === "approved") return dispatchRunbookRun(input.organizationId, input.runId, input.userId).then((r) => ({ ok: true as const, data: r.ok ? { ...r.data, approvals: outcome.data.approvals } : { id: input.runId, status: "dispatch_failed", approvals: outcome.data.approvals, error: r.error } }));
  return { ok: true, data: { id: input.runId, status: outcome.data.status, approvals: outcome.data.approvals } };
}

/** Claim an approved run once and start its workflow. */
export async function dispatchRunbookRun(organizationId: string, runId: string, actorUserId: string): Promise<Outcome<{ id: string; status: string }>> {
  const claimed = await prisma.runbookRun.updateMany({ where: { id: runId, organizationId, expiresAt: { gt: new Date() }, OR: [{ status: "approved" }, { status: "awaiting_approval", requiredApprovals: 0 }] }, data: { status: "dispatching" } });
  if (claimed.count !== 1) return no("run_not_dispatchable");
  const run = await prisma.runbookRun.findFirstOrThrow({ where: { id: runId, organizationId } });
  const runbook = await prisma.workspaceRunbook.findFirst({ where: { id: run.runbookId, organizationId } });
  const environment = await prisma.environment.findFirst({ where: { id: run.environmentId, organizationId }, select: { slug: true, tags: true, changeWindowRuleJson: true, changeTicketRule: true, approverGroupId: true } });
  const repo = parseRepositoryFullName(run.repositoryFullName);
  const fail = async (status: string, error: string) => {
    await prisma.runbookRun.updateMany({ where: { id: runId, organizationId, status: "dispatching" }, data: { status } });
    await audit(organizationId, "runbook.run_failed", runId, `Runbook run ${runId} was not started: ${error}`, actorUserId, { error });
    return no(error);
  };
  // The runbook must not have changed since it was approved.
  if (!runbook || runbook.version !== run.runbookVersion || !environment || !repo) return fail("dispatch_failed", "runbook_changed_since_request");
  // Every gate again, now: a freeze, a closed window, a ticket that was closed, or an approver who left.
  const window = changeWindowGate(environment.changeWindowRuleJson, new Date());
  if (!window.ok) return fail("dispatch_failed", window.error);
  // A tenant archived since the request is held, like a deploy.
  if (await archivedTenantOf(organizationId, environment.tags).catch(() => "unavailable")) return fail("dispatch_failed", "tenant_archived");
  // The environment's approval rule raised since the request: the run needs that many approvals now.
  const nowRequired = await requiredApprovalsFor(organizationId, run.environmentId).catch(() => Number.POSITIVE_INFINITY);
  if (nowRequired > run.requiredApprovals) return fail("dispatch_failed", "approval_rule_raised");
  const ticket = await changeTicketGate({ organizationId, changeTicketRule: environment.changeTicketRule, environmentSlug: environment.slug, ticketKey: run.changeTicket, commitSha: null, now: new Date(), actorUserId: run.requestedBy });
  if (!ticket.ok) return fail("dispatch_failed", ticket.error);
  if (run.requiredApprovals > 0) {
    if ((environment.approverGroupId ?? null) !== (run.approverGroupId ?? null)) return fail("dispatch_failed", "approver_rule_changed");
    const membership = await readMembership(organizationId);
    const eligible = eligibleApprovers({ groupMembers: await readGroupMembers(organizationId, run.approverGroupId ?? null).catch(() => []), ownersAndAdmins: membership.ownersAndAdmins, acceptedMembers: membership.accepted, requestedBy: run.requestedBy });
    if (!approvalsStillValid(approvalsOf(run.approvals).map((a) => a.userId), eligible)) return fail("dispatch_failed", "approver_no_longer_eligible");
  }
  const exec = runbook.executionRef ?? "main";
  const beforeWrite = () => assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, organizationId);
  try { await beforeWrite(); } catch { return fail("dispatch_failed", "governance_execution_coverage_unavailable"); }
  const token = await resolveTenantScopedToken(organizationId, repo);
  if (!token.ok) return fail("dispatch_failed", token.error);
  const head = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: exec, kind: "branch", installationToken: token.token });
  if (!head.ok) return fail("dispatch_failed", head.error);
  const present = await workflowFileAtCommit({ owner: repo.owner, repo: repo.repo, commitSha: head.data.commitSha, workflowFile: run.workflowFile, installationToken: token.token });
  if (present !== "present") return fail("dispatch_failed", present === "missing" ? "workflow_file_missing" : "workflow_file_unavailable");
  // Starting a workflow that doesn't declare the runbook inputs fails on GitHub's side; say why instead.
  const missingInputs = await missingRunbookInputs({ owner: repo.owner, repo: repo.repo, ref: head.data.commitSha, workflowFile: run.workflowFile, installationToken: token.token });
  if (Array.isArray(missingInputs) && missingInputs.length) return fail("dispatch_failed", "runbook_workflow_inputs_missing");
  await prisma.runbookRun.updateMany({ where: { id: runId, organizationId }, data: { dispatchCommitSha: head.data.commitSha } });
  const dispatched = await dispatchWorkflow({
    owner: repo.owner, repo: repo.repo, workflowFile: run.workflowFile, ref: exec,
    inputs: { runbook: runbook.key, environment: environment.slug, v19_runbook_run: run.id, reason: run.reason.slice(0, 200) },
    installationToken: token.token, beforeWrite,
  });
  if (!dispatched.ok) return fail(isDefiniteWorkflowDispatchRejection(dispatched.error) ? "dispatch_failed" : "outcome_unknown", isDefiniteWorkflowDispatchRejection(dispatched.error) ? "dispatch_failed" : "deployment_outcome_unknown");
  const status = dispatched.data.workflowRunId ? "queued" : "tracking_unavailable";
  await prisma.runbookRun.updateMany({ where: { id: runId, organizationId }, data: { status, workflowRunId: dispatched.data.workflowRunId, workflowUrl: dispatched.data.htmlUrl } });
  await audit(organizationId, "runbook.run_started", runId, `Started runbook ${runbook.title} in ${environment.slug} (.github/workflows/${run.workflowFile} at ${head.data.commitSha.slice(0, 12)})`, actorUserId, { runbook: runbook.key, environment: environment.slug, commit: head.data.commitSha, workflowRunId: dispatched.data.workflowRunId });
  return { ok: true, data: { id: runId, status } };
}

/** Refresh one run from GitHub. A run that executed another commit is a source mismatch. */
export async function observeRunbookRun(organizationId: string, runId: string): Promise<Outcome<{ status: string; conclusion: string | null }>> {
  const run = await prisma.runbookRun.findFirst({ where: { id: runId, organizationId } });
  if (!run) return no("run_not_found", 404);
  if (!run.workflowRunId || run.status === "completed") return { ok: true, data: { status: run.status, conclusion: run.conclusion } };
  const repo = parseRepositoryFullName(run.repositoryFullName);
  if (!repo) return no("run_repository_invalid", 422);
  const token = await resolveTenantScopedToken(organizationId, repo);
  if (!token.ok) return no(token.error);
  const observed = await getWorkflowRun({ owner: repo.owner, repo: repo.repo, workflowRunId: run.workflowRunId, installationToken: token.token });
  if (!observed.ok) return no("run_observation_failed", 502);
  const mismatch = Boolean(observed.data.headSha && run.dispatchCommitSha && observed.data.headSha !== run.dispatchCommitSha);
  const conclusion = observed.data.status === "completed" ? (mismatch ? "source_mismatch" : observed.data.conclusion) : null;
  const status = observed.data.status === "completed" ? "completed" : observed.data.status === "in_progress" ? "in_progress" : "queued";
  await prisma.runbookRun.updateMany({ where: { id: runId, organizationId, status: run.status }, data: { status, conclusion, ...(status === "completed" ? { completedAt: new Date(observed.data.updatedAt) } : {}) } });
  if (status === "completed") await audit(organizationId, "runbook.run_completed", runId, `Runbook run ${runId} finished: ${conclusion ?? "unknown"}`, null, { conclusion });
  return { ok: true, data: { status, conclusion } };
}

export async function listRunbookRuns(organizationId: string): Promise<RunView[]> {
  const runs = await prisma.runbookRun.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 50 });
  const runbooks = await prisma.workspaceRunbook.findMany({ where: { organizationId, id: { in: [...new Set(runs.map((r) => r.runbookId))] } }, select: { id: true, key: true, title: true } });
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(runs.map((r) => r.environmentId))] } }, select: { id: true, slug: true } });
  const now = Date.now();
  return runs.map((r) => ({
    id: r.id, runbookKey: runbooks.find((b) => b.id === r.runbookId)?.key ?? "", runbookTitle: runbooks.find((b) => b.id === r.runbookId)?.title ?? "", environment: envs.find((e) => e.id === r.environmentId)?.slug ?? "",
    reason: r.reason, requestedBy: r.requestedBy, requiredApprovals: r.requiredApprovals, approvals: approvalsOf(r.approvals).length, approverIds: approvalsOf(r.approvals).map((a) => a.userId),
    status: r.status === "awaiting_approval" && r.expiresAt.getTime() <= now ? "expired" : r.status, conclusion: r.conclusion, workflowUrl: r.workflowUrl,
    createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(),
  }));
}
