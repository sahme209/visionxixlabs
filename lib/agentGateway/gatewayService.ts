import "server-only";
import { requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";

import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/prismaClient";
import { buildChangePassport, readChangePassport } from "./changePassport";
import { triageRequest, type Triage } from "./reviewTriage";
import { applyReleaseAutopilot } from "./releaseAutopilot";
import { readStoredAutopilot, type StoredAutopilot } from "@/lib/releaseops/policyAsCode";
import { evaluateChangeWindow, parseChangeWindowRule } from "@/lib/releaseops/environmentChangeWindow";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { gatewayGuardStep, guardPolicyFor } from "@/lib/guard/guardKernel";
import { gatewayTargetRepository, runSlotGate } from "@/lib/deployCalendar/calendarStore";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { guardReport } from "@/lib/guard/guardServer";
import {
  APPROVAL_TTL_MS, FREEZE_BLOCKED, approverSteering, applyEnvironmentFreeze, applyProductionFreeze, isEnvironment, evaluateGatewayPolicyWithImpact, gatewayActionDigest, isOutcome, mayProceed, parseGatewayAction,
  type GatewayOutcome, type PolicyResult,
} from "./policyKernel";

/**
 * IO boundary for the agent governance gateway (A10). Composes the pure
 * policy kernel with Prisma. Every lookup is scoped to the caller's
 * organization (and, for agent calls, to the calling API key), so one
 * workspace or key can never read or settle another's request.
 */
export interface GatewayCaller { organizationId: string; apiKeyId: string }

type Row = Awaited<ReturnType<typeof prisma.agentGatewayRequest.findFirst>>;
function readTriage(v: unknown): Triage | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const t = v as Record<string, unknown>;
  return ["auto", "quick", "careful", "two_person", "refused"].includes(t.lane as string) && (t.approvalsRequired === 0 || t.approvalsRequired === 1 || t.approvalsRequired === 2) && typeof t.reason === "string" ? (t as unknown as Triage) : null;
}
export function publicRequest(row: NonNullable<Row>, now = new Date()) {
  const gate = mayProceed(row, now);
  return {
    id: row.id, agentName: row.agentName, actionKind: row.actionKind, environment: row.environment, target: row.target, summary: row.summary,
    riskLevel: row.riskLevel, policyDecision: row.policyDecision, policyReasons: row.policyReasons, actionDigest: row.actionDigest,
    status: gate.reason === "expired" ? "expired" : row.status, mayProceed: gate.proceed, reason: gate.reason,
    decidedAt: row.decidedAt, decisionNote: row.decisionNote, outcome: row.outcome, expiresAt: row.expiresAt, createdAt: row.createdAt,
    passport: readChangePassport(row.passport),
    triage: readTriage(row.reviewTriage),
    awaitingSecondApprover: Boolean(row.firstApproverUserId) && row.status === "pending",
  };
}

/** Best-effort webhook so approvers hear about agent requests (Slack, PagerDuty, email bridges). */
async function notify(organizationId: string, eventKind: "agent_gateway.request_pending" | "agent_gateway.request_decided" | "agent_gateway.outcome_recorded", data: Record<string, unknown>) {
  try { await dispatchWebhookEvent({ organizationId, eventKind, data, fireImmediately: true }); } catch { /* best-effort */ }
}

async function audit(organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "agent_gateway_request", subjectId, summary, actorUserId }); } catch { /* best-effort */ }
}

/** Policy check only: nothing is stored. */
/** Production environments frozen right now, for the freeze rule. Fails open to an empty list on read errors. */
async function productionFreezes(organizationId: string, now: Date) {
  try {
    const envs = await prisma.environment.findMany({ where: { organizationId, tier: "prod" }, take: 100, select: { name: true, changeWindowRuleJson: true } });
    return envs.flatMap((e) => { const d = evaluateChangeWindow(parseChangeWindowRule(e.changeWindowRuleJson), now); return !d.open && d.reason === "freeze" ? [{ environment: e.name, reason: d.freezeReason, until: d.freezeEndsAt }] : []; });
  } catch { return []; }
}

const TIER_CLASS: Record<string, "production" | "staging" | "development"> = { prod: "production", preprod: "staging", stage: "staging", uat: "staging", qa: "development", test: "development", dev: "development" };
const CLASS_TIERS: Record<string, Array<"dev" | "test" | "qa" | "uat" | "stage" | "preprod" | "prod">> = { staging: ["stage", "preprod", "uat"], development: ["dev", "test", "qa"] };

/**
 * Agents may name one of the workspace's own environments (for example "prod-eu") instead of a
 * generic class. Resolve it to its class for policy and remember which environment it was, so a
 * freeze on that environment applies. Unknown names stay "unknown" (treated cautiously).
 */
async function resolveAgentEnvironment(organizationId: string, raw: unknown): Promise<{ raw: unknown; named: { id: string; name: string; changeWindowRuleJson: unknown } | null; tier: string | null }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { raw, named: null, tier: null };
  const env = (raw as { environment?: unknown }).environment;
  if (typeof env !== "string" || isEnvironment(env) || !/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(env)) {
    const cls = typeof env === "string" && isEnvironment(env) ? env : null;
    return { raw, named: null, tier: cls };
  }
  const row = await prisma.environment.findFirst({ where: { organizationId, OR: [{ slug: env.toLowerCase() }, { name: env }] }, select: { id: true, name: true, tier: true, changeWindowRuleJson: true } }).catch(() => null);
  if (!row) return { raw: { ...(raw as object), environment: "unknown" }, named: null, tier: null };
  const cls = TIER_CLASS[row.tier] ?? "unknown";
  return { raw: { ...(raw as object), environment: cls }, named: { id: row.id, name: row.name, changeWindowRuleJson: row.changeWindowRuleJson }, tier: cls };
}

/** Freezes that apply to the agent's environment: the named one, or every environment of its class (production is checked separately). */
async function environmentFreezes(organizationId: string, resolved: { named: { id?: string; name: string; changeWindowRuleJson: unknown } | null; tier: string | null }, now: Date) {
  const frozen = (e: { name: string; changeWindowRuleJson: unknown }) => { const d = evaluateChangeWindow(parseChangeWindowRule(e.changeWindowRuleJson), now); return !d.open && d.reason === "freeze" ? [{ environment: e.name, reason: d.freezeReason, until: d.freezeEndsAt }] : []; };
  try {
    if (resolved.named) return frozen(resolved.named);
    const tiers = resolved.tier ? CLASS_TIERS[resolved.tier] : undefined;
    if (tiers) {
      const envs = await prisma.environment.findMany({ where: { organizationId, tier: { in: tiers } }, take: 100, select: { name: true, changeWindowRuleJson: true } });
      return envs.flatMap(frozen);
    }
  } catch { /* fail open: production freezes are checked separately */ }
  return [];
}

/** The workspace's release autopilot rule. Fails closed to off on read errors, so a request waits for review. */
async function releaseAutopilot(organizationId: string): Promise<StoredAutopilot | null> {
  try { return readStoredAutopilot(await prisma.workspaceReleaseAutopilot.findUnique({ where: { organizationId }, select: { deployEnvironments: true, maxFiles: true } })); } catch { return null; }
}

export function checkPolicy(raw: unknown): { ok: true; policy: PolicyResult; impact: unknown } | { ok: false; error: string } {
  const parsed = parseGatewayAction(raw);
  if (!parsed.ok) return parsed;
  const { impact, ...policy } = evaluateGatewayPolicyWithImpact(parsed.value);
  return { ok: true, policy, impact };
}

/** Like checkPolicy, plus the workspace's production freeze, so "may I?" and the real request agree. */
export async function checkPolicyForCaller(caller: GatewayCaller, raw: unknown, now = new Date()) {
  const resolved = await resolveAgentEnvironment(caller.organizationId, raw);
  const parsed = parseGatewayAction(resolved.raw);
  if (!parsed.ok) return parsed;
  const { impact, ...basePolicy } = evaluateGatewayPolicyWithImpact(parsed.value);
  const withAutopilot = applyReleaseAutopilot(basePolicy, parsed.value, impact, await releaseAutopilot(caller.organizationId));
  const withProd = applyProductionFreeze(withAutopilot, parsed.value, await productionFreezes(caller.organizationId, now));
  return { ok: true as const, policy: applyEnvironmentFreeze(withProd, parsed.value, await environmentFreezes(caller.organizationId, resolved, now)), impact };
}

/** Requests one agent key may have waiting for a person at once. */
export const MAX_PENDING_PER_KEY = 20;

export async function createGatewayRequest(caller: GatewayCaller, raw: unknown, now = new Date()) {
  const resolved = await resolveAgentEnvironment(caller.organizationId, raw);
  const parsed = parseGatewayAction(resolved.raw);
  if (!parsed.ok) return parsed;
  const { agentName, changedFiles, agentModel, agentTools, ...action } = parsed.value;
  // Keep the workspace environment the agent named in the stored target for reviewers.
  if (resolved.named && !action.target.includes(resolved.named.name)) action.target = `${action.target} (${resolved.named.name})`.slice(0, 300);
  const { impact, ...basePolicy } = evaluateGatewayPolicyWithImpact({ ...action, changedFiles });
  const withAutopilot = applyReleaseAutopilot(basePolicy, action, impact, await releaseAutopilot(caller.organizationId));
  const withProd = applyProductionFreeze(withAutopilot, action, await productionFreezes(caller.organizationId, now));
  const frozenPolicy = applyEnvironmentFreeze(withProd, action, await environmentFreezes(caller.organizationId, resolved, now));
  // A summary that tells the approver what to do is flagged to them, and never allowed through without a person.
  const policy = approverSteering(action.summary)
    ? { ...frozenPolicy, decision: frozenPolicy.decision === "allow" ? ("require_approval" as const) : frozenPolicy.decision, reasons: [...frozenPolicy.reasons, "The summary contains instructions aimed at the approver. Review the change itself, not what the agent says about it."] }
    : frozenPolicy;
  // The key's creator is the accountable owner of what its agent asks for. Best-effort: unknown stays null.
  const ownerUserId = await (async () => (await prisma.apiKey.findFirst({ where: { id: caller.apiKeyId, organizationId: caller.organizationId }, select: { createdBy: true } }))?.createdBy ?? null)().catch(() => null);
  const triage = triageRequest({ actionKind: action.actionKind, environment: action.environment, policy, impact });
  const passport = buildChangePassport({ origin: "external_agent", agent: agentName, model: agentModel, tools: agentTools, ownerUserId, createdAt: now });
  const status = policy.decision === "deny" ? "rejected" : policy.decision === "allow" ? "approved" : "pending";
  const actionDigest = gatewayActionDigest(caller.organizationId, caller.apiKeyId, { ...action, changedFiles });
  if (status === "pending") {
    // Asking again for the same action returns the request already waiting, instead of paging approvers twice.
    const same = await Promise.resolve().then(() => prisma.agentGatewayRequest.findFirst({ where: { organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, actionDigest, status: "pending", expiresAt: { gt: now } }, orderBy: { createdAt: "desc" } })).catch(() => null);
    if (same) return { ok: true as const, request: publicRequest(same, now), impact };
    // An agent can't flood approvers into rubber-stamping: a key has at most MAX_PENDING_PER_KEY requests waiting.
    const waiting = await Promise.resolve().then(() => prisma.agentGatewayRequest.count({ where: { organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, status: "pending", expiresAt: { gt: now } } })).catch(() => MAX_PENDING_PER_KEY);
    if (waiting >= MAX_PENDING_PER_KEY) return { ok: false as const, error: "too_many_pending_requests" };
  }
  const row = await prisma.agentGatewayRequest.create({ data: {
    organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, agentName, ...action, environmentId: resolved.named?.id ?? null,
    riskLevel: policy.riskLevel, policyDecision: policy.decision, policyReasons: policy.reasons,
    actionDigest,
    status, expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS), passport: passport as unknown as Prisma.InputJsonValue,
    reviewTriage: triage as unknown as Prisma.InputJsonValue,
  } });
  await audit(caller.organizationId, "agent_gateway.request", row.id, `${agentName} requested ${action.actionKind} on ${action.target.slice(0, 80)} (${policy.decision})`, null);
  // A request asked again (e.g. a release run started again after a timeout) replaces the older pending one.
  if (row.status === "pending") await closeSupersededGatewayRequests(caller.organizationId);
  if (row.status === "pending") await notify(caller.organizationId, "agent_gateway.request_pending", { requestId: row.id, agentName, actionKind: action.actionKind, environment: action.environment, target: action.target.slice(0, 200), riskLevel: policy.riskLevel, expiresAt: row.expiresAt.toISOString(), reviewUrl: "/control/agent-gateway" });
  return { ok: true as const, request: publicRequest(row, now), impact };
}

export async function getGatewayRequest(caller: GatewayCaller, id: string) {
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
  const row = await prisma.agentGatewayRequest.findFirst({ where: { id, organizationId: caller.organizationId, apiKeyId: caller.apiKeyId } });
  if (!row) return null;
  const view = publicRequest(row);
  // An approval doesn't outlast a freeze that starts after it: the agent must wait until the freeze ends.
  if (view.mayProceed) {
    const now = new Date();
    const frozen = row.environmentId
      ? await prisma.environment.findFirst({ where: { id: row.environmentId, organizationId: caller.organizationId }, select: { name: true, changeWindowRuleJson: true } }).then((e) => (e ? environmentFreezes(caller.organizationId, { named: { id: row.environmentId!, ...e }, tier: null }, now) : [])).catch(() => [])
      : row.environment === "production" ? await productionFreezes(caller.organizationId, now) : [];
    if (frozen.length && FREEZE_BLOCKED.has(row.actionKind as never)) return { ...view, mayProceed: false, reason: "deployment_freeze_active", freezes: frozen };
    // Production guard: a deploy into a guarded production environment also needs that environment healthy, watched
    // and staffed, checked each time the agent (or the waiting tool) asks. Unknown holds; see gatewayGuardStep.
    if (row.environmentId && FREEZE_BLOCKED.has(row.actionKind as never)) {
      const env = await prisma.environment.findFirst({ where: { id: row.environmentId, organizationId: caller.organizationId }, select: { id: true, organizationId: true, slug: true, name: true, tier: true, tags: true } }).catch(() => undefined);
      if (env === undefined) return { ...view, mayProceed: false, reason: "production_guard_holds" as const, guard: { message: "V19 couldn't read the environment to check the production guard. The deploy waits until it can.", rules: [] } };
      if (env && guardPolicyFor(env.tags, env.tier)) {
        const step = gatewayGuardStep(await guardReport(env, null, now).catch(() => null), row.decisionNote);
        if (!step.proceed) return { ...view, mayProceed: false, reason: step.reason, guard: { message: step.message, rules: step.rules } };
        if (step.fixForward) return { ...view, guardFixForward: true };
      }
    }
    // Deploy calendar: an environment that takes deploys only in a booked slot holds this deploy too, until a
    // slot that covers it is open (one naming its repository, or the open slot of the person who approved it or
    // owns the key). Checked each time the agent or the waiting tool asks; unreadable holds. It waits, never fails.
    if (row.environmentId && row.actionKind === "deploy") {
      const run = { organizationId: caller.organizationId, environmentId: row.environmentId, repositoryFullName: gatewayTargetRepository(row.target) ?? null, what: "This deploy", now };
      let slot = await runSlotGate({ ...run, personIds: [row.decidedByUserId, row.firstApproverUserId] });
      // Only when that didn't cover it: the key's owner may hold the slot (the person a pipeline books as).
      if (!slot.ok && slot.error === "deploy_slot_required") {
        const owner = await resolveApiKeyOwner(caller.organizationId, row.apiKeyId).catch(() => undefined);
        if (owner?.userId) slot = await runSlotGate({ ...run, personIds: [owner.userId] });
      }
      if (!slot.ok) return { ...view, mayProceed: false, reason: "deploy_slot_holds" as const, slot: { message: slot.message } };
    }
  }
  return view;
}

export async function recordGatewayOutcome(caller: GatewayCaller, id: string, raw: unknown) {
  const body = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (!isOutcome(body.outcome)) return { ok: false as const, error: "invalid_outcome", status: 400 };
  const detail = typeof body.detail === "string" ? body.detail.slice(0, 2000) : null;
  const row = await prisma.agentGatewayRequest.findFirst({ where: { id, organizationId: caller.organizationId, apiKeyId: caller.apiKeyId } });
  if (!row) return { ok: false as const, error: "not_found", status: 404 };
  // Only an action that was allowed or approved (and not already settled) can report an outcome.
  if (!(row.status === "approved" && row.outcome === null)) return { ok: false as const, error: "not_reportable", status: 409 };
  const outcome = body.outcome as GatewayOutcome;
  const saved = await prisma.agentGatewayRequest.updateMany({ where: { id: row.id, status: "approved", outcome: null }, data: { outcome, outcomeDetail: detail, outcomeAt: new Date(), status: outcome === "succeeded" ? "completed" : "failed" } });
  if (saved.count !== 1) return { ok: false as const, error: "not_reportable", status: 409 };
  await audit(caller.organizationId, "agent_gateway.outcome", row.id, `${row.agentName} reported ${outcome} for ${row.actionKind}`, null);
  await notify(caller.organizationId, "agent_gateway.outcome_recorded", { requestId: row.id, agentName: row.agentName, actionKind: row.actionKind, outcome });
  const fresh = await prisma.agentGatewayRequest.findFirst({ where: { id: row.id, organizationId: caller.organizationId } });
  return { ok: true as const, request: publicRequest(fresh!) };
}

/** How long a workspace must have had no membership changes before its only admin may decide their own key's requests. */
const SOLE_ADMIN_QUIET_MS = 24 * 60 * 60 * 1000;

/** Human decision by a workspace admin. Separation of duties: the person who minted the agent's key cannot approve its requests. */
export async function decideGatewayRequest(input: { organizationId: string; userId: string; userEmail: string | null; id: string; decision: unknown; note?: unknown }, now = new Date()) {
  if (input.decision !== "approve" && input.decision !== "reject") return { ok: false as const, error: "invalid_decision", status: 400 };
  const row = await prisma.agentGatewayRequest.findFirst({ where: { id: input.id, organizationId: input.organizationId } });
  if (!row) return { ok: false as const, error: "not_found", status: 404 };
  if (row.status !== "pending" || row.policyDecision !== "require_approval") return { ok: false as const, error: "not_pending", status: 409 };
  if (row.expiresAt.getTime() <= now.getTime()) return { ok: false as const, error: "expired", status: 409 };
  const key = await prisma.apiKey.findFirst({ where: { id: row.apiKeyId, organizationId: input.organizationId }, select: { createdBy: true, revokedAt: true } });
  // Fail closed: without a verified email we cannot prove the approver did not mint the key.
  if (!input.userEmail) return { ok: false as const, error: "approver_identity_unverified", status: 403 };
  // A revoked agent key's requests can't be approved: revoking an agent stops what it already asked for.
  if (input.decision === "approve" && (!key || key.revokedAt)) return { ok: false as const, error: "agent_key_revoked", status: 409 };
  // The environment's own rules apply to agents as to people: its approver group decides, and its
  // approval level sets how many approvals are needed (the agent lane supports up to two).
  let required = readTriage(row.reviewTriage)?.approvalsRequired ?? 1;
  if (row.environmentId) {
    const env = await prisma.environment.findFirst({ where: { id: row.environmentId, organizationId: input.organizationId }, select: { approverGroupId: true } });
    if (env?.approverGroupId) {
      const group = await prisma.approverGroup.findFirst({ where: { id: env.approverGroupId, organizationId: input.organizationId }, select: { memberUserIds: true } });
      if (!group?.memberUserIds.includes(input.userId)) return { ok: false as const, error: "not_in_approver_group", status: 403 };
    }
    const level = await requiredApprovalsFor(input.organizationId, row.environmentId).catch(() => 2);
    if (level > 2 && input.decision === "approve") return { ok: false as const, error: "approval_level_needs_governed_change", status: 409 };
    required = Math.max(required, level) as 0 | 1 | 2;
  }
  // Separation of duties: when another owner or admin exists, they must decide requests made with your key.
  // A workspace with a single owner/admin has no one else, so the sole admin may decide; that is recorded.
  let soleAdminSelfDecision = false;
  if (key && key.createdBy.trim().toLowerCase() === input.userEmail.trim().toLowerCase()) {
    // The sole-admin exception can't be manufactured: no membership may have changed (role change,
    // join, removal) in the 24 hours before the decision or since the request was made.
    const since = new Date(Math.min(now.getTime() - SOLE_ADMIN_QUIET_MS, row.createdAt.getTime()));
    const [admins, changed, removed] = await Promise.all([
      prisma.orgMembership.count({ where: { organizationId: input.organizationId, role: { in: ["owner", "admin"] }, acceptedAt: { not: null } } }),
      prisma.orgMembership.count({ where: { organizationId: input.organizationId, updatedAt: { gte: since } } }),
      prisma.secureAuditRecord.count({ where: { organizationId: input.organizationId, action: "members.remove", occurredAt: { gte: since } } }),
    ]).catch(() => [-1, -1, -1]);
    if (admins !== 1 || changed !== 0 || removed !== 0) {
      await audit(input.organizationId, "agent_gateway.self_approval_refused", row.id, `refused a decision by the creator of the agent's key on ${row.agentName} ${row.actionKind}${admins === 1 ? " because the team changed in the last 24 hours" : ""}`, input.userId);
      return { ok: false as const, error: admins === 1 ? "self_approval_team_recently_changed" : "self_approval_forbidden", status: 403 };
    }
    soleAdminSelfDecision = true;
  }
  // Like any approval, a reason is recorded with who approved.
  if (input.decision === "approve" && (typeof input.note !== "string" || input.note.trim().length < 3)) return { ok: false as const, error: "approval_reason_required", status: 400 };
  const status = input.decision === "approve" ? "approved" : "rejected";
  const rawNote = typeof input.note === "string" ? input.note.slice(0, 900) : null;
  const note = soleAdminSelfDecision ? `[Decided by the key's creator, the workspace's only owner or admin] ${rawNote ?? ""}`.trim() : rawNote;
  // Two-approver lane: the first approval is recorded and the request stays pending for a different admin.
  if (status === "approved" && required === 2) {
    if (!row.firstApproverUserId) {
      const first = await prisma.agentGatewayRequest.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: "pending", actionDigest: row.actionDigest, expiresAt: { gt: now }, firstApproverUserId: null }, data: { firstApproverUserId: input.userId, firstApprovedAt: now } });
      if (first.count !== 1) return { ok: false as const, error: "not_pending", status: 409 };
      await audit(input.organizationId, "agent_gateway.first_approval", row.id, `first approval of ${row.agentName} ${row.actionKind} on ${row.target.slice(0, 80)}; a second admin must approve`, input.userId);
      const fresh = await prisma.agentGatewayRequest.findFirst({ where: { id: row.id, organizationId: input.organizationId } });
      return { ok: true as const, request: publicRequest(fresh!, now) };
    }
    if (row.firstApproverUserId === input.userId) return { ok: false as const, error: "second_approver_must_differ", status: 409 };
  }
  // Expiry and workspace are re-checked in the write itself, so a decision cannot land after the request expires.
  const saved = await prisma.agentGatewayRequest.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: "pending", actionDigest: row.actionDigest, expiresAt: { gt: now }, firstApproverUserId: row.firstApproverUserId }, data: { status, decidedByUserId: input.userId, decidedAt: now, decisionNote: note } });
  if (saved.count !== 1) return { ok: false as const, error: "not_pending", status: 409 };
  await audit(input.organizationId, `agent_gateway.${status}`, row.id, `${status} ${row.agentName} ${row.actionKind} on ${row.target.slice(0, 80)}${soleAdminSelfDecision ? " by the key's creator as the workspace's only owner or admin" : ""}`, input.userId);
  await notify(input.organizationId, "agent_gateway.request_decided", { requestId: row.id, agentName: row.agentName, actionKind: row.actionKind, decision: status, decidedByUserId: input.userId });
  const fresh = await prisma.agentGatewayRequest.findFirst({ where: { id: row.id, organizationId: input.organizationId } });
  return { ok: true as const, request: publicRequest(fresh!, now) };
}

export async function listGatewayRequests(organizationId: string, status?: string) {
  const rows = await prisma.agentGatewayRequest.findMany({ where: { organizationId, ...(status && ["pending", "approved", "rejected", "completed", "failed"].includes(status) ? { status } : {}) }, orderBy: { createdAt: "desc" }, take: 100 });
  const now = new Date();
  return rows.map((r) => ({ ...publicRequest(r, now), decidedByUserId: r.decidedByUserId, environmentId: r.environmentId, outcomeAt: r.outcomeAt, apiKeyId: r.apiKeyId, firstApproverUserId: r.firstApproverUserId }));
}

/**
 * Closes pending requests that a newer request from the same agent key replaces (same action,
 * environment and target), e.g. a release run that timed out and was started again. Audited;
 * best-effort: never throws, returns how many it closed.
 */
export async function closeSupersededGatewayRequests(organizationId: string): Promise<number> {
  try {
    const { supersededRequests } = await import("./whoCanDecide");
    const pending = await prisma.agentGatewayRequest.findMany({ where: { organizationId, status: "pending" }, select: { id: true, apiKeyId: true, actionKind: true, environment: true, target: true, status: true, createdAt: true, agentName: true }, take: 500 });
    let closed = 0;
    for (const s of supersededRequests(pending)) {
      const saved = await prisma.agentGatewayRequest.updateMany({ where: { id: s.id, organizationId, status: "pending" }, data: { status: "superseded", decidedAt: new Date(), decisionNote: `Closed by V19: the same agent asked again for the same change (request ${s.by}).` } });
      if (saved.count === 1) {
        closed += 1;
        const row = pending.find((p) => p.id === s.id);
        await audit(organizationId, "agent_gateway.superseded", s.id, `closed ${row?.agentName ?? "agent"} ${row?.actionKind ?? ""} on ${(row?.target ?? "").slice(0, 80)}: replaced by request ${s.by}`, null);
      }
    }
    return closed;
  } catch { return 0; }
}

type ListedRequest = Awaited<ReturnType<typeof listGatewayRequests>>[number];

/** Who can decide each pending request, for the viewer: said before anyone presses Approve. Null when it can't be read. */
export async function describeGatewayDeciders(organizationId: string, rows: ReadonlyArray<ListedRequest>, viewer: { userId: string; email: string | null; roles: ReadonlyArray<string> }) {
  const { whoCanDecide } = await import("./whoCanDecide");
  const pending = rows.filter((r) => r.status === "pending" && r.policyDecision === "require_approval");
  const out = new Map<string, import("./whoCanDecide").WhoCanDecide>();
  if (!pending.length) return out;
  try {
    const memberships = await prisma.orgMembership.findMany({ where: { organizationId, role: { in: ["owner", "admin"] }, acceptedAt: { not: null } }, select: { userId: true }, take: 200 });
    const [users, keys, envs] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: memberships.map((m) => m.userId) } }, select: { id: true, name: true, email: true } }),
      prisma.apiKey.findMany({ where: { organizationId, id: { in: [...new Set(pending.map((r) => r.apiKeyId))] } }, select: { id: true, createdBy: true } }),
      prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(pending.map((r) => r.environmentId).filter((v): v is string => Boolean(v)))] } }, select: { id: true, approverGroupId: true } }),
    ]);
    const groupIds = [...new Set(envs.map((e) => e.approverGroupId).filter((v): v is string => Boolean(v)))];
    const groups = groupIds.length ? await prisma.approverGroup.findMany({ where: { organizationId, id: { in: groupIds } }, select: { id: true, memberUserIds: true } }) : [];
    const admins = memberships.map((m) => { const u = users.find((x) => x.id === m.userId); return { userId: m.userId, email: u?.email ?? null, name: u?.name ?? null }; });
    for (const r of pending) {
      const env = r.environmentId ? envs.find((e) => e.id === r.environmentId) : undefined;
      const group = env?.approverGroupId ? groups.find((g) => g.id === env.approverGroupId)?.memberUserIds ?? [] : null;
      out.set(r.id, whoCanDecide({ admins, keyCreatedBy: keys.find((k) => k.id === r.apiKeyId)?.createdBy ?? null, approverGroup: group, firstApproverUserId: r.firstApproverUserId ?? null }, viewer));
    }
    return out;
  } catch { return null; }
}

/** Other workspaces of this person with agent requests waiting for a decision, so an empty page can point there. */
export async function gatewayRequestsWaitingElsewhere(userId: string, currentOrganizationId: string, now = new Date()): Promise<{ organizationId: string; role: string; waiting: number }[]> {
  try {
    const memberships = await prisma.orgMembership.findMany({ where: { userId, acceptedAt: { not: null }, organizationId: { not: currentOrganizationId } }, select: { organizationId: true, role: true }, take: 50 });
    if (!memberships.length) return [];
    const counts = await prisma.agentGatewayRequest.groupBy({ by: ["organizationId"], where: { organizationId: { in: memberships.map((m) => m.organizationId) }, status: "pending", policyDecision: "require_approval", expiresAt: { gt: now } }, _count: { _all: true } });
    return counts.filter((c) => c._count._all > 0).map((c) => ({ organizationId: c.organizationId, role: memberships.find((m) => m.organizationId === c.organizationId)?.role ?? "member", waiting: c._count._all }));
  } catch { return []; }
}

/** Per-agent scorecards over the last 90 days (A14). Read-only evidence; never changes policy. */
export async function listAgentScorecards(organizationId: string, now = new Date()) {
  const { buildScorecards } = await import("./scorecardKernel");
  const rows = await prisma.agentGatewayRequest.findMany({ where: { organizationId, createdAt: { gte: new Date(now.getTime() - 90 * 86_400_000) } }, select: { apiKeyId: true, agentName: true, status: true, policyDecision: true, riskLevel: true, outcome: true, createdAt: true }, take: 20_000 });
  return buildScorecards(rows);
}
