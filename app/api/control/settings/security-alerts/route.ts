import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { alertActorLabel, alertActors, securityAlerts } from "@/lib/security/securityAlertServer";
import { alertReviewSummary } from "@/lib/security/alertReview";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never manages alert settings. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/**
 * GET the last 30 days of security alerts (owners and admins) and whether alert emails are on.
 * PUT { emailEnabled } switches the emails; owners only. The alerts are listed either way.
 * POST { alertId, outcome, note } records what an owner or admin found when they checked an alert
 * (lib/security/alertReview.ts). Each alert carries its latest check; an unreadable list of checks is
 * `reviewsKnown: false`, never shown as unchecked.
 */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const role = membershipRole(c.roles);
  if (role !== "owner" && role !== "admin") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const organizationId = String(c.organizationId);
  try {
    const [alerts, emailEnabled] = await Promise.all([securityAlerts.list(organizationId), securityAlerts.emailEnabled(organizationId)]);
    const reviews = await securityAlerts.reviews(organizationId, alerts.map((a) => a.id)).catch(() => null);
    const emails = await alertActors([...alerts.map((a) => a.actorUserId), ...[...(reviews?.values() ?? [])].map((r) => r.byUserId)]);
    const you = c.userId ? String(c.userId) : null;
    // Unknown counts as "others exist": the server refuses a check of your own change unless you are the only owner or admin.
    const others = you ? await securityAlerts.otherAdmins(organizationId, you).catch(() => 1) : 1;
    const rows = alerts.map((a) => {
      const r = reviews?.get(a.id) ?? null;
      return {
        id: a.id, kind: a.kind, severity: a.severity, title: a.title, summary: a.summary, who: alertActorLabel(a.actorUserId, emails), occurredAt: a.occurredAt, notified: Boolean(a.notifiedAt),
        ownBlocked: Boolean(you && a.actorUserId === you && others > 0),
        review: r ? { outcome: r.outcome, note: r.note, by: r.byUserId === you ? "you" : alertActorLabel(r.byUserId, emails), at: r.at, soleAdmin: Boolean(r.soleAdmin) } : null,
      };
    });
    const summary = reviews ? alertReviewSummary(rows.map((a) => ({ severity: a.severity, occurredAt: a.occurredAt, review: reviews.get(a.id) ?? null })), new Date()) : null;
    return NextResponse.json({ ok: true, data: { emailEnabled, canEdit: role === "owner", reviewsKnown: Boolean(reviews), summary: summary?.line ?? null, alerts: rows } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "security_alerts_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { emailEnabled?: unknown } | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  try {
    const r = await securityAlerts.setEmailEnabled(String(c.organizationId), String(c.userId), membershipRole(c.roles) === "owner", body.emailEnabled);
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
    return NextResponse.json({ ok: true, data: { emailEnabled: r.emailEnabled } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "security_alerts_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const role = membershipRole(c.roles);
  if (role !== "owner" && role !== "admin") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { alertId?: unknown; outcome?: unknown; note?: unknown } | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  try {
    const r = await securityAlerts.review(String(c.organizationId), String(c.userId), { alertId: body.alertId, outcome: body.outcome, note: body.note });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
    return NextResponse.json({ ok: true, data: { review: { outcome: r.review.outcome, note: r.review.note, by: "you", at: r.review.at, soleAdmin: Boolean(r.review.soleAdmin) } } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "security_alerts_unavailable" }, { status: 503, headers: noStore });
  }
}
