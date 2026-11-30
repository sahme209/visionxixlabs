/**
 * POST /api/webhooks/incidents/{provider}/{endpointId}
 *
 * A workspace's own incident webhook. The endpoint id names the workspace; the delivery must be
 * signed with that endpoint's secret. A valid P1 then runs the workspace's opt-in incident
 * auto-freeze. Unknown, revoked or wrongly signed deliveries get the same 401.
 */
import { NextResponse, type NextRequest } from "next/server";
import { receiveSignedIncident } from "@/lib/incidents/incidentWebhookReceiver";
import { isIncidentWebhookProvider, markIncidentWebhookReceived, resolveIncidentWebhook } from "@/lib/incidents/workspaceIncidentWebhook";
import { applyIncidentAutoFreeze } from "@/lib/releaseops/incidentAutoFreezeStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const refused = () => NextResponse.json({ ok: false, error: "webhook_rejected" }, { status: 401 });

export async function POST(req: NextRequest, ctx: { params: Promise<{ provider: string; endpointId: string }> }) {
  const { provider, endpointId } = await ctx.params;
  if (!isIncidentWebhookProvider(provider)) return refused();
  const endpoint = await resolveIncidentWebhook(endpointId, provider).catch(() => null);
  if (!endpoint) return refused();
  const rawBody = await req.text();
  const signatureHeader = req.headers.get("x-pagerduty-signature") ?? req.headers.get("x-opsgenie-signature") ?? req.headers.get("x-signature");
  const result = await receiveSignedIncident({ tenantId: endpoint.organizationId, provider, secret: endpoint.secret, rawBody, signatureHeader });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.reason ?? "webhook_rejected" }, { status: result.status === 401 ? 401 : result.status });
  await markIncidentWebhookReceived(endpointId);
  const autoFreeze = result.records.length
    ? await applyIncidentAutoFreeze(endpoint.organizationId, result.records.map((r) => ({ provider: r.provider, externalId: r.externalId, title: r.title, severity: r.severity, status: r.status })))
    : [];
  return NextResponse.json({ ok: true, enqueued: result.enqueued, autoFreeze }, { status: result.status === 202 ? 202 : 200 });
}
