import { NextResponse, type NextRequest } from "next/server";
import { publicUrl } from "@/lib/http/publicUrl";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { ALL_ENVIRONMENTS, MAX_EMAIL_SUBSCRIPTIONS_PER_USER, parseEmailEvents } from "@/lib/releaseops/releaseEmailNotifications";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST (form) — the signed-in member's own release email subscriptions. Any member can manage their
 * own; nobody can subscribe someone else. Fields: action=save, environmentId ("" = every environment),
 * events (repeatable: deploy_succeeded, deploy_failed, approval_requested) — or action=remove, environmentId.
 * Saving with no events removes the subscription. Redirects back to Services.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("email", result);
    url.hash = "email-notifications";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const environmentId = typeof form.get("environmentId") === "string" ? String(form.get("environmentId")).trim() : "";
  if (environmentId !== ALL_ENVIRONMENTS && !/^[A-Za-z0-9_-]{1,60}$/.test(environmentId)) return back("invalid");
  const events = form.get("action") === "remove" ? [] : parseEmailEvents(form.getAll("events"));
  try {
    if (environmentId !== ALL_ENVIRONMENTS) {
      const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true } });
      if (!env) return back("not_found");
    }
    const where = { organizationId_userId_environmentId: { organizationId, userId, environmentId } };
    if (!events.length) {
      await prisma.releaseEmailSubscription.deleteMany({ where: { organizationId, userId, environmentId } });
    } else {
      const existing = await prisma.releaseEmailSubscription.findUnique({ where, select: { id: true } });
      if (!existing && await prisma.releaseEmailSubscription.count({ where: { organizationId, userId } }) >= MAX_EMAIL_SUBSCRIPTIONS_PER_USER) return back("limit");
      await prisma.releaseEmailSubscription.upsert({ where, create: { organizationId, userId, environmentId, events }, update: { events } });
    }
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, kind: "release.email_subscription_changed", subjectKind: "user", subjectId: userId, outcome: "ok", actorUserId: userId,
      summary: events.length ? `Subscribed to release emails (${events.join(", ")}) for ${environmentId ? `environment ${environmentId}` : "every environment"}` : `Stopped release emails for ${environmentId ? `environment ${environmentId}` : "every environment"}`,
      detailJson: { environmentId, events },
    }).catch(() => undefined);
    return back(events.length ? "saved" : "removed");
  } catch {
    return back("unavailable");
  }
}
