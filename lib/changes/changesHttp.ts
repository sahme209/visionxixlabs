/**
 * Production changes, shared by the cockpit (/api/control/changes) and the desktop app
 * (/api/desktop/changes) so both apply exactly the same rules.
 *   read         governed non-code changes and changes observed in cloud audit logs, with 30-day counts
 *                and whether each watched account is actually sending its audit log (any member)
 *   acknowledge  { observedChangeId, note } records that an owner or admin reviewed an unexplained change;
 *                it stays unexplained in the record and in the count, with who reviewed it and why
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { watchHealth } from "@/lib/changes/watchHealth";
import { stagePolicyFor } from "@/lib/changes/blastRadius";
import { ACKNOWLEDGE_NOTE_MIN } from "@/lib/changes/changesShared";

export interface ChangesCaller { organizationId: string; userId: string; isAdmin: boolean }
export interface ChangesHttpOut { status: number; body: unknown }

const fail = (error: string, status: number): ChangesHttpOut => ({ status, body: { ok: false, error } });

export async function readChanges(ctx: ChangesCaller): Promise<ChangesHttpOut> {
  try {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [changes, observed, environments, unexplained30d, observed30d, halted30d, blocked30d, lastSeenRows] = await Promise.all([
      prisma.governedChange.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, environmentId: true, kind: true, target: true, summary: true, blastRadiusPercent: true, risk: true, riskReasons: true, status: true, blockedReason: true, emergency: true, agentId: true, createdAt: true, appliedAt: true, contentHash: true } }),
      prisma.observedChange.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ explained: "asc" }, { occurredAt: "desc" }], take: 50, select: { id: true, provider: true, environmentId: true, actor: true, action: true, resource: true, occurredAt: true, explained: true, explainedBy: true, explainedById: true, reason: true, acknowledgedBy: true, acknowledgedNote: true, acknowledgedAt: true } }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true, tier: true }, take: 2000 }),
      prisma.observedChange.count({ where: { organizationId: ctx.organizationId, explained: false, occurredAt: { gte: since } } }),
      prisma.observedChange.count({ where: { organizationId: ctx.organizationId, occurredAt: { gte: since } } }),
      prisma.governedChange.count({ where: { organizationId: ctx.organizationId, status: "halted", createdAt: { gte: since } } }),
      prisma.governedChange.count({ where: { organizationId: ctx.organizationId, status: "blocked", createdAt: { gte: since } } }),
      prisma.observedChange.groupBy({ by: ["environmentId"], where: { organizationId: ctx.organizationId }, _max: { occurredAt: true } }),
    ]);
    const envName = new Map(environments.map((e) => [e.id, e.name]));
    // For the Blast field: the staging rule of each environment, and a short key shared by the stages of one rollout.
    const stagePolicy = new Map(environments.map((e) => [e.id, stagePolicyFor(e.tier, e.tags)]));
    const lastSeen = new Map(lastSeenRows.flatMap((r) => r._max.occurredAt ? [[r.environmentId, r._max.occurredAt] as const] : []));
    const watches = watchHealth(environments, lastSeen, new Date());
    return { status: 200, body: { ok: true, data: {
      canAcknowledge: ctx.isAdmin,
      workspaceId: ctx.organizationId,
      counts: { unexplained30d, observed30d, halted30d, blocked30d, watchedEnvironments: watches.length },
      watches,
      changes: changes.map(({ contentHash, ...c }) => ({ ...c, rollout: contentHash.slice(0, 16), stagePolicy: stagePolicy.get(c.environmentId) ?? null, environment: envName.get(c.environmentId) ?? "Removed environment", createdAt: c.createdAt.toISOString(), appliedAt: c.appliedAt?.toISOString() ?? null })),
      observed: observed.map((o) => ({ ...o, environment: envName.get(o.environmentId) ?? "Removed environment", occurredAt: o.occurredAt.toISOString(), acknowledgedAt: o.acknowledgedAt?.toISOString() ?? null })),
    } } };
  } catch {
    return fail("changes_unavailable", 503);
  }
}

export async function acknowledgeChange(ctx: ChangesCaller, body: { observedChangeId?: unknown; note?: unknown } | null): Promise<ChangesHttpOut> {
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const id = typeof body?.observedChangeId === "string" ? body.observedChangeId : "";
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (!id || note.length < ACKNOWLEDGE_NOTE_MIN) return fail("note_required", 422);
  try {
    const r = await prisma.observedChange.updateMany({ where: { id, organizationId: ctx.organizationId, explained: false, acknowledgedAt: null }, data: { acknowledgedBy: ctx.userId, acknowledgedNote: note, acknowledgedAt: new Date() } });
    if (r.count !== 1) return fail("observed_change_not_open", 409);
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "change.bypass_acknowledged", subjectKind: "observed_change", subjectId: id, outcome: "success", summary: `Unexplained change ${id} reviewed: ${note}`, actorUserId: ctx.userId }); } catch { /* best-effort */ }
    return { status: 200, body: { ok: true } };
  } catch {
    return fail("changes_unavailable", 503);
  }
}
