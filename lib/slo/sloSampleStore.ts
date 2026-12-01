import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { evaluateErrorBudget, sloPolicyFor, type BudgetEvaluation, type SloPolicy } from "./errorBudgetPolicy";

/** A fast burn this soon after a deployment finished is most likely that deployment's doing. */
export const POST_DEPLOY_WINDOW_HOURS = 2;

export interface SloSampleInput { service: string; hourStart: Date; good: number; total: number }

type EnvironmentRow = { id: string; slug: string; tier: string; tags: string[] };

/** Current error budget for an environment; null when it has no SLO, undefined when storage fails. */
export async function readErrorBudget(organizationId: string, environment: { id: string; tags?: readonly string[] | null }, now: Date): Promise<{ policy: SloPolicy; evaluation: BudgetEvaluation; resets: SloResetRow[] } | null | undefined> {
  const policy = sloPolicyFor(environment.tags);
  if (!policy) return null;
  const since = new Date(now.getTime() - policy.windowDays * 86_400_000);
  try {
    const samples = await prisma.sloSample.findMany({ where: { organizationId, environmentId: environment.id, hourStart: { gte: since, lte: now } }, select: { service: true, hourStart: true, good: true, total: true }, take: 50_000 });
    const resets = await readResets(organizationId, environment.id, since);
    return { policy, evaluation: evaluateErrorBudget({ policy, samples, now, resets }), resets };
  } catch {
    return undefined;
  }
}

export interface SloResetRow { service: string; resetAt: Date; reason: string; userId: string | null }

/**
 * Resets inside the window. If they can't be read the budget is computed without them, which is the
 * stricter answer: a storage problem can only keep a gate closed, never open one.
 */
async function readResets(organizationId: string, environmentId: string, since: Date): Promise<SloResetRow[]> {
  try {
    return await prisma.sloBudgetReset.findMany({ where: { organizationId, environmentId, resetAt: { gte: since } }, orderBy: { resetAt: "desc" }, take: 500, select: { service: true, resetAt: true, reason: true, userId: true } });
  } catch {
    return [];
  }
}

export type RecordSloResult =
  | { ok: true; data: { recorded: number; refusedRewrites?: number; evaluation: BudgetEvaluation | null; rollbackRecommended: { deploymentExecutionId: string; services: string[] } | null } }
  | { ok: false; status: 404 | 409 | 503; error: "environment_not_found" | "slo_not_configured" | "slo_storage_unavailable" };

/**
 * Upsert hourly samples (re-delivery may add late data to an hour but never lower its failures or total), re-evaluate the budget, and when a
 * service is burning fast within two hours of a successful deployment, record it once per deployment
 * and tell subscribers to roll back. Alerts are best-effort; the samples are the source of truth.
 */
export async function recordSloSamples(input: { organizationId: string; environmentSlug: string; samples: readonly SloSampleInput[]; now: Date }): Promise<RecordSloResult> {
  const { organizationId, now } = input;
  let environment: EnvironmentRow | null;
  try {
    environment = await prisma.environment.findFirst({ where: { organizationId, slug: input.environmentSlug }, select: { id: true, slug: true, tier: true, tags: true } });
  } catch {
    return { ok: false, status: 503, error: "slo_storage_unavailable" };
  }
  if (!environment) return { ok: false, status: 404, error: "environment_not_found" };
  if (!sloPolicyFor(environment.tags)) return { ok: false, status: 409, error: "slo_not_configured" };
  // A re-delivery may add late data to an hour, never erase failures already recorded: rewriting a bad
  // hour as good would lift an exhausted budget without the audited, admin-only reset.
  let accepted: SloSampleInput[];
  let refused: SloSampleInput[] = [];
  try {
    const hours = [...new Set(input.samples.map((s) => s.hourStart.getTime()))].map((t) => new Date(t));
    const existing = await prisma.sloSample.findMany({ where: { organizationId, environmentId: environment.id, service: { in: [...new Set(input.samples.map((s) => s.service))] }, hourStart: { in: hours } }, select: { service: true, hourStart: true, good: true, total: true } });
    const prior = new Map((existing ?? []).map((r) => [`${r.service}\u0000${r.hourStart.getTime()}`, r]));
    accepted = [];
    for (const s of input.samples) {
      const old = prior.get(`${s.service}\u0000${s.hourStart.getTime()}`);
      if (old && (s.total < old.total || s.total - s.good < old.total - old.good)) refused.push(s); else accepted.push(s);
    }
  } catch {
    return { ok: false, status: 503, error: "slo_storage_unavailable" };
  }
  if (refused.length) {
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "slo.sample_rewrite_refused", subjectKind: "environment", subjectId: environment.id, outcome: "rejected", summary: `Refused ${refused.length} SLO sample${refused.length === 1 ? "" : "s"} for ${environment.slug} that would have lowered recorded failures (${refused.slice(0, 3).map((r) => `${r.service} ${r.hourStart.toISOString()}`).join(", ")})`, actorUserId: null }); } catch { /* best-effort */ }
  }
  try {
    await prisma.$transaction(accepted.map((s) => prisma.sloSample.upsert({
      where: { organizationId_environmentId_service_hourStart: { organizationId, environmentId: environment!.id, service: s.service, hourStart: s.hourStart } },
      create: { organizationId, environmentId: environment!.id, service: s.service, hourStart: s.hourStart, good: s.good, total: s.total },
      update: { good: s.good, total: s.total },
    })));
  } catch {
    return { ok: false, status: 503, error: "slo_storage_unavailable" };
  }
  const budget = await readErrorBudget(organizationId, environment, now);
  const evaluation = budget ? budget.evaluation : null;
  let rollbackRecommended: { deploymentExecutionId: string; services: string[] } | null = null;
  if (evaluation && evaluation.fastBurning.length > 0) {
    try {
      const recent = await prisma.deploymentExecution.findFirst({ where: { organizationId, environmentId: environment.id, status: "completed", conclusion: "success", completedAt: { gte: new Date(now.getTime() - POST_DEPLOY_WINDOW_HOURS * 3_600_000), lte: now } }, orderBy: { completedAt: "desc" }, select: { id: true, repositoryFullName: true, sourceCommitSha: true } });
      if (recent) {
        rollbackRecommended = { deploymentExecutionId: recent.id, services: evaluation.fastBurning };
        const already = await prisma.auditEvent.findFirst({ where: { organizationId, kind: "release.error_budget_burn", subjectKind: "deployment_execution", subjectId: recent.id }, select: { id: true } });
        if (!already) {
          const commit = (recent.sourceCommitSha ?? "").slice(0, 12);
          try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.error_budget_burn", subjectKind: "deployment_execution", subjectId: recent.id, outcome: "rejected", summary: `${evaluation.fastBurning.join(", ")} began spending the ${environment.slug} error budget at least 14.4x too fast within ${POST_DEPLOY_WINDOW_HOURS} hours of deploying ${recent.repositoryFullName}@${commit}. Roll it back.`, detailJson: { environmentId: environment.id, services: evaluation.fastBurning } }); } catch { /* best-effort */ }
          try { await dispatchWebhookEvent({ organizationId, eventKind: "deployment.error_budget_burn", data: { deploymentExecutionId: recent.id, environmentId: environment.id, environment: environment.slug, repositoryFullName: recent.repositoryFullName, commitSha: recent.sourceCommitSha, services: evaluation.fastBurning }, fireImmediately: true }); } catch { /* best-effort */ }
        }
      }
    } catch { /* best-effort: the alert never blocks recording samples */ }
  }
  return { ok: true, data: { recorded: accepted.length, ...(refused.length ? { refusedRewrites: refused.length } : {}), evaluation, rollbackRecommended } };
}
