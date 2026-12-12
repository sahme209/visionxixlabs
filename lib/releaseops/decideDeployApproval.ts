import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approvalsOf, decide } from "@/lib/releaseops/deployApprovals";
import { readSoloWorkspaceFacts, soloSelfApprovalDecision, type SoloWorkspaceRepo } from "@/lib/releaseops/soloSelfApproval";
import { approverWroteChange, separationRulesFor } from "@/lib/releaseops/independentApprovalGate";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { mergeApprovalWouldNotCount } from "@/lib/releaseops/approvalQueue";
import { roomForHandoffApproval } from "@/lib/approvalHandoff/handoffKernel";
import { environmentScopeRefusal } from "@/lib/iam/environmentScopeServer";

/**
 * Separation of duties at approval time: where a deploy rule for this GitHub repository and environment
 * requires an independent approver (always, or when an AI coding agent worked on the change), someone
 * who wrote, committed or opened the change can't approve it.
 * Checked before the request is locked, since it reads GitHub. Deploys check it again.
 */
async function independenceRefusal(organizationId: string, id: string, userId: string): Promise<{ status: number; error: string; message: string } | null> {
  const row = await prisma.deployApprovalRequest.findFirst({ where: { id, organizationId }, select: { kind: true, environmentId: true, repositoryFullName: true, commitSha: true } });
  if (!row || row.kind === "bypass" || row.kind === "merge" || row.kind === "exception") return null;
  const ref = parseRepositoryFullName(row.repositoryFullName);
  if (!ref) return null;
  const rules = await separationRulesFor(organizationId, row.environmentId, ref.owner, ref.repo);
  if (!rules.independentApprover && !rules.agentChanges) return null;
  const token = await resolveTenantScopedToken(organizationId, ref);
  if (!token.ok) return { status: 409, error: "change_writers_unverifiable", message: "This environment requires an approver who didn't work on the change, and V19 can't reach the repository on GitHub to check who did. Reconnect GitHub, then approve." };
  const refusal = await approverWroteChange({ organizationId, environmentId: row.environmentId, owner: ref.owner, repo: ref.repo, commitSha: row.commitSha, userId, rules, installationToken: token.token });
  return refusal ? { status: refusal.error === "approver_wrote_change" ? 403 : 409, ...refusal } : null;
}

export type DecideDeployApprovalResult =
  | { ok: true; status: string; approvals: number; requiredApprovals: number; kind?: string }
  | { ok: false; httpStatus: number; error: string; message?: string };

/**
 * Someone other than the requester approves or rejects one deploy approval request. The one exception
 * is a one-person workspace, whose owner may decide their own request (lib/releaseops/soloSelfApproval.ts). When the
 * environment names an approver group, only its members may decide (any role); otherwise owners
 * and admins.
 * Shared by the web cockpit and the desktop app; serialized per request and audited.
 */
export async function decideDeployApproval(input: { organizationId: string; userId: string; roles: string[]; id: string; decision: "approve" | "reject"; note?: unknown; /** When the deciding person's current sign-in was issued; needed only to decide one's own request. */ signedInAt?: Date | null;
  /** The V19 Agent approving for `userId` under their approval hand-off (lib/approvalHandoff). Approve only; never their own request. */
  byAgent?: { handoffId: string; conditions: string[] } }): Promise<DecideDeployApprovalResult> {
  const { organizationId, userId, id } = input;
  const body = { decision: input.decision, note: input.note };
  const byAgent = input.byAgent ?? null;
  if (byAgent && input.decision !== "approve") return { ok: false, httpStatus: 400, error: "agent_only_approves" };
  try {
    if (input.decision === "approve") {
      const refusal = await independenceRefusal(organizationId, id, userId);
      if (refusal) return { ok: false, httpStatus: refusal.status, error: refusal.error, message: refusal.message };
      // A GitHub merge approval the merge check wouldn't count (the approver wrote part of the pull request)
      // would mark the request approved while the pull request stays blocked. Refuse it and say why.
      const merge = await prisma.deployApprovalRequest.findFirst({ where: { id, organizationId, kind: "merge" }, select: { repositoryFullName: true, reason: true } }).catch(() => null);
      const wouldNotCount = merge ? await mergeApprovalWouldNotCount(organizationId, userId, merge).catch(() => null) : null;
      if (wouldNotCount) return { ok: false, httpStatus: 403, error: wouldNotCount.error, message: wouldNotCount.message };
      // An exception to V19 Code merge rules: the approver must have written no part of the pull request.
      const exception = await prisma.deployApprovalRequest.findFirst({ where: { id, organizationId, kind: "exception" }, select: { repositoryFullName: true, reason: true } }).catch(() => null);
      if (exception) {
        const refusal = await import("@/lib/integrations/forgejo/forgejoMergeExceptions").then((m) => m.exceptionApprovalRefusal(organizationId, userId, exception));
        if (refusal) return { ok: false, httpStatus: refusal.error === "approver_wrote_change" ? 403 : 409, error: refusal.error, message: refusal.message };
      }
    }
    // A custom role limited to chosen environments decides approvals only for those environments.
    const target = await prisma.deployApprovalRequest.findFirst({ where: { id, organizationId }, select: { environmentId: true } });
    if (target) {
      const outsideRole = await environmentScopeRefusal(organizationId, userId, target.environmentId);
      if (outsideRole) return { ok: false, httpStatus: outsideRole.status, error: outsideRole.error, message: outsideRole.message };
    }
    type Row = NonNullable<Awaited<ReturnType<typeof prisma.deployApprovalRequest.findFirst>>>;
    type Outcome = { kind: "error"; status: number; error: string } | { kind: "ok"; row: Row; result: string; approvals: number; self: boolean; signer?: string | null };
    const outcome: Outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:deploy_approval:${id}`}, 0))`;
      const row = await tx.deployApprovalRequest.findFirst({ where: { id, organizationId } });
      if (!row) return { kind: "error", status: 404, error: "request_not_found" };
      const env = await tx.environment.findFirst({ where: { id: row.environmentId, organizationId }, select: { approverGroupId: true } });
      if (row.kind === "bypass") {
        // An emergency bypass needs a second person. Where the environment names an approver group (a PCI CAB,
        // a PHI change board), that person must be in the group, whatever their role; without a group, an owner or admin.
        if (env?.approverGroupId) {
          const group = await tx.approverGroup.findFirst({ where: { id: env.approverGroupId, organizationId }, select: { memberUserIds: true } });
          if (!group?.memberUserIds.includes(userId)) return { kind: "error", status: 403, error: "not_in_approver_group" };
        } else if (!input.roles.includes("owner") && !input.roles.includes("admin")) return { kind: "error", status: 403, error: "workspace_admin_required" };
      // The rule in force now decides who may approve; a request made under another rule can't be decided.
      } else if ((env?.approverGroupId ?? null) !== (row.approverGroupId ?? null)) return { kind: "error", status: 409, error: "approver_rule_changed" };
      else if (row.approverGroupId) {
        const group = await tx.approverGroup.findFirst({ where: { id: row.approverGroupId, organizationId }, select: { memberUserIds: true } });
        if (!group?.memberUserIds.includes(userId)) return { kind: "error", status: 403, error: "not_in_approver_group" };
      } else if (!input.roles.includes("owner") && !input.roles.includes("admin")) {
        return { kind: "error", status: 403, error: "workspace_admin_required" };
      }
      // Like a signature: an approval records who signed, when and why. The reason is required.
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
      if (body.decision === "approve" && note.length < 3) return { kind: "error", status: 400, error: "approval_reason_required" };
      // A rejection is shown to the requester, so it needs a reason too.
      if (body.decision === "reject" && note.length < 3) return { kind: "error", status: 400, error: "rejection_reason_required" };
      // One's own request: only the owner of a one-person workspace, never for an emergency bypass.
      const now = new Date();
      let soloSelfApproval = false;
      if (byAgent) {
        // Handed-over approvals: deploys only, never one's own, and a rule of two or more keeps one live decision.
        if (row.kind !== "deploy") return { kind: "error", status: 403, error: "deploys_only" };
        if (row.requestedBy === userId) return { kind: "error", status: 403, error: "self_approval_forbidden" };
        if (!roomForHandoffApproval({ required: row.requiredApprovals, approvals: approvalsOf(row.approvals) as Array<{ byAgent?: boolean }> })) return { kind: "error", status: 409, error: "needs_a_live_decision" };
      }
      // Never one's own exception to merge rules either, even in a one-person workspace: an exception needs a second person.
      if (row.requestedBy === userId && row.kind === "exception" && body.decision === "approve") return { kind: "error", status: 403, error: "self_approval_forbidden" };
      if (row.requestedBy === userId && row.kind !== "bypass") {
        const facts = await readSoloWorkspaceFacts(tx as unknown as SoloWorkspaceRepo, organizationId, userId, now);
        const solo = soloSelfApprovalDecision(facts, { userId, signedInAt: input.signedInAt ?? null, now });
        if (!solo.ok) return { kind: "error", status: 403, error: solo.error };
        soloSelfApproval = true;
      }
      const signer = await tx.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
      const next = decide({ status: row.status, requestedBy: row.requestedBy, required: row.requiredApprovals, approvals: approvalsOf(row.approvals), expiresAt: row.expiresAt }, { userId, decision: body.decision, now, soloSelfApproval });
      if (!next.ok) return { kind: "error", status: next.error === "self_approval_forbidden" ? 403 : 409, error: next.error };
      // Each approver's reason and identity are kept with their approval, so none overwrites another.
      const approvals = body.decision === "approve" ? next.approvals.map((a) => (a.userId === userId ? { ...a, note, ...(signer?.email ? { email: signer.email } : {}), ...(signer?.name ? { name: signer.name } : {}), ...(byAgent ? { byAgent: true, handoffId: byAgent.handoffId, conditions: byAgent.conditions.slice(0, 8) } : {}) } : a)) : next.approvals;
      await tx.deployApprovalRequest.update({ where: { id }, data: { status: next.status, approvals: approvals as unknown as object, ...(note && body.decision === "reject" ? { decidedNote: note } : {}) } });
      return { kind: "ok", row, result: next.status, approvals: next.approvals.length, self: soloSelfApproval, signer: signer?.email ?? signer?.name ?? null };
    });
    if (outcome.kind === "error") return { ok: false, httpStatus: outcome.status, error: outcome.error };
    const bypass = outcome.row.kind === "bypass";
    const exception = outcome.row.kind === "exception";
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId,
      kind: exception ? (body.decision === "approve" ? "forgejo.merge_exception_approved" : "forgejo.merge_exception_rejected") : bypass ? (body.decision === "approve" ? "release.production_bypass_agreed" : "release.production_bypass_refused") : byAgent ? "deploy_approval.approved_by_agent" : outcome.self && body.decision === "approve" ? "deploy_approval.self_approved" : body.decision === "approve" ? "deploy_approval.approved" : "deploy_approval.rejected",
      subjectKind: "environment", subjectId: outcome.row.environmentId,
      summary: exception ? `${body.decision === "approve" ? "Approved" : "Rejected"} an exception to merge rules for ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)}: ${outcome.row.reason.slice(0, 300)}` : byAgent ? `The V19 Agent approved deploying ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} on behalf of ${outcome.signer ?? userId}, under their hand-off (${outcome.approvals}/${outcome.row.requiredApprovals})` : bypass ? `${body.decision === "approve" ? "Agreed to" : "Refused"} an emergency bypass for ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} requested by ${outcome.row.requestedBy}` : `${outcome.self ? (body.decision === "approve" ? "Self-approved (only member of a one-person workspace, fresh sign-in)" : "Withdrew own request for") : body.decision === "approve" ? "Approved" : "Rejected"} ${outcome.row.kind === "merge" ? "merging" : "deploying"} ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} (${outcome.approvals}/${outcome.row.requiredApprovals})`,
      actorUserId: userId, detailJson: { requestId: outcome.row.id, kind: outcome.row.kind, selfApproved: outcome.self, ...(byAgent ? { byAgent: true, onBehalfOf: userId, handoffId: byAgent.handoffId, conditions: byAgent.conditions.slice(0, 8) } : {}), note: typeof body.note === "string" ? body.note.trim().slice(0, 2000) : null } }).catch(() => undefined);
    if (exception) {
      await import("@/lib/integrations/forgejo/forgejoMergeExceptions").then((m) => m.recordExceptionDecision(organizationId, userId, outcome.row, body.decision, typeof body.note === "string" ? body.note.trim() : "")).catch(() => undefined);
    }
    // A merge approval on a GitHub pull request: update its v19/merge-check status now, not at the next 5-minute run.
    if (outcome.row.kind === "merge" && outcome.row.repositoryFullName.startsWith("github:")) {
      await import("@/lib/connectors/github/githubMergeCheckRun").then((m) => m.recheckGithubCommit(organizationId, outcome.row.repositoryFullName, outcome.row.commitSha)).catch(() => undefined);
    }
    return { ok: true, status: outcome.result, approvals: outcome.approvals, requiredApprovals: outcome.row.requiredApprovals, kind: outcome.row.kind };
  } catch {
    return { ok: false, httpStatus: 503, error: "deploy_approvals_unavailable" };
  }
}
