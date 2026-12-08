/**
 * GET/POST /api/cron/audit-stream (every five minutes). Pushes each workspace's new audit events to its
 * audit streams (Splunk HEC, Datadog Logs, HTTPS). The same run raises security alerts for sensitive
 * changes and emails owners and admins (lib/security/securityAlertService.ts); the two jobs are
 * independent, so one failing never stops the other. Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { deliverAuditStreams } from "@/lib/audit/auditStreamDeliver";
import { securityAlerts } from "@/lib/security/securityAlertServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = withEngineRun("/api/cron/audit-stream", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  const [streams, alerts] = await Promise.all([
    deliverAuditStreams().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
    securityAlerts.run().then((r) => ({ ok: true as const, r }), () => ({ ok: false as const })),
  ]);
  const body = { ...(streams.ok ? streams.r : {}), securityAlerts: alerts.ok ? alerts.r : "unavailable", ranAt: new Date().toISOString() };
  if (!streams.ok) return NextResponse.json({ ok: false, reason: "audit_streams_unavailable", ...body }, { status: 503 });
  return NextResponse.json({ ok: alerts.ok, ...body }, { status: alerts.ok ? 200 : 503 });
}
