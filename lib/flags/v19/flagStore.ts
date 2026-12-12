import "server-only";

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/prismaClient";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { changeWindowGate } from "@/lib/releaseops/releaseGates";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { recordOutcome, submitChange } from "@/lib/changes/changeIntake";
import {
  WATCH_MINUTES_AFTER_LAST_STEP, describePlan, describeState, flagTarget, flipContent, isFlagKey, servedStateOf, sha256Hex,
  stateAfterStep, stepBlastRadius, validateFlagDefinition, validatePlan, variantsOf,
  type FlagType, type ServedState, type Variants,
} from "./flagKernel";
import { describeTargeting, targetingOf, validateTargeting, type Targeting } from "./flagTargeting";

/**
 * V19 Flags (IO boundary). Creating a flag and changing what it serves. Every change to what an environment
 * serves goes through the universal change intake (lib/changes/changeIntake.ts) as a feature_flag change, step
 * by step, so the environment's freezes, change windows, change-ticket rule, approvals and staged rollout all
 * apply exactly as they do to a deployment. The served state is written only after a step is applied.
 */

/** The submitter recorded on governed changes made by V19 Flags for a signed-in person. */
export const FLAGS_SUBMITTER = "v19-flags";
/** The submitter and requester recorded on V19's own automatic reverts. */
export const FLAGS_AUTO_SUBMITTER = "v19-flags-auto";
export const FLAGS_SYSTEM_ACTOR = "system:v19-flags";

const OPEN_STATUSES = ["scheduled", "awaiting_approval", "rolling_out"] as const;
/** A later step waits (and retries) instead of failing when it is refused for one of these. */
const HOLD_REASONS = new Set(["bake_time_not_elapsed", "deployment_freeze_active", "outside_change_window", "change_window_unreadable"]);

export interface FlagsCaller { organizationId: string; userId: string; canChange: boolean }
export type FlagsResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; detail?: string };
const fail = (status: number, error: string, detail?: string): { ok: false; status: number; error: string; detail?: string } => ({ ok: false, status, error, ...(detail ? { detail } : {}) });

async function audit(organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null, detailJson: Record<string, unknown>, outcome: "ok" | "rejected" | "error" = "ok") {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "v19_flag", subjectId, outcome, summary, ...(actorUserId ? { actorUserId } : {}), detailJson }); } catch { /* best-effort */ }
}

interface FlagRow { id: string; organizationId: string; key: string; name: string; type: string; variants: unknown; defaultOnVariant: string; defaultOffVariant: string }
interface EnvRow { id: string; slug: string; name: string; tier: string; changeWindowRuleJson: unknown }

function offState(flag: FlagRow): ServedState { return { enabled: false, onVariant: flag.defaultOnVariant, offVariant: flag.defaultOffVariant, rolloutPercent: 0, targeting: null }; }
/** A stored state row as what is served. The audience only counts while the flag is on. */
function stateOfRow(s: { enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number; targeting?: unknown }): ServedState {
  return { enabled: s.enabled, onVariant: s.onVariant, offVariant: s.offVariant, rolloutPercent: s.rolloutPercent, targeting: s.enabled ? targetingOf(s.targeting) : null };
}
const jsonOf = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const targetingColumn = (t: Targeting | null | undefined) => (t ? jsonOf(t) : Prisma.DbNull);

/**
 * Make sure the flag has a served state in every environment. A new state starts off, and its off content
 * is recorded as applied, so turning the flag off later is recognised as returning to that content.
 */
async function ensureStates(flag: FlagRow, environments: EnvRow[], actor: string): Promise<void> {
  const existing = await prisma.v19FlagState.findMany({ where: { flagId: flag.id }, select: { environmentId: true } });
  const have = new Set(existing.map((s) => s.environmentId));
  const variants = variantsOf(flag.variants);
  for (const env of environments) {
    if (have.has(env.id)) continue;
    const content = flipContent({ flagKey: flag.key, environmentSlug: env.slug, enabled: false, onVariant: flag.defaultOnVariant, offVariant: flag.defaultOffVariant, variants, plan: { steps: [100], stepMinutes: 0 } });
    const now = new Date();
    const baseline = await prisma.governedChange.create({ data: {
      organizationId: flag.organizationId, environmentId: env.id, kind: "feature_flag", target: flagTarget(flag.key), summary: `Flag ${flag.key} created in ${env.name}: off (serves ${flag.defaultOffVariant}). Nothing is served on until a governed change turns it on.`,
      contentHash: sha256Hex(content), blastRadiusPercent: 100, risk: "low", riskReasons: [], destructive: false, rollbackPlan: null, executorIdentity: null, changeTicket: null,
      submittedByApiKeyId: FLAGS_SUBMITTER, requestedBy: actor, agentId: null, emergency: false, status: "applied", appliedAt: now, outcomeAt: now,
      contentBytes: Buffer.byteLength(content, "utf8"), contentEntries: 1,
    } });
    await prisma.v19FlagState.create({ data: { organizationId: flag.organizationId, flagId: flag.id, environmentId: env.id, enabled: false, onVariant: flag.defaultOnVariant, offVariant: flag.defaultOffVariant, rolloutPercent: 0, lastChangeId: baseline.id } }).catch(() => undefined);
  }
}

async function environmentsOf(organizationId: string): Promise<EnvRow[]> {
  return prisma.environment.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, tier: true, changeWindowRuleJson: true }, orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }], take: 200 });
}

export async function createFlag(ctx: FlagsCaller, raw: Record<string, unknown>): Promise<FlagsResult<{ id: string; key: string }>> {
  if (!ctx.canChange) return fail(403, "flag_change_role_required");
  const def = validateFlagDefinition(raw);
  if (!def.ok) return fail(422, def.error);
  try {
    const dup = await prisma.v19Flag.findFirst({ where: { organizationId: ctx.organizationId, key: def.value.key }, select: { id: true } });
    if (dup) return fail(409, "flag_key_taken");
    const flag = await prisma.v19Flag.create({ data: { organizationId: ctx.organizationId, key: def.value.key, name: def.value.name, description: def.value.description, type: def.value.type, variants: def.value.variants, defaultOnVariant: def.value.defaultOnVariant, defaultOffVariant: def.value.defaultOffVariant, createdBy: ctx.userId } });
    await ensureStates(flag, await environmentsOf(ctx.organizationId), ctx.userId);
    await audit(ctx.organizationId, "flag.created", flag.id, `Flag ${flag.key} (${flag.type}) created, off in every environment`, ctx.userId, { key: flag.key, type: flag.type, variants: Object.keys(def.value.variants) });
    return { ok: true, value: { id: flag.id, key: flag.key } };
  } catch {
    return fail(503, "flags_unavailable");
  }
}

// ---------- reading ----------

export interface FlipView {
  id: string; environmentId: string; environment: string; enabled: boolean; onVariant: string; offVariant: string; plan: string; steps: number[]; stepMinutes: number;
  autoRevert: boolean; reason: string; status: string; currentStep: number; currentPercent: number | null; scheduledFor: string | null; nextStepAt: string | null;
  holdReason: string | null; blockedReason: string | null; blockedDetail: string | null; revertedReason: string | null; changeId: string | null; approvalRequestId: string | null;
  requestedBy: string; createdAt: string; completedAt: string | null;
  /** Who gets it once on: null means everyone. `audience` says it in plain words. */
  targeting: Targeting | null; audience: string | null;
}
export interface FlagView {
  id: string; key: string; name: string; description: string; type: FlagType; variants: Variants; defaultOnVariant: string; defaultOffVariant: string; createdAt: string;
  environments: Array<{ environmentId: string; environment: string; slug: string; tier: string; state: ServedState; summary: string; version: number; openFlip: FlipView | null }>;
  recentFlips: FlipView[];
}

function flipView(f: { id: string; environmentId: string; enabled: boolean; onVariant: string; offVariant: string; steps: number[]; stepMinutes: number; autoRevert: boolean; reason: string; status: string; currentStep: number; scheduledFor: Date | null; nextStepAt: Date | null; holdReason: string | null; blockedReason: string | null; blockedDetail: string | null; revertedReason: string | null; changeId: string | null; approvalRequestId: string | null; requestedBy: string; createdAt: Date; completedAt: Date | null; targeting?: unknown }, envName: string): FlipView {
  const targeting = f.enabled ? targetingOf(f.targeting) : null;
  return {
    id: f.id, environmentId: f.environmentId, environment: envName, enabled: f.enabled, onVariant: f.onVariant, offVariant: f.offVariant,
    plan: f.enabled ? describePlan({ steps: f.steps, stepMinutes: f.stepMinutes }) : "Off for everyone at once", steps: f.steps, stepMinutes: f.stepMinutes,
    autoRevert: f.autoRevert, reason: f.reason, status: f.status, currentStep: f.currentStep, currentPercent: f.currentStep >= 0 ? (f.enabled ? f.steps[f.currentStep] ?? null : 0) : null,
    scheduledFor: f.scheduledFor?.toISOString() ?? null, nextStepAt: f.nextStepAt?.toISOString() ?? null, holdReason: f.holdReason, blockedReason: f.blockedReason, blockedDetail: f.blockedDetail,
    revertedReason: f.revertedReason, changeId: f.changeId, approvalRequestId: f.approvalRequestId, requestedBy: f.requestedBy, createdAt: f.createdAt.toISOString(), completedAt: f.completedAt?.toISOString() ?? null,
    targeting, audience: targeting ? describeTargeting(targeting).join(". ") : null,
  };
}

export async function readFlags(organizationId: string): Promise<FlagsResult<FlagView[]>> {
  try {
    const [flags, environments] = await Promise.all([
      prisma.v19Flag.findMany({ where: { organizationId, archivedAt: null }, orderBy: { createdAt: "desc" }, take: 500 }),
      environmentsOf(organizationId),
    ]);
    const envById = new Map(environments.map((e) => [e.id, e]));
    for (const f of flags) await ensureStates(f, environments, f.createdBy);
    const ids = flags.map((f) => f.id);
    const [states, flips] = await Promise.all([
      prisma.v19FlagState.findMany({ where: { organizationId, flagId: { in: ids } } }),
      prisma.v19FlagFlip.findMany({ where: { organizationId, flagId: { in: ids } }, orderBy: { createdAt: "desc" }, take: 1000 }),
    ]);
    return { ok: true, value: flags.map((f) => {
      const variants = variantsOf(f.variants);
      const mine = flips.filter((x) => x.flagId === f.id);
      return {
        id: f.id, key: f.key, name: f.name, description: f.description, type: f.type as FlagType, variants, defaultOnVariant: f.defaultOnVariant, defaultOffVariant: f.defaultOffVariant, createdAt: f.createdAt.toISOString(),
        environments: environments.map((e) => {
          const s = states.find((x) => x.flagId === f.id && x.environmentId === e.id);
          const state: ServedState = s ? stateOfRow(s) : offState(f);
          const open = mine.find((x) => x.environmentId === e.id && (OPEN_STATUSES as readonly string[]).includes(x.status));
          return { environmentId: e.id, environment: e.name, slug: e.slug, tier: e.tier, state, summary: describeState(state), version: s?.version ?? 1, openFlip: open ? flipView(open, e.name) : null };
        }),
        recentFlips: mine.slice(0, 10).map((x) => flipView(x, envById.get(x.environmentId)?.name ?? "Removed environment")),
      };
    }) };
  } catch {
    return fail(503, "flags_unavailable");
  }
}

// ---------- requesting a change ----------

export interface FlipRequest {
  flagKey: unknown; environment: unknown; enabled: unknown; onVariant?: unknown; offVariant?: unknown;
  steps?: unknown; stepMinutes?: unknown; autoRevert?: unknown; scheduledFor?: unknown; reason: unknown;
  /** Who gets it while on: { include?, exclude?, rules? }. Left out or empty means everyone. Ignored when turning off. */
  targeting?: unknown;
}

/**
 * Ask to change what a flag serves in one environment. Nothing is served differently until a step is
 * applied; the first step is submitted at once (or at scheduledFor) and later steps by the 5-minute run.
 */
export async function requestFlip(ctx: FlagsCaller, req: FlipRequest, now = new Date()): Promise<FlagsResult<FlipView>> {
  if (!ctx.canChange) return fail(403, "flag_change_role_required");
  if (!isFlagKey(req.flagKey)) return fail(422, "flag_key_invalid");
  if (typeof req.environment !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(req.environment)) return fail(422, "environment_invalid");
  if (typeof req.enabled !== "boolean") return fail(422, "enabled_required");
  const reason = typeof req.reason === "string" ? req.reason.trim().slice(0, 1000) : "";
  if (reason.length < 10) return fail(422, "reason_required", "Say why in at least 10 characters; approvers and the audit log see it.");
  const plan = req.enabled ? validatePlan(req.steps, req.stepMinutes) : { ok: true as const, value: { steps: [100], stepMinutes: 0 } };
  if (!plan.ok) return fail(422, plan.error);
  if (req.autoRevert !== undefined && typeof req.autoRevert !== "boolean") return fail(422, "auto_revert_invalid");
  const audience = req.enabled ? validateTargeting(req.targeting) : { ok: true as const, value: null };
  if (!audience.ok) return fail(422, audience.error);
  const targeting = audience.value;
  let scheduledFor: Date | null = null;
  if (req.scheduledFor !== undefined && req.scheduledFor !== null) {
    const t = typeof req.scheduledFor === "string" ? new Date(req.scheduledFor) : null;
    if (!t || Number.isNaN(t.getTime()) || t.getTime() > now.getTime() + 30 * 86_400_000) return fail(422, "scheduled_for_invalid", "Use an ISO time within the next 30 days.");
    scheduledFor = t.getTime() > now.getTime() + 60_000 ? t : null;
  }
  try {
    const flag = await prisma.v19Flag.findFirst({ where: { organizationId: ctx.organizationId, key: req.flagKey, archivedAt: null } });
    if (!flag) return fail(404, "flag_not_found");
    const env = await prisma.environment.findFirst({ where: { organizationId: ctx.organizationId, slug: req.environment }, select: { id: true, slug: true, name: true, tier: true, changeWindowRuleJson: true } });
    if (!env) return fail(404, "environment_not_found");
    await ensureStates(flag, [env], flag.createdBy);
    const variants = variantsOf(flag.variants);
    const onVariant = req.onVariant === undefined ? flag.defaultOnVariant : req.onVariant;
    const offVariant = req.offVariant === undefined ? flag.defaultOffVariant : req.offVariant;
    if (typeof onVariant !== "string" || !(onVariant in variants) || typeof offVariant !== "string" || !(offVariant in variants) || onVariant === offVariant) return fail(422, "variant_invalid");
    const stateRow = await prisma.v19FlagState.findFirst({ where: { flagId: flag.id, environmentId: env.id } });
    const previous: ServedState = stateRow ? stateOfRow(stateRow) : offState(flag);
    if (!req.enabled && !previous.enabled && previous.offVariant === offVariant) return fail(409, "flag_already_off");

    const id = `flp_${randomUUID().replace(/-/g, "")}`;
    // Turning off carries no request id, so it matches the flag's earlier off state and counts as returning to it.
    const content = flipContent({ flagKey: flag.key, environmentSlug: env.slug, enabled: req.enabled, onVariant, offVariant, variants, plan: plan.value, requestId: id, targeting });

    // One open change per flag and environment: a new request replaces any that hasn't changed anything yet.
    const open = await prisma.v19FlagFlip.findMany({ where: { flagId: flag.id, environmentId: env.id, status: { in: [...OPEN_STATUSES] } }, select: { id: true, currentStep: true } });
    if (open.some((o) => o.currentStep >= 0) && req.enabled) return fail(409, "rollout_in_progress", "A rollout of this flag is already running here. Turn the flag off or let the rollout finish first.");
    for (const o of open) await prisma.v19FlagFlip.updateMany({ where: { id: o.id, status: { in: [...OPEN_STATUSES] } }, data: { status: "canceled", completedAt: now, holdReason: null, revertedReason: `Replaced by ${id}` } });

    await prisma.v19FlagFlip.create({ data: {
      id, organizationId: ctx.organizationId, flagId: flag.id, environmentId: env.id, requestedBy: ctx.userId, enabled: req.enabled, onVariant, offVariant,
      steps: plan.value.steps, stepMinutes: plan.value.stepMinutes, autoRevert: req.autoRevert === undefined ? true : req.autoRevert, reason,
      contentHash: sha256Hex(content), status: scheduledFor ? "scheduled" : "awaiting_approval", scheduledFor, previousState: jsonOf(previous), ...(targeting ? { targeting: jsonOf(targeting) } : {}),
    } });
    await audit(ctx.organizationId, "flag.change_requested", flag.id, `${flag.key} in ${env.name}: ${req.enabled ? `turn on (${onVariant}), ${describePlan(plan.value)}${targeting ? `. ${describeTargeting(targeting).join(". ")}` : ""}` : `turn off (${offVariant})`}${scheduledFor ? `, scheduled for ${scheduledFor.toISOString()}` : ""}. ${reason}`, ctx.userId, { flipId: id, environmentId: env.id, ...(targeting ? { targeting } : {}) });
    if (!scheduledFor) await advanceFlip(id, now);
    const after = await prisma.v19FlagFlip.findFirst({ where: { id } });
    return { ok: true, value: flipView(after!, env.name) };
  } catch {
    return fail(503, "flags_unavailable");
  }
}

interface FlipRow { id: string; organizationId: string; flagId: string; environmentId: string; requestedBy: string; enabled: boolean; onVariant: string; offVariant: string; steps: number[]; stepMinutes: number; autoRevert: boolean; reason: string; contentHash: string; status: string; currentStep: number; scheduledFor: Date | null; nextStepAt: Date | null; holdReason: string | null; changeId: string | null; approvalRequestId: string | null; previousState: unknown; updatedAt: Date; targeting?: unknown }

function contentOf(flip: FlipRow, flag: FlagRow, env: EnvRow): string {
  const variants = variantsOf(flag.variants);
  return flipContent({ flagKey: flag.key, environmentSlug: env.slug, enabled: flip.enabled, onVariant: flip.onVariant, offVariant: flip.offVariant, variants, plan: { steps: flip.steps, stepMinutes: flip.stepMinutes }, requestId: flip.id, targeting: flip.enabled ? targetingOf(flip.targeting) : null });
}

const HOLD_TEXT: Record<string, string> = {
  bake_time_not_elapsed: "The previous step must run for the environment's bake time first",
  deployment_freeze_active: "A deployment freeze is on; the next step waits for it to end",
  outside_change_window: "Outside the environment's change window; the next step waits for it to open",
  change_window_unreadable: "The environment's change window can't be read; fix it to continue",
  deploy_approval_required: "Waiting for approval",
};

/**
 * Move one flip forward as far as it can go now: submit the next step, apply it once its gates pass, and
 * record where it waits. Safe to call repeatedly (the 5-minute run does); a lease on updatedAt keeps two
 * callers from submitting the same step.
 */
export async function advanceFlip(flipId: string, now = new Date()): Promise<void> {
  const flip = await prisma.v19FlagFlip.findFirst({ where: { id: flipId } }) as FlipRow | null;
  if (!flip || !(OPEN_STATUSES as readonly string[]).includes(flip.status)) return;
  if (flip.status === "scheduled" && flip.scheduledFor && flip.scheduledFor > now) return;
  const lease = await prisma.v19FlagFlip.updateMany({ where: { id: flip.id, updatedAt: flip.updatedAt }, data: { holdReason: flip.holdReason } });
  if (lease.count !== 1) return;
  const [flag, env] = await Promise.all([
    prisma.v19Flag.findFirst({ where: { id: flip.flagId } }),
    prisma.environment.findFirst({ where: { id: flip.environmentId }, select: { id: true, slug: true, name: true, tier: true, changeWindowRuleJson: true } }),
  ]);
  if (!flag || !env) { await prisma.v19FlagFlip.update({ where: { id: flip.id }, data: { status: "canceled", completedAt: now, blockedReason: "flag_or_environment_removed" } }); return; }
  const set = (data: Record<string, unknown>) => prisma.v19FlagFlip.update({ where: { id: flip.id }, data });

  let changeId = flip.changeId;
  const pending = changeId ? await prisma.governedChange.findFirst({ where: { id: changeId }, select: { status: true, approvalRequestId: true } }) : null;
  const stepIndex = flip.currentStep + 1;
  if (!pending || (pending.status !== "allowed" && pending.status !== "awaiting_approval")) {
    // Submit the next step.
    if (stepIndex >= flip.steps.length) return;
    if (flip.currentStep >= 0 && flip.nextStepAt && flip.nextStepAt > now) return;
    if (flip.currentStep >= 0) {
      const window = changeWindowGate(env.changeWindowRuleJson, now);
      if (!window.ok) { await set({ holdReason: HOLD_TEXT[window.error] ?? window.error }); return; }
    }
    const stateRow = await prisma.v19FlagState.findFirst({ where: { flagId: flag.id, environmentId: env.id } });
    const current: ServedState = stateRow ? stateOfRow(stateRow) : offState(flag);
    const content = contentOf(flip, flag, env);
    const step = flip.steps[stepIndex];
    const submitted = await submitChange({
      organizationId: flip.organizationId, apiKeyId: FLAGS_SUBMITTER, actorUserId: flip.requestedBy, environmentSlug: env.slug, kind: "feature_flag", target: flagTarget(flag.key),
      summary: `${flip.enabled ? `Turn on ${flag.key} (${flip.onVariant}) for ${step}%${flip.targeting && targetingOf(flip.targeting) ? " of its audience" : ""}${flip.steps.length > 1 ? `, step ${stepIndex + 1} of ${flip.steps.length}` : ""}` : `Turn off ${flag.key} (${flip.offVariant})`}: ${flip.reason}`.slice(0, 2000),
      contentHash: flip.contentHash, content, blastRadiusPercent: stepBlastRadius(flip.enabled, step, current), destructive: false,
      rollbackPlan: "V19 Flags returns the flag to what it served before this change in one step, automatically on a failed health signal or from the cockpit.",
      executorIdentity: null, changeTicket: null, agentId: null, emergency: false, emergencyReason: null,
      ...(flip.approvalRequestId ? { continuesApprovalId: flip.approvalRequestId } : {}), now,
    });
    if (!submitted.ok) {
      if (submitted.status === 503) return;
      await set({ status: "blocked", blockedReason: submitted.error, blockedDetail: submitted.detail ?? null, completedAt: now });
      await audit(flip.organizationId, "flag.change_blocked", flag.id, `${flag.key} in ${env.name}: refused (${submitted.error})`, flip.requestedBy, { flipId: flip.id }, "rejected");
      return;
    }
    const d = submitted.change;
    if (d.decision === "blocked") {
      if (flip.currentStep >= 0 && d.reason && HOLD_REASONS.has(d.reason)) { await set({ holdReason: d.detail ?? HOLD_TEXT[d.reason] ?? d.reason }); return; }
      await set({ status: "blocked", blockedReason: d.reason ?? "blocked", blockedDetail: d.detail ?? null, changeId: d.id, completedAt: now, holdReason: null });
      await audit(flip.organizationId, "flag.change_blocked", flag.id, `${flag.key} in ${env.name}: refused at a gate (${d.reason ?? "blocked"}${d.detail ? `: ${d.detail}` : ""})`, flip.requestedBy, { flipId: flip.id, changeId: d.id }, "rejected");
      return;
    }
    changeId = d.id;
    await set({ changeId: d.id, status: flip.currentStep >= 0 ? "rolling_out" : "awaiting_approval", ...(d.approvalRequestId && !flip.approvalRequestId ? { approvalRequestId: d.approvalRequestId } : {}), holdReason: d.decision === "awaiting_approval" ? HOLD_TEXT.deploy_approval_required : null });
    if (d.decision === "awaiting_approval") return;
  }

  // Apply the submitted step: recordOutcome re-checks every gate (a freeze that started since wins).
  const applied = await recordOutcome({ organizationId: flip.organizationId, changeId: changeId!, outcome: "applied", now, ...(flip.approvalRequestId ? { continuesApprovalId: flip.approvalRequestId } : {}) });
  if (!applied.ok) {
    if (applied.status === 503) return;
    if (applied.error === "deploy_approval_required") {
      const reqId = (applied.extra?.approvalRequestId as string | null | undefined) ?? pending?.approvalRequestId ?? null;
      const request = reqId ? await prisma.deployApprovalRequest.findFirst({ where: { id: reqId }, select: { status: true, expiresAt: true } }) : null;
      if (request && (request.status === "rejected" || request.status === "expired" || request.expiresAt <= now)) {
        await set({ status: "blocked", blockedReason: request.status === "rejected" ? "approval_rejected" : "approval_expired", completedAt: now, holdReason: null });
        await audit(flip.organizationId, "flag.change_blocked", flag.id, `${flag.key} in ${env.name}: the approval was ${request.status === "rejected" ? "rejected" : "not given in time"}`, flip.requestedBy, { flipId: flip.id }, "rejected");
        return;
      }
      await set({ holdReason: HOLD_TEXT.deploy_approval_required });
      return;
    }
    await set({ holdReason: HOLD_TEXT[applied.error] ?? `Waiting: ${applied.error.replace(/_/g, " ")}` });
    return;
  }
  const after = stateAfterStep({ ...flip, targeting: targetingOf(flip.targeting) }, flip.steps[stepIndex]);
  await prisma.v19FlagState.updateMany({ where: { flagId: flag.id, environmentId: env.id }, data: { enabled: after.enabled, onVariant: after.onVariant, offVariant: after.offVariant, rolloutPercent: after.rolloutPercent, targeting: targetingColumn(after.targeting), lastChangeId: changeId, version: { increment: 1 } } });
  const last = stepIndex === flip.steps.length - 1;
  await set({ currentStep: stepIndex, status: last ? "applied" : "rolling_out", nextStepAt: last ? new Date(now.getTime() + WATCH_MINUTES_AFTER_LAST_STEP * 60_000) : new Date(now.getTime() + flip.stepMinutes * 60_000), holdReason: null, approvalRequestId: applied.change.approvalId ?? flip.approvalRequestId, ...(stepIndex === 0 ? { startedAt: now } : {}), ...(last ? { completedAt: now } : {}) });
  await audit(flip.organizationId, "flag.step_applied", flag.id, `${flag.key} in ${env.name}: ${describeState(after)}${flip.steps.length > 1 ? ` (step ${stepIndex + 1} of ${flip.steps.length})` : ""}`, flip.requestedBy, { flipId: flip.id, changeId, approvalId: applied.change.approvalId ?? null });
}

/** Stop a flip that hasn't finished. Applied steps stay; use turn off to undo them. */
export async function cancelFlip(ctx: FlagsCaller, flipId: unknown): Promise<FlagsResult<{ id: string }>> {
  if (!ctx.canChange) return fail(403, "flag_change_role_required");
  if (typeof flipId !== "string") return fail(422, "flip_id_required");
  try {
    const r = await prisma.v19FlagFlip.updateMany({ where: { id: flipId, organizationId: ctx.organizationId, status: { in: [...OPEN_STATUSES] } }, data: { status: "canceled", completedAt: new Date(), holdReason: null } });
    if (r.count !== 1) return fail(409, "flip_not_open");
    const f = await prisma.v19FlagFlip.findFirst({ where: { id: flipId }, select: { flagId: true, currentStep: true, changeId: true } });
    // A submitted step that never ran can't be applied later.
    if (f?.changeId) await prisma.governedChange.updateMany({ where: { id: f.changeId, status: { in: ["allowed", "awaiting_approval"] } }, data: { status: "failed", outcomeAt: new Date() } });
    await audit(ctx.organizationId, "flag.change_canceled", f?.flagId ?? flipId, `Flag change ${flipId} stopped${f && f.currentStep >= 0 ? "; steps already applied stay until the flag is turned off" : "; nothing had changed"}`, ctx.userId, { flipId });
    return { ok: true, value: { id: flipId } };
  } catch {
    return fail(503, "flags_unavailable");
  }
}

/** The 5-minute run: start due scheduled changes, apply approved steps, take the next rollout steps. */
export async function tickFlags(now = new Date(), deadline?: AbortSignal): Promise<{ advanced: number; failed: number }> {
  const flips = await prisma.v19FlagFlip.findMany({
    where: { OR: [{ status: "scheduled", scheduledFor: { lte: now } }, { status: "awaiting_approval" }, { status: "rolling_out", OR: [{ nextStepAt: null }, { nextStepAt: { lte: now } }] }] },
    orderBy: { updatedAt: "asc" }, take: 200, select: { id: true },
  });
  let advanced = 0, failed = 0;
  for (const f of flips) {
    if (deadline?.aborted) break;
    try { await advanceFlip(f.id, now); advanced++; } catch { failed++; }
  }
  return { advanced, failed };
}

// ---------- automatic revert (V19 Watch hook) ----------

/**
 * Return a flag to what it served before a flip, as V19 itself. The step that ran is marked halted (so the
 * same change can't widen again) and the return is recorded as an applied governed change. It needs no
 * approval: it only restores content that was already approved and running.
 */
export async function revertFlipAutomatically(flipId: string, reasons: string[], source: string, now = new Date()): Promise<boolean> {
  const flip = await prisma.v19FlagFlip.findFirst({ where: { id: flipId } }) as FlipRow | null;
  if (!flip || flip.currentStep < 0 || !["rolling_out", "applied"].includes(flip.status) || !flip.autoRevert) return false;
  const claimed = await prisma.v19FlagFlip.updateMany({ where: { id: flip.id, status: flip.status, updatedAt: flip.updatedAt }, data: { status: "reverted", revertedReason: `${source}: ${reasons.join("; ") || "unhealthy"}`.slice(0, 1000), completedAt: now, holdReason: null } });
  if (claimed.count !== 1) return false;
  const [flag, env] = await Promise.all([
    prisma.v19Flag.findFirst({ where: { id: flip.flagId } }),
    prisma.environment.findFirst({ where: { id: flip.environmentId }, select: { id: true, slug: true, name: true, tier: true, changeWindowRuleJson: true } }),
  ]);
  if (!flag || !env) return false;
  const previous = servedStateOf(flip.previousState, offState(flag));
  if (flip.changeId) await prisma.governedChange.updateMany({ where: { id: flip.changeId, organizationId: flip.organizationId, status: { in: ["applied", "allowed", "awaiting_approval"] } }, data: { status: "halted", outcomeAt: now, verification: { verdict: "recommend_rollback", reasons, source } } });
  const variants = variantsOf(flag.variants);
  const content = previous.enabled
    ? JSON.stringify({ v: 1, flag: flag.key, environment: env.slug, restore: previous, revertOf: flip.id })
    : flipContent({ flagKey: flag.key, environmentSlug: env.slug, enabled: false, onVariant: previous.onVariant, offVariant: previous.offVariant, variants, plan: { steps: [100], stepMinutes: 0 } });
  const change = await prisma.governedChange.create({ data: {
    organizationId: flip.organizationId, environmentId: env.id, kind: "feature_flag", target: flagTarget(flag.key),
    summary: `V19 returned ${flag.key} to what it served before (${describeState(previous)}) after an unhealthy signal from ${source}: ${reasons.join("; ") || "unhealthy"}`.slice(0, 2000),
    contentHash: sha256Hex(content), blastRadiusPercent: Math.max(1, flip.enabled ? flip.steps[flip.currentStep] ?? 100 : 100), risk: "low", riskReasons: ["automatic revert to the previous approved state"], destructive: false,
    rollbackPlan: null, executorIdentity: null, changeTicket: null, submittedByApiKeyId: FLAGS_AUTO_SUBMITTER, requestedBy: FLAGS_SYSTEM_ACTOR, agentId: null, emergency: false,
    status: "applied", appliedAt: now, outcomeAt: now, contentBytes: Buffer.byteLength(content, "utf8"), contentEntries: 1,
  } });
  await prisma.v19FlagState.updateMany({ where: { flagId: flag.id, environmentId: env.id }, data: { enabled: previous.enabled, onVariant: previous.onVariant, offVariant: previous.offVariant, rolloutPercent: previous.enabled ? previous.rolloutPercent : 0, targeting: targetingColumn(previous.enabled ? previous.targeting : null), lastChangeId: change.id, version: { increment: 1 } } });
  await audit(flip.organizationId, "flag.auto_reverted", flag.id, `${flag.key} in ${env.name} returned to ${describeState(previous)} by V19 after ${source} reported: ${reasons.join("; ") || "unhealthy"}`, null, { flipId: flip.id, changeId: change.id, haltedChangeId: flip.changeId, source });
  try { await dispatchWebhookEvent({ organizationId: flip.organizationId, eventKind: "change.halted", data: { changeId: flip.changeId, environmentId: env.id, target: flagTarget(flag.key), reasons, rollbackPlan: "V19 Flags already returned the flag to its previous state." }, fireImmediately: true }); } catch { /* best-effort */ }
  return true;
}

// ---------- serving ----------

export interface ServedFlag { key: string; type: FlagType; variants: Variants; state: ServedState; version: number }

/** Every live flag's served state in one environment, for OpenFeature evaluation. */
export async function readServedFlags(organizationId: string, environmentSlug: string): Promise<{ environmentId: string; flags: ServedFlag[] } | null | undefined> {
  try {
    const env = await prisma.environment.findFirst({ where: { organizationId, slug: environmentSlug }, select: { id: true } });
    if (!env) return null;
    const stateWhere = { organizationId, environmentId: env.id };
    const base = { flagId: true, enabled: true, onVariant: true, offVariant: true, rolloutPercent: true, version: true } as const;
    const [flags, states] = await Promise.all([
      prisma.v19Flag.findMany({ where: { organizationId, archivedAt: null }, select: { id: true, key: true, type: true, variants: true, defaultOnVariant: true, defaultOffVariant: true }, take: 1000 }),
      // Until the audience column exists, flags keep serving as before (no state can have an audience yet).
      prisma.v19FlagState.findMany({ where: stateWhere, select: { ...base, targeting: true } }).catch((e: unknown) => {
        if ((e as { code?: string } | null)?.code !== "P2022") throw e;
        return prisma.v19FlagState.findMany({ where: stateWhere, select: base }) as Promise<Array<{ flagId: string; enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number; version: number; targeting?: unknown }>>;
      }),
    ]);
    return { environmentId: env.id, flags: flags.map((f) => {
      const s = states.find((x) => x.flagId === f.id);
      return { key: f.key, type: f.type as FlagType, variants: variantsOf(f.variants), state: s ? stateOfRow(s) : { enabled: false, onVariant: f.defaultOnVariant, offVariant: f.defaultOffVariant, rolloutPercent: 0, targeting: null }, version: s?.version ?? 1 };
    }) };
  } catch {
    return undefined;
  }
}
