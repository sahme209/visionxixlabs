import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory, newCorrelationId } from "@/lib/domain/ids";
import { createIncidentWebhook, isIncidentWebhookProvider, listIncidentWebhooks, revokeIncidentWebhook, setIncidentWebhookSecret } from "@/lib/incidents/workspaceIncidentWebhook";
import { publicUrl } from "@/lib/http/publicUrl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

async function admin() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return "forbidden" as const;
  return { organizationId: String(c.organizationId), userId: String(c.userId) };
}

/** Incident webhooks for this workspace: list (admins), create, revoke. Secrets are shown only on create. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const who = await admin();
  if (!who) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (who === "forbidden") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  try {
    const endpoints = (await listIncidentWebhooks(who.organizationId)).map((e) => ({ ...e, url: publicUrl(`/api/webhooks/incidents/${e.provider}/${e.id}`, request).toString() }));
    return NextResponse.json({ ok: true, data: { endpoints } }, { headers: noStore });
  } catch { return NextResponse.json({ ok: false, error: "incident_webhooks_unavailable" }, { status: 503, headers: noStore }); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const who = await admin();
  if (!who) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (who === "forbidden") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { provider?: unknown; secret?: unknown } | null;
  if (!isIncidentWebhookProvider(body?.provider)) return NextResponse.json({ ok: false, error: "provider_invalid" }, { status: 400, headers: noStore });
  if (body?.secret !== undefined && (typeof body.secret !== "string" || body.secret.trim().length < 16 || body.secret.length > 256)) return NextResponse.json({ ok: false, error: "secret_invalid" }, { status: 400, headers: noStore });
  try {
    const existing = await listIncidentWebhooks(who.organizationId);
    if (existing.length >= 10) return NextResponse.json({ ok: false, error: "too_many_endpoints" }, { status: 409, headers: noStore });
    const created = await createIncidentWebhook({ organizationId: who.organizationId, provider: body.provider, secret: typeof body?.secret === "string" ? body.secret : undefined, actorId: who.userId });
    await recordAudit({ organizationId: idFactory.organization(who.organizationId), actorUserId: idFactory.user(who.userId), actorKind: "user", action: "governance.update", outcome: "success", entityRef: `incident_webhook:${created.id}`, correlationId: newCorrelationId(), source: "live", detail: { kind: "incident_webhook_created", provider: created.provider } }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: { id: created.id, provider: created.provider, url: publicUrl(`/api/webhooks/incidents/${created.provider}/${created.id}`, request).toString(), secret: created.generated ? created.secret : null } }, { headers: noStore });
  } catch { return NextResponse.json({ ok: false, error: "incident_webhooks_unavailable" }, { status: 503, headers: noStore }); }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const who = await admin();
  if (!who) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (who === "forbidden") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const id = request.nextUrl.searchParams.get("id") ?? "";
  try {
    if (!await revokeIncidentWebhook(who.organizationId, id)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
    await recordAudit({ organizationId: idFactory.organization(who.organizationId), actorUserId: idFactory.user(who.userId), actorKind: "user", action: "governance.update", outcome: "success", entityRef: `incident_webhook:${id}`, correlationId: newCorrelationId(), source: "live", detail: { kind: "incident_webhook_revoked" } }).catch(() => undefined);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch { return NextResponse.json({ ok: false, error: "incident_webhooks_unavailable" }, { status: 503, headers: noStore }); }
}

/** PATCH { id, secret }: paste the signing secret your incident tool created for this endpoint. */
export async function PATCH(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const who = await admin();
  if (!who) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (who === "forbidden") return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { id?: unknown; secret?: unknown } | null;
  if (typeof body?.id !== "string" || typeof body.secret !== "string" || body.secret.trim().length < 16 || body.secret.length > 256) return NextResponse.json({ ok: false, error: "secret_invalid" }, { status: 400, headers: noStore });
  try {
    if (!await setIncidentWebhookSecret(who.organizationId, body.id, body.secret)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
    await recordAudit({ organizationId: idFactory.organization(who.organizationId), actorUserId: idFactory.user(who.userId), actorKind: "user", action: "governance.update", outcome: "success", entityRef: `incident_webhook:${body.id}`, correlationId: newCorrelationId(), source: "live", detail: { kind: "incident_webhook_secret_set" } }).catch(() => undefined);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch { return NextResponse.json({ ok: false, error: "incident_webhooks_unavailable" }, { status: 503, headers: noStore }); }
}
