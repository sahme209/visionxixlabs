import "server-only";
import { emailApprovalRequest } from "@/lib/releaseops/releaseEmailNotificationsServer";

import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { changeTicketGate } from "@/lib/releaseops/changeTicketStore";
import { APPROVAL_VALID_HOURS, approverGroupFor, bypassAgreement, findUsableApproval, markApprovalUsed, releaseUnboundApprovalClaim, requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";
import { changeWindowGate } from "@/lib/releaseops/releaseGates";
import { readStabilityWarning, type StabilityRepo } from "@/lib/releaseops/stabilityWarning";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { decideAutoRollback, type RollbackSignals } from "@/lib/releaseops/autoRollbackDecider";
import { decideStage, stagePolicyFor } from "./blastRadius";
import { evaluateContract, matchContract, type ConfigContractRule, type ContentFacts } from "./configContract";
import { approvalsForRisk, localClock, looksDestructive, scoreChangeRisk, type ChangeKind, type RiskLevel } from "./changeRisk";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";

/**
 * Universal change intake (IO boundary). Every change that can take production down, not only code
 * deployments, goes through the same gates: tenant, change window and freeze, change ticket, approvals
 * (environment rule raised by risk), and a staged blast radius. Gates are checked again when the change
 * is reported applied, so a change approved before a freeze can't be applied inside it.
 */

export interface ChangeSubmission {
  organizationId: string; apiKeyId: string; environmentSlug: string;
  kind: Exclude<ChangeKind, "deployment">; target: string; summary: string; contentHash: string;
  blastRadiusPercent: number; destructive: boolean; rollbackPlan: string | null; executorIdentity: string | null;
  changeTicket: string | null; declaredRisk?: RiskLevel; agentId: string | null; emergency: boolean; emergencyReason: string | null;
  /** The exact content, when sent. Required for a target with a config contract; its sha256 must be contentHash. */
  content?: string;
  /**
   * A signed-in person submitting from V19 itself (V19 Flags in the cockpit) instead of an API key. Must be a
   * current member; apiKeyId then names the V19 surface (for example "v19-flags").
   */
  actorUserId?: string;
  /**
   * A later step of a plan whose first step claimed this approval (V19 Flags rollout steps). Counts only for
   * the same content, environment and requester, within APPROVAL_VALID_HOURS of its use.
   */
  continuesApprovalId?: string;
  now: Date;
}

export type ChangeDecision = "allowed" | "awaiting_approval" | "blocked";

/** Approvals reuse deploy approvals: this pseudo-repository and the first 40 hex of the content hash. */
export function approvalSubject(kind: string, target: string, contentHash: string): { repositoryFullName: string; commitSha: string } {
  const key = createHash("sha256").update(`${kind}\u0000${target}`).digest("hex").slice(0, 16);
  return { repositoryFullName: `change:${kind}:${key}`, commitSha: contentHash.slice(0, 40) };
}

async function blocked(input: { organizationId: string; environmentId: string; changeId: string; target: string; reason: string; detail?: string; requestedBy: string }) {
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "change.blocked", subjectKind: "environment", subjectId: input.environmentId, outcome: "rejected", summary: `Change ${input.changeId} to ${input.target} refused: ${input.reason}${input.detail ? ` (${input.detail})` : ""}`, actorUserId: input.requestedBy, detailJson: { changeId: input.changeId, reason: input.reason } });
  } catch { /* best-effort */ }
  try { await dispatchWebhookEvent({ organizationId: input.organizationId, eventKind: "change.blocked", data: { changeId: input.changeId, environmentId: input.environmentId, target: input.target, reason: input.reason, ...(input.detail ? { detail: input.detail } : {}) }, fireImmediately: true }); } catch { /* best-effort */ }
}

type GateResult = { ok: true; requiredApprovals: number; approvalId: string | null; continued?: boolean } | { ok: false; reason: string; detail?: string; status: 409 | 503; extra?: Record<string, unknown> };

/** The gates every change passes, at submission and again when applied. */
async function runGates(input: { organizationId: string; environment: { id: string; slug: string; tier: string; tags: string[]; changeWindowRuleJson: unknown; changeTicketRule: unknown }; risk: RiskLevel; kind: string; target: string; contentHash: string; changeTicket: string | null; requestedBy: string; emergency: boolean; revert?: boolean; continuesApprovalId?: string; now: Date }): Promise<GateResult> {
  const subject = approvalSubject(input.kind, input.target, input.contentHash);
  if (input.emergency) {
    if (input.environment.tier !== "prod") return { ok: false, reason: "production_bypass_only", status: 409 };
    const agreement = await bypassAgreement({ organizationId: input.organizationId, environmentId: input.environment.id, ...subject, deployerUserId: input.requestedBy, now: input.now }).catch(() => null);
    if (!agreement) return { ok: false, reason: "deploy_approvals_unavailable", status: 503 };
    if (!agreement.ok) return { ok: false, reason: agreement.error, status: 409, extra: { approvalSubject: subject } };
    return { ok: true, requiredApprovals: 0, approvalId: agreement.approvalId };
  }
  // Returning to the content that ran before (turning a bad flag back off, restoring the last good config)
  // lowers risk, so a change window or freeze doesn't stop it; the environment's approval rule still does.
  if (!input.revert) {
    const window = changeWindowGate(input.environment.changeWindowRuleJson, input.now);
    if (!window.ok) return { ok: false, reason: window.error, status: 409, extra: { ...window } };
  }
  const ticket = await changeTicketGate({ organizationId: input.organizationId, changeTicketRule: input.environment.changeTicketRule, environmentSlug: input.environment.slug, ticketKey: input.changeTicket, commitSha: null, now: input.now, actorUserId: input.requestedBy });
  if (!ticket.ok) return { ok: false, reason: ticket.error, status: ticket.error === "change_tickets_unavailable" ? 503 : 409 };
  const envRule = await requiredApprovalsFor(input.organizationId, input.environment.id).catch(() => -1);
  if (envRule < 0) return { ok: false, reason: "deploy_approvals_unavailable", status: 503 };
  const required = Math.min(5, input.revert ? envRule : Math.max(envRule, approvalsForRisk(input.risk)));
  if (required === 0) return { ok: true, requiredApprovals: 0, approvalId: null };
  const usable = await findUsableApproval({ organizationId: input.organizationId, environmentId: input.environment.id, ...subject, now: input.now, deployerUserId: input.requestedBy, requiredApprovals: required }).catch(() => null);
  if (!usable && input.continuesApprovalId && await continuesApprovedPlan({ approvalId: input.continuesApprovalId, organizationId: input.organizationId, environmentId: input.environment.id, ...subject, requestedBy: input.requestedBy, requiredApprovals: required, now: input.now })) {
    return { ok: true, requiredApprovals: required, approvalId: input.continuesApprovalId, continued: true };
  }
  return { ok: true, requiredApprovals: required, approvalId: usable?.id ?? null };
}

/**
 * Whether an approval already claimed by an earlier step of the same plan covers this step: same subject
 * (kind, target and content hash, which includes the whole plan), environment and requester, given by at
 * least as many people as are required now, and claimed within the approval's validity window.
 */
async function continuesApprovedPlan(input: { approvalId: string; organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; requestedBy: string; requiredApprovals: number; now: Date }): Promise<boolean> {
  const a = await prisma.deployApprovalRequest.findFirst({ where: { id: input.approvalId, organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.requestedBy, kind: "deploy", status: "used" }, select: { usedAt: true, approvals: true } }).catch(() => null);
  if (!a?.usedAt) return false;
  if (input.now.getTime() - a.usedAt.getTime() > APPROVAL_VALID_HOURS * 3_600_000) return false;
  return Array.isArray(a.approvals) && a.approvals.length >= input.requiredApprovals;
}

export type SubmitResult =
  | { ok: true; status: 201 | 200; change: { id: string; decision: ChangeDecision; risk: RiskLevel; riskReasons: string[]; requiredApprovals: number; stage: string; reason?: string; detail?: string; approvalRequestId?: string | null; approvalSubject?: { repositoryFullName: string; commitSha: string; environmentId: string } } }
  | { ok: false; status: 404 | 409 | 422 | 503; error: string; detail?: string; extra?: Record<string, unknown> };

type ContractCheck = { ok: true; facts: ContentFacts | null; violations: string[] } | { ok: false; status: 422 | 503; error: string; detail?: string };

/**
 * Check the submitted content against the target's config contract. Content that is sent must hash to
 * contentHash, so the approval and every later stage are bound to the bytes that were checked. An
 * emergency doesn't excuse a broken file.
 */
async function checkContract(s: ChangeSubmission, environmentId: string): Promise<ContractCheck> {
  const contracts = await prisma.configContract.findMany({ where: { organizationId: s.organizationId }, take: 500 }).catch(() => undefined);
  if (contracts === undefined) return { ok: false, status: 503, error: "config_contracts_unavailable" };
  const contract = matchContract(contracts as unknown as ConfigContractRule[], s.target);
  if (s.content === undefined) return contract ? { ok: false, status: 422, error: "contract_content_required", detail: `${contract.target} has a config contract: send the exact content with the change.` } : { ok: true, facts: null, violations: [] };
  if (createHash("sha256").update(s.content, "utf8").digest("hex") !== s.contentHash) return { ok: false, status: 422, error: "content_hash_mismatch", detail: "contentHash must be the sha256 of content." };
  if (!contract) {
    const bytes = Buffer.byteLength(s.content, "utf8");
    return { ok: true, facts: { bytes, entries: s.content.split(/\r?\n/).filter((l) => l.trim() !== "").length }, violations: [] };
  }
  const last = await prisma.governedChange.findFirst({ where: { organizationId: s.organizationId, environmentId, target: s.target, status: "applied", contentBytes: { not: null } }, orderBy: { appliedAt: "desc" }, select: { contentBytes: true, contentEntries: true } }).catch(() => undefined);
  if (last === undefined) return { ok: false, status: 503, error: "changes_unavailable" };
  const previous = last && last.contentBytes !== null && last.contentEntries !== null ? { bytes: last.contentBytes, entries: last.contentEntries } : null;
  const result = evaluateContract(contract as unknown as ConfigContractRule, s.content, previous);
  return { ok: true, facts: result.facts, violations: result.violations };
}

/**
 * Whether this content returns the target to what ran before the change now applied: the most recent
 * applied change to this target has other content, and an earlier applied change had exactly this content.
 * undefined when the records can't be read.
 */
export async function isRevert(organizationId: string, environmentId: string, target: string, contentHash: string): Promise<boolean | undefined> {
  const applied = await prisma.governedChange.findMany({ where: { organizationId, environmentId, target, status: "applied", appliedAt: { not: null } }, orderBy: { appliedAt: "desc" }, take: 50, select: { contentHash: true } }).catch(() => undefined);
  if (applied === undefined) return undefined;
  if (applied.length < 2 || applied[0].contentHash === contentHash) return false;
  return applied.slice(1).some((c) => c.contentHash === contentHash);
}

export async function submitChange(s: ChangeSubmission): Promise<SubmitResult> {
  const environment = await prisma.environment.findFirst({ where: { organizationId: s.organizationId, slug: s.environmentSlug }, select: { id: true, slug: true, tier: true, tags: true, changeWindowRuleJson: true, changeTicketRule: true } }).catch(() => undefined);
  if (environment === undefined) return { ok: false, status: 503, error: "environments_unavailable" };
  if (!environment) return { ok: false, status: 404, error: "environment_not_found" };
  // The key's creator is the accountable requester (a user id, so they can never approve their own change).
  // A person submitting from V19 itself is the requester directly, and must still be a current member.
  let requestedBy: string;
  if (s.actorUserId) {
    const member = await prisma.orgMembership.findFirst({ where: { organizationId: s.organizationId, userId: s.actorUserId, acceptedAt: { not: null } }, select: { userId: true } }).catch(() => undefined);
    if (member === undefined) return { ok: false, status: 503, error: "members_unavailable" };
    if (!member) return { ok: false, status: 409, error: "requester_not_member" };
    requestedBy = s.actorUserId;
  } else {
    const owner = await resolveApiKeyOwner(s.organizationId, s.apiKeyId);
    if (owner === undefined) return { ok: false, status: 503, error: "api_key_owner_unavailable" };
    if (!owner) return { ok: false, status: 409, error: "api_key_owner_not_member", detail: "The key must belong to a current member of this workspace." };
    requestedBy = owner.userId;
  }
  const archived = await archivedTenantOf(s.organizationId, environment.tags).catch(() => undefined);
  if (archived === undefined) return { ok: false, status: 503, error: "tenants_unavailable" };
  if (archived) return { ok: false, status: 409, error: "tenant_archived", extra: { tenant: archived } };

  // Risk: from the facts, never lowered by the submitter.
  const stability = await readStabilityWarning(prisma as unknown as StabilityRepo, s.organizationId, s.now).catch(() => null);
  const openIncident = await prisma.deploymentIncident.count({ where: { organizationId: s.organizationId, status: "open", severity: { in: ["high", "critical"] } } }).then((n) => n > 0).catch(() => true);
  const tz = (environment.changeWindowRuleJson as { timeZone?: string } | null)?.timeZone ?? null;
  const clock = localClock(s.now, tz);
  // The error budget and the content itself count, not only what the submitter declared.
  const budget = await readErrorBudget(s.organizationId, environment, s.now).catch(() => null);
  const errorBudgetBurning = !!budget && (budget.evaluation.verdict === "burning_fast" || budget.evaluation.verdict === "exhausted");
  const destructive = s.destructive || looksDestructive(s.content);
  const risk = scoreChangeRisk({ kind: s.kind, tier: environment.tier, blastRadiusPercent: s.blastRadiusPercent, destructive, errorBudgetBurning, hasRollbackPlan: !!s.rollbackPlan, agentInitiated: !!s.agentId, stabilityElevated: stability?.level === "elevated", openIncident, localHour: clock.hour, localWeekday: clock.weekday, ...(s.declaredRisk ? { declaredRisk: s.declaredRisk } : {}) });

  // Staged blast radius: an emergency is the only way past it, and needs a second person.
  const priorStages = await prisma.governedChange.findMany({ where: { organizationId: s.organizationId, environmentId: environment.id, target: s.target, contentHash: s.contentHash }, orderBy: { createdAt: "desc" }, take: 50, select: { blastRadiusPercent: true, status: true, appliedAt: true, outcomeAt: true } }).catch(() => undefined);
  if (priorStages === undefined) return { ok: false, status: 503, error: "changes_unavailable" };
  const revert = s.emergency ? false : await isRevert(s.organizationId, environment.id, s.target, s.contentHash);
  if (revert === undefined) return { ok: false, status: 503, error: "changes_unavailable" };
  // A revert goes back to content that already ran everywhere it was staged to, so it isn't staged again.
  const stage = s.emergency ? { ok: true as const, stage: "emergency", previousPercent: null } : revert ? { ok: true as const, stage: "revert", previousPercent: null } : decideStage({ policy: stagePolicyFor(environment.tier, environment.tags), blastRadiusPercent: s.blastRadiusPercent, priorStages, now: s.now });

  const contract = await checkContract(s, environment.id);
  if (!contract.ok) return { ok: false, status: contract.status, error: contract.error, ...(contract.detail ? { detail: contract.detail } : {}) };

  const gates = await runGates({ organizationId: s.organizationId, environment, risk: risk.level, kind: s.kind, target: s.target, contentHash: s.contentHash, changeTicket: s.changeTicket, requestedBy, emergency: s.emergency, revert, ...(s.continuesApprovalId ? { continuesApprovalId: s.continuesApprovalId } : {}), now: s.now });
  if (!gates.ok && gates.status === 503) return { ok: false, status: 503, error: gates.reason };

  let decision: ChangeDecision; let reason: string | undefined; let detail: string | undefined;
  if (contract.violations.length) { decision = "blocked"; reason = "contract_violation"; detail = contract.violations.join("; "); }
  else if (!stage.ok) { decision = "blocked"; reason = stage.reason; detail = stage.detail; }
  else if (!gates.ok) { decision = "blocked"; reason = gates.reason; detail = gates.detail; }
  else if (gates.requiredApprovals > 0 && !gates.approvalId) { decision = "awaiting_approval"; }
  else decision = "allowed";

  const created = await prisma.governedChange.create({ data: {
    organizationId: s.organizationId, environmentId: environment.id, kind: s.kind, target: s.target, summary: s.summary, contentHash: s.contentHash,
    blastRadiusPercent: s.blastRadiusPercent, risk: risk.level, riskReasons: risk.reasons, destructive, rollbackPlan: s.rollbackPlan,
    executorIdentity: s.executorIdentity, changeTicket: s.changeTicket, submittedByApiKeyId: s.apiKeyId, requestedBy, agentId: s.agentId, emergency: s.emergency,
    status: decision, blockedReason: reason ?? null, approvalRequestId: gates.ok ? gates.approvalId : null,
    contentBytes: contract.facts?.bytes ?? null, contentEntries: contract.facts?.entries ?? null,
  } }).catch(() => null);
  if (!created) return { ok: false, status: 503, error: "changes_unavailable" };

  let approvalRequestId: string | null = gates.ok ? gates.approvalId : null;
  if (decision === "awaiting_approval" && gates.ok) {
    // Ask the environment's approvers, as a deploy approval would. The requester is the key's owner.
    const subject = approvalSubject(s.kind, s.target, s.contentHash);
    const approverGroupId = await approverGroupFor(s.organizationId, environment.id).catch(() => null);
    const request = await prisma.deployApprovalRequest.create({ data: { organizationId: s.organizationId, environmentId: environment.id, ...subject, reason: `${s.kind.replace("_", " ")} change to ${s.target} (${risk.level} risk, ${s.blastRadiusPercent}% of the fleet): ${s.summary}`.slice(0, 2000), requestedBy, requiredApprovals: gates.requiredApprovals, approverGroupId, expiresAt: new Date(s.now.getTime() + APPROVAL_VALID_HOURS * 3_600_000) } }).catch(() => null);
    approvalRequestId = request?.id ?? null;
    // The approvers hear about it the way they hear about a deploy approval (if they subscribed), worded as a change.
    if (request) await emailApprovalRequest({ id: request.id, organizationId: s.organizationId, environmentId: environment.id, ...subject, reason: request.reason, requestedBy, approverGroupId: approverGroupId ?? null }).catch(() => undefined);
    if (request) await prisma.governedChange.update({ where: { id: created.id }, data: { approvalRequestId: request.id } }).catch(() => undefined);
  }
  if (decision === "blocked") await blocked({ organizationId: s.organizationId, environmentId: environment.id, changeId: created.id, target: s.target, reason: reason!, ...(detail ? { detail } : {}), requestedBy });
  else {
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: s.organizationId, kind: "change.submitted", subjectKind: "environment", subjectId: environment.id, outcome: "ok", summary: `${s.kind.replace("_", " ")} change to ${s.target} submitted (${risk.level} risk, ${s.blastRadiusPercent}%${revert ? ", returns to the previous content" : ""}): ${decision.replace("_", " ")}${s.emergency ? `. Emergency: ${s.emergencyReason ?? ""}` : ""}`, actorUserId: requestedBy, detailJson: { changeId: created.id, risk: risk.level, reasons: risk.reasons, stage: stage.ok ? stage.stage : null } }); } catch { /* best-effort */ }
  }
  // An emergency waiting for a second person says what to ask them to agree to (the bypass subject).
  const bypassSubject = s.emergency && reason === "bypass_second_person_required" ? approvalSubject(s.kind, s.target, s.contentHash) : null;
  return { ok: true, status: 201, change: { id: created.id, decision, risk: risk.level, riskReasons: risk.reasons, requiredApprovals: gates.ok ? gates.requiredApprovals : 0, stage: stage.ok ? stage.stage : "refused", ...(reason ? { reason } : {}), ...(detail ? { detail } : {}), approvalRequestId, ...(bypassSubject ? { approvalSubject: { ...bypassSubject, environmentId: environment.id } } : {}) } };
}

export const OUTCOMES = ["applied", "failed", "rolled_back"] as const;
export type ChangeOutcome = (typeof OUTCOMES)[number];

export type OutcomeResult =
  | { ok: true; change: { id: string; status: string; verification?: { verdict: string; reasons: string[] }; /** The approval an applied change claimed (or continued). */ approvalId?: string | null; /** This outcome was already recorded; nothing changed. */ repeated?: true } }
  | { ok: false; status: 404 | 409 | 503; error: string; extra?: Record<string, unknown> };

/** The answer to a report of an outcome already recorded on this change, or null when it is new. */
function repeatedOutcome(change: { id: string; status: string; verification?: unknown }, outcome: ChangeOutcome): Extract<OutcomeResult, { ok: true }>["change"] | null {
  // An applied change that health signals halted was applied too; reporting "applied" again is the same report.
  const same = change.status === outcome || (outcome === "applied" && change.status === "halted");
  if (!same) return null;
  const v = change.verification as { verdict?: unknown; reasons?: unknown } | null | undefined;
  const verification = v && typeof v.verdict === "string" && Array.isArray(v.reasons) ? { verdict: v.verdict, reasons: v.reasons.filter((r): r is string => typeof r === "string") } : undefined;
  return { id: change.id, status: change.status, ...(verification ? { verification } : {}), repeated: true };
}

/**
 * Record what happened. "applied" re-checks every gate first (a freeze that started after approval wins)
 * and claims the approval. Health signals reported with it are judged at once: a regression halts the
 * change, blocks every later stage and tells subscribed endpoints to roll back.
 *
 * Reporting an outcome that is already recorded answers it again and changes nothing (`repeated`), so a
 * CI step whose response was lost, or a tick that stopped after recording, can report again. An approval
 * claimed for a write that did not land is given back.
 */
export async function recordOutcome(input: { organizationId: string; changeId: string; outcome: ChangeOutcome; signals?: RollbackSignals; now: Date; apiKeyId?: string; /** See ChangeSubmission.continuesApprovalId. */ continuesApprovalId?: string }): Promise<OutcomeResult> {
  const change = await prisma.governedChange.findFirst({ where: { id: input.changeId, organizationId: input.organizationId } }).catch(() => undefined);
  if (change === undefined) return { ok: false, status: 503, error: "changes_unavailable" };
  if (!change) return { ok: false, status: 404, error: "change_not_found" };
  // Only the key that submitted a change reports what happened to it; another agent can't mark it rolled back or applied.
  if (input.apiKeyId && change.submittedByApiKeyId !== input.apiKeyId) return { ok: false, status: 404, error: "change_not_found" };
  const repeat = repeatedOutcome(change, input.outcome);
  if (repeat) return { ok: true, change: repeat };
  let claimedApprovalId: string | null = null;
  let claimedNow = false;
  if (input.outcome === "applied") {
    if (change.status !== "allowed" && change.status !== "awaiting_approval") return { ok: false, status: 409, error: "change_not_allowed", extra: { status: change.status } };
    const environment = await prisma.environment.findFirst({ where: { id: change.environmentId, organizationId: input.organizationId }, select: { id: true, slug: true, tier: true, tags: true, changeWindowRuleJson: true, changeTicketRule: true } }).catch(() => null);
    if (!environment) return { ok: false, status: 503, error: "environments_unavailable" };
    const revert = change.emergency ? false : await isRevert(input.organizationId, change.environmentId, change.target, change.contentHash);
    if (revert === undefined) return { ok: false, status: 503, error: "changes_unavailable" };
    const gates = await runGates({ organizationId: input.organizationId, environment, risk: change.risk as RiskLevel, kind: change.kind, target: change.target, contentHash: change.contentHash, changeTicket: change.changeTicket, requestedBy: change.requestedBy, emergency: change.emergency, revert, ...(input.continuesApprovalId ? { continuesApprovalId: input.continuesApprovalId } : {}), now: input.now });
    if (!gates.ok) {
      if (gates.status === 409) await blocked({ organizationId: input.organizationId, environmentId: change.environmentId, changeId: change.id, target: change.target, reason: gates.reason, requestedBy: change.requestedBy });
      return { ok: false, status: gates.status, error: gates.reason, ...(gates.extra ? { extra: gates.extra } : {}) };
    }
    if (gates.requiredApprovals > 0) {
      if (!gates.approvalId) return { ok: false, status: 409, error: "deploy_approval_required", extra: { requiredApprovals: gates.requiredApprovals, approvalRequestId: change.approvalRequestId } };
      // A later step of an approved plan reuses the approval its first step already claimed.
      if (!gates.continued) {
        if (!(await markApprovalUsed(gates.approvalId, null).catch(() => false))) {
          // A second report of the same outcome racing the first: answer it as the repeat it is.
          const fresh = await prisma.governedChange.findFirst({ where: { id: change.id, organizationId: input.organizationId } }).catch(() => null);
          const raced = fresh ? repeatedOutcome(fresh, input.outcome) : null;
          if (raced) return { ok: true, change: raced };
          return { ok: false, status: 409, error: "approval_already_used" };
        }
        claimedNow = true;
      }
      claimedApprovalId = gates.approvalId;
    }
  } else if (input.outcome === "rolled_back" ? change.status !== "applied" : change.status !== "applied" && change.status !== "allowed") {
    // Only an applied change can be rolled back; marking an unapplied one rolled back would block its later stages.
    return { ok: false, status: 409, error: "change_not_applied", extra: { status: change.status } };
  }

  let status: string = input.outcome;
  let verification: { verdict: string; reasons: string[] } | undefined;
  if (input.signals && input.outcome === "applied") {
    const rec = decideAutoRollback(input.signals);
    verification = { verdict: rec.verdict, reasons: rec.reasons };
    if (rec.verdict === "recommend_rollback") status = "halted";
  }
  const updated = await prisma.governedChange.updateMany({ where: { id: change.id, organizationId: input.organizationId, status: change.status }, data: { status, ...(input.outcome === "applied" ? { appliedAt: input.now } : {}), outcomeAt: input.now, ...(verification ? { verification } : {}) } }).catch(() => null);
  if (!updated || updated.count !== 1) {
    // The change was not written, so the approval it just claimed was not used: give it back. When the
    // write failed outright, give it back only once a fresh read shows the change unchanged.
    if (claimedNow && claimedApprovalId) {
      const unchanged = updated ? true : await prisma.governedChange.findFirst({ where: { id: change.id, organizationId: input.organizationId }, select: { status: true } }).then((r) => r?.status === change.status, () => false);
      if (unchanged) await releaseUnboundApprovalClaim(claimedApprovalId).catch(() => undefined);
    }
    if (!updated) return { ok: false, status: 503, error: "changes_unavailable" };
    const after = await prisma.governedChange.findFirst({ where: { id: change.id, organizationId: input.organizationId } }).catch(() => null);
    const raced = after ? repeatedOutcome(after, input.outcome) : null;
    if (raced) return { ok: true, change: raced };
    return { ok: false, status: 409, error: "change_changed_concurrently" };
  }
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: status === "halted" ? "change.halted" : "change.outcome_recorded", subjectKind: "environment", subjectId: change.environmentId, outcome: status === "applied" || status === "rolled_back" ? "ok" : "error", summary: `Change ${change.id} to ${change.target}: ${status.replace("_", " ")}${verification ? ` (${verification.reasons.join("; ") || verification.verdict})` : ""}`, actorUserId: change.requestedBy, detailJson: { changeId: change.id, status, verification: verification ?? null, reportedByApiKeyId: input.apiKeyId ?? null } }); } catch { /* best-effort */ }
  if (status === "halted") {
    try { await dispatchWebhookEvent({ organizationId: input.organizationId, eventKind: "change.halted", data: { changeId: change.id, environmentId: change.environmentId, target: change.target, reasons: verification?.reasons ?? [], rollbackPlan: change.rollbackPlan }, fireImmediately: true }); } catch { /* best-effort */ }
  }
  return { ok: true, change: { id: change.id, status, ...(verification ? { verification } : {}), ...(input.outcome === "applied" ? { approvalId: claimedApprovalId } : {}) } };
}
