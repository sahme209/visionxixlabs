/**
 * Changes (cockpit).
 *   GET   governed non-code changes and changes observed in cloud audit logs, with 30-day counts and
 *         whether each watched account is actually sending its audit log (members)
 *   POST  { observedChangeId, note } acknowledge an unexplained change after review (owners and admins);
 *         it stays unexplained in the record and in the count, with who reviewed it and why
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { watchHealth } from "@/lib/changes/watchHealth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: c.roles.includes("owner") || c.roles.includes("admin") };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [changes, observed, environments, unexplained30d, observed30d, halted30d, blocked30d, lastSeenRows] = await Promise.all([
      prisma.governedChange.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, environmentId: true, kind: true, target: true, summary: true, blastRadiusPercent: true, risk: true, riskReasons: true, status: true, blockedReason: true, emergency: true, agentId: true, createdAt: true, appliedAt: true } }),
      prisma.observedChange.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ explained: "asc" }, { occurredAt: "desc" }], take: 50, select: { id: true, provider: true, environmentId: true, actor: true, action: true, resource: true, occurredAt: true, explained: true, explainedBy: true, explainedById: true, reason: true, acknowledgedBy: true, acknowledgedNote: true, acknowledgedAt: true } }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true }, take: 2000 }),
      prisma.observedChange.count({ where: { organizationId: ctx.organizationId, explained: false, occurredAt: { gte: since } } }),
      prisma.observedChange.count({ where: { organizationId: ctx.organizationId, occurredAt: { gte: since } } }),
      prisma.governedChange.count({ where: { organizationId: ctx.organizationId, status: "halted", createdAt: { gte: since } } }),
      prisma.governedChange.count({ where: { organizationId: ctx.organizationId, status: "blocked", createdAt: { gte: since } } }),
      prisma.observedChange.groupBy({ by: ["environmentId"], where: { organizationId: ctx.organizationId }, _max: { occurredAt: true } }),
    ]);
    const envName = new Map(environments.map((e) => [e.id, e.name]));
    const lastSeen = new Map(lastSeenRows.flatMap((r) => r._max.occurredAt ? [[r.environmentId, r._max.occurredAt] as const] : []));
    const watches = watchHealth(environments, lastSeen, new Date());
    const watched = watches.length;
    return NextResponse.json({ ok: true, data: {
      canAcknowledge: ctx.isAdmin,
      workspaceId: ctx.organizationId,
      counts: { unexplained30d, observed30d, halted30d, blocked30d, watchedEnvironments: watched },
      watches,
      changes: changes.map((c) => ({ ...c, environment: envName.get(c.environmentId) ?? "Removed environment", createdAt: c.createdAt.toISOString(), appliedAt: c.appliedAt?.toISOString() ?? null })),
      observed: observed.map((o) => ({ ...o, environment: envName.get(o.environmentId) ?? "Removed environment", occurredAt: o.occurredAt.toISOString(), acknowledgedAt: o.acknowledgedAt?.toISOString() ?? null })),
    } }, { headers: noStore });
  } catch {
    return fail("changes_unavailable", 503);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return fail("cross_origin_forbidden", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const body = await req.json().catch(() => null) as { observedChangeId?: unknown; note?: unknown } | null;
  const id = typeof body?.observedChangeId === "string" ? body.observedChangeId : "";
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (!id || note.length < 10) return fail("note_required", 422);
  try {
    const r = await prisma.observedChange.updateMany({ where: { id, organizationId: ctx.organizationId, explained: false, acknowledgedAt: null }, data: { acknowledgedBy: ctx.userId, acknowledgedNote: note, acknowledgedAt: new Date() } });
    if (r.count !== 1) return fail("observed_change_not_open", 409);
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "change.bypass_acknowledged", subjectKind: "observed_change", subjectId: id, outcome: "success", summary: `Unexplained change ${id} reviewed: ${note}`, actorUserId: ctx.userId }); } catch { /* best-effort */ }
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return fail("changes_unavailable", 503);
  }
}
