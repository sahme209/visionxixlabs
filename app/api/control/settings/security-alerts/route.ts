import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { alertActorLabel, alertActors, securityAlerts } from "@/lib/security/securityAlertServer";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never manages alert settings. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/**
 * GET the last 30 days of security alerts (owners and admins) and whether alert emails are on.
 * PUT { emailEnabled } switches the emails; owners only. The alerts are listed either way.
 */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const role = membershipRole(c.roles);
  if (role !== "owner" && role !== "admin") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const organizationId = String(c.organizationId);
  try {
    const [alerts, emailEnabled] = await Promise.all([securityAlerts.list(organizationId), securityAlerts.emailEnabled(organizationId)]);
    const emails = await alertActors(alerts.map((a) => a.actorUserId));
    return NextResponse.json({ ok: true, data: {
      emailEnabled, canEdit: role === "owner",
      alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, title: a.title, summary: a.summary, who: alertActorLabel(a.actorUserId, emails), occurredAt: a.occurredAt, notified: Boolean(a.notifiedAt) })),
    } }, { headers: noStore });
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
