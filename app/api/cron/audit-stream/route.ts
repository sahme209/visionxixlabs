/**
 * GET/POST /api/cron/audit-stream (every five minutes). Pushes each workspace's new audit events to its
 * audit streams (Splunk HEC, Datadog Logs, HTTPS). Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { deliverAuditStreams } from "@/lib/audit/auditStreamDeliver";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = (req: NextRequest) => handle(req);
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${env.cronSecret}`) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  try {
    const r = await deliverAuditStreams();
    return NextResponse.json({ ok: true, ...r, ranAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false, reason: "audit_streams_unavailable" }, { status: 503 });
  }
}
