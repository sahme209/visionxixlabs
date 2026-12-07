/**
 * PUT { environmentId, rule: { provider: "v19" | "jira" | "servicenow", keyPattern? } | null }
 * Require (or stop requiring) an approved change ticket for every deploy to one environment.
 * Owners and admins may add or tighten a rule; only owners may remove, switch or loosen one. Audited with before and after.
 */
import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@/lib/prismaClient";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { parseChangeTicketRule, ticketRuleTightens } from "@/lib/releaseops/changeTickets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  const isOwner = c.roles.includes("owner");
  if (!isOwner && !c.roles.includes("admin")) return fail("workspace_admin_required", 403);
  const body = await request.json().catch(() => null) as { environmentId?: unknown; rule?: unknown } | null;
  if (typeof body?.environmentId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.environmentId) || !body || !("rule" in body)) return fail("invalid_payload", 400);
  const rule = parseChangeTicketRule(body.rule);
  if (rule === "unreadable") return fail("change_ticket_rule_invalid", 400);
  const organizationId = String(c.organizationId);
  try {
    const env = await prisma.environment.findFirst({ where: { id: body.environmentId, organizationId }, select: { id: true, name: true, changeTicketRule: true, updatedAt: true } });
    if (!env) return fail("environment_not_found", 404);
    const before = parseChangeTicketRule(env.changeTicketRule);
    if (!isOwner && !ticketRuleTightens(before === "unreadable" ? null : before, rule)) return fail("workspace_owner_required_to_remove", 403);
    const r = await prisma.environment.updateMany({ where: { id: env.id, organizationId, updatedAt: env.updatedAt }, data: { changeTicketRule: rule === null ? Prisma.DbNull : (rule as unknown as Prisma.InputJsonValue) } });
    if (r.count !== 1) return fail("environment_changed", 409);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.update", subjectKind: "environment", subjectId: env.id, summary: rule ? `Deploys to ${env.name} now need an approved ${rule.provider === "jira" ? "Jira" : rule.provider === "v19" ? "V19" : "ServiceNow"} change ticket` : `Deploys to ${env.name} no longer need a change ticket`, actorUserId: String(c.userId), detailJson: { changeTicketRule: { before: env.changeTicketRule ?? null, after: rule } } }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: { rule } }, { headers: noStore });
  } catch {
    return fail("environments_unavailable", 503);
  }
}
