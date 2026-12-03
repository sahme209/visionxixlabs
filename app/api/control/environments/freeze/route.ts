import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { MAX_FREEZE_HOURS, MAX_FREEZE_LEAD_DAYS, MAX_OWNER_FREEZE_HOURS, activeFreezes, upcomingFreezes } from "@/lib/releaseops/deploymentFreeze";
import { parseSelector } from "@/lib/releaseops/environmentTags";
import { applyDeploymentFreeze, MAX_FREEZE_ENVIRONMENTS } from "@/lib/releaseops/deploymentFreezeStore";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { checkFreezeEndJustification } from "@/lib/releaseops/freezeEndJustification";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }), isOwner: c.roles.includes("owner") };
}

/** GET: active freezes across the workspace's environments. Members can read. */
export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const rows = await prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: MAX_FREEZE_ENVIRONMENTS, select: { id: true, name: true, tier: true, changeWindowRuleJson: true } }) as unknown as Array<{ id: string; name: string; tier: string; changeWindowRuleJson: unknown }>;
    const { freezes, unreadable } = activeFreezes(rows, new Date());
    return NextResponse.json({ ok: true, data: { canEdit: ctx.isAdmin, environments: rows.map((r) => ({ id: r.id, name: r.name, tier: r.tier })), freezes, unreadable, calendar: upcomingFreezes(rows, new Date(), 90), maxHours: ctx.isOwner ? MAX_OWNER_FREEZE_HOURS : MAX_FREEZE_HOURS } }, { headers: noStore });
  } catch {
    return fail("freezes_unavailable", 503);
  }
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), scope: z.enum(["production", "all", "selector"]), hours: z.number().int().min(1).max(MAX_OWNER_FREEZE_HOURS), reason: z.string().trim().min(3).max(200), selector: z.string().trim().max(200).optional(), startsAt: z.string().datetime({ offset: true }).optional() }).strict(),
  z.object({ action: z.literal("end"), reason: z.string().trim().min(1).max(200), why: z.string().max(4_000) }).strict(),
]);

/**
 * POST { action: "start", scope, hours, reason } freezes production (tier prod) or every environment from
 * now for the given hours; POST { action: "end", reason, why } ends active freezes with exactly that reason.
 * `why` is a fresh justification: at least 10 characters and not the freeze's own reason, the same rule
 * as the desktop app (lib/releaseops/freezeEndJustification).
 * Owners and admins only.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("invalid_payload", 400);
  const body = parsed.data;
  let startsAt: Date | undefined;
  let endedBecause: string | undefined;
  if (body.action === "end") {
    const justification = checkFreezeEndJustification(body.why, body.reason);
    if (!justification.ok) return fail(justification.error, 400, { detail: justification.message });
    endedBecause = justification.why;
  }
  if (body.action === "start") {
    // Admins freeze for up to two weeks; a longer freeze, such as a whole peak season, needs an owner.
    if (body.hours > MAX_FREEZE_HOURS && !ctx.isOwner) return fail("owner_required_for_long_freeze", 403);
    if (body.scope === "selector" && (!body.selector || !parseSelector(body.selector).ok)) return fail("selector_invalid", 400);
    if (body.startsAt) {
      startsAt = new Date(body.startsAt);
      const lead = startsAt.getTime() - Date.now();
      if (lead < -5 * 60_000 || lead > MAX_FREEZE_LEAD_DAYS * 86_400_000) return fail("starts_at_invalid", 400, { detail: `Start now or up to ${MAX_FREEZE_LEAD_DAYS} days ahead.` });
    }
  }
  try {
    // An admin can end a short (incident) freeze; ending a longer one, like a peak-season freeze, needs an owner.
    const out = await applyDeploymentFreeze(ctx.organizationId, body.action === "end" ? { action: "end", reason: body.reason, longFreezeEndAllowed: ctx.isOwner } : { ...body, startsAt });
    if (!out.ok) return fail(out.error, out.error === "owner_required_to_end_long_freeze" ? 403 : 409, { ...(out.skipped ? { skipped: out.skipped } : {}), ...(out.error === "too_many_environments" ? { detail: "This workspace has more environments than one freeze can cover. Contact support." } : {}) });
    try {
      await auditRecord({ organizationId: ctx.organizationId as OrganizationId, actorUserId: ctx.userId as UserId, action: "governance.update", outcome: "success", entityRef: "deployment_freeze", correlationId: randomUUID() as CorrelationId, detail: { kind: body.action === "start" ? "deployment_freeze.start" : "deployment_freeze.end", reason: body.reason, environments: out.environments, ...(endedBecause ? { endedBecause } : {}), ...(body.action === "start" ? { hours: body.hours, scope: body.scope, selector: body.selector ?? null, startsAt: out.startsAt ?? null } : {}) } });
    } catch { /* best-effort */ }
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: body.action === "start" ? "environment.freeze" : "environment.freeze_end", subjectKind: "environment", subjectId: `freeze:${randomUUID()}`, summary: body.action === "start" ? `Froze ${out.environments.join(", ")}${out.startsAt && startsAt ? ` from ${out.startsAt}` : ""} until ${out.endsAt}: ${body.reason}` : `Ended freeze "${body.reason}" on ${out.environments.join(", ")} early: ${endedBecause}`, actorUserId: ctx.userId, detailJson: { source: "cockpit", reason: body.reason, environments: out.environments, ...(endedBecause ? { endedBecause } : {}), ...(body.action === "start" ? { scope: body.scope, selector: body.selector ?? null, hours: body.hours, startsAt: out.startsAt ?? null, endsAt: out.endsAt } : {}) } });
    return NextResponse.json({ ok: true, data: { environments: out.environments, skipped: out.skipped, startsAt: out.startsAt ?? null, endsAt: out.endsAt } }, { headers: noStore });
  } catch {
    return fail("freezes_unavailable", 503);
  }
}
