/**
 * GET  /api/control/watch   V19 Watch for the workspace: services with their release verdict, checks, per-release
 *                           history, actions taken on failing releases and status pages. Any member.
 * POST /api/control/watch   (same origin; roles that may apply changes)
 *   save_service       { id?, name, environmentId, repositoryFullName, hostingAppId?, rollbackMode, windowMinutes }
 *                      rollbackMode "rollback" also needs deploy rights now; it then acts as you, checked again each time.
 *   delete_service     { id }
 *   save_check         { serviceId, id?, name, url, method, expectStatusMin, expectStatusMax, mustContain?, timeoutMs, intervalMinutes, enabled? }
 *   delete_check       { serviceId, id }
 *   save_metric_check  { serviceId, id?, name, provider, query, direction, warnPercent, failPercent, minChange?, enabled? }
 *                      provider prometheus | datadog | aws_cloudwatch, through the workspace's release-signal connection
 *   delete_metric_check { serviceId, id }
 *   add_hosting_checks { serviceId }   (the V19 Hosting server-error and slow-response checks, no setup)
 *   save_heartbeat     { serviceId, id?, name, everyMinutes, graceMinutes, enabled? }  a job pings its address; the address is returned once
 *   rotate_heartbeat   { id }        a new address; the old one stops at once
 *   delete_heartbeat   { id }
 *   save_status_page   { id?, slug, title, serviceIds, published }
 *   delete_status_page { id }
 *   post_incident      { pageId, title, impact: minor|major, serviceIds, state?, message }   posted on the page; subscribers emailed
 *   update_incident    { id, state, message }                            next update; resolved is final
 *   save_alerts        { email, slackUrl?, webhookUrl?, afterFailures }   where outage alerts go (URLs write-only)
 *   test_alert         {}                                                 a test through every destination set
 *   mute_service       { serviceId, minutes: 0|60|240|1440 }              quiet a service's outage alerts for planned work
 *   run_check          { id }        runs one check now (at most every 30 s) and returns its result
 *   roll_back          { serviceId } governed rollback of the live release to the one before, as you
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { deleteCheck, deleteService, deleteStatusPage, rollBackNow, runCheckNow, saveCheck, saveService, saveStatusPage, watchOverview } from "@/lib/watch/watchStore";
import { probe } from "@/lib/watch/watchProbe";
import { muteService, saveAlertSettings, sendTestAlert } from "@/lib/watch/watchOutageStore";
import { postIncident, readPageIncidents, updateIncident } from "@/lib/watch/watchPageIncidentStore";
import { deleteHeartbeat, readHeartbeats, rotateHeartbeat, saveHeartbeat } from "@/lib/watch/watchHeartbeatStore";
import { governedWatchRollback } from "@/lib/watch/watchRollback";
import { addHostingChecks, deleteMetricCheck, saveMetricCheck } from "@/lib/watch/watchMetricsServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A rollback by hand waits for the governed rollback (up to 55 s).
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canApply: c.roles.some((role) => hasPermission(role as OrgRole, "actions:apply")) };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { canManage: ctx.canApply, ...(await watchOverview(ctx.organizationId)), pageIncidents: await readPageIncidents(ctx.organizationId), heartbeats: await readHeartbeats(ctx.organizationId) } }, { headers: noStore });
  } catch {
    return fail("watch_unavailable", 503);
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.canApply) return fail("forbidden_role", 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return fail("invalid_payload", 400);
  const done = (r: { ok: true } & Record<string, unknown> | { ok: false; error: string }) => r.ok ? NextResponse.json(r, { headers: noStore }) : fail(r.error, r.error === "not_found" || r.error.endsWith("_not_found") ? 404 : r.error === "incident_not_saved" || r.error === "incidents_not_installed" || r.error === "heartbeats_not_installed" || r.error === "heartbeat_not_saved" ? 503 : r.error === "changed_meanwhile" || r.error === "already_resolved" || r.error === "slug_taken" || r.error === "too_many" || r.error === "too_many_metrics" || r.error === "too_many_heartbeats" ? 409 : r.error === "rollback_owner_required" ? 403 : 400);
  try {
    switch (body.action) {
      case "save_service": {
        const canDeploy = body.rollbackMode === "rollback" ? (await resolveCockpitDeployActor(ctx.organizationId, ctx.userId)).ok : false;
        return done(await saveService({ ...ctx, canDeploy }, str(body.id) || null, body));
      }
      case "delete_service": return (await deleteService(ctx, str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "save_check": return done(await saveCheck(ctx, str(body.serviceId), str(body.id) || null, body));
      case "delete_check": return (await deleteCheck(ctx, str(body.serviceId), str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "add_hosting_checks": return done(await addHostingChecks(ctx, str(body.serviceId)));
      case "save_metric_check": return done(await saveMetricCheck(ctx, str(body.serviceId), str(body.id) || null, body));
      case "delete_metric_check": return (await deleteMetricCheck(ctx, str(body.serviceId), str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "save_heartbeat": return done(await saveHeartbeat(ctx, str(body.serviceId), str(body.id) || null, body));
      case "rotate_heartbeat": return done(await rotateHeartbeat(ctx, str(body.id)));
      case "delete_heartbeat": return (await deleteHeartbeat(ctx, str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "save_status_page": return done(await saveStatusPage(ctx, str(body.id) || null, body));
      case "delete_status_page": return (await deleteStatusPage(ctx, str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "post_incident": return done(await postIncident(ctx, str(body.pageId), body));
      case "update_incident": return done(await updateIncident(ctx, str(body.id), body));
      case "save_alerts": return done(await saveAlertSettings(ctx, body));
      case "test_alert": return done(await sendTestAlert(ctx));
      case "mute_service": return done(await muteService(ctx, str(body.serviceId), Number(body.minutes)));
      case "run_check": {
        const r = await runCheckNow(ctx, str(body.id), probe);
        return r.ok ? NextResponse.json(r, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 429);
      }
      case "roll_back": {
        const r = await rollBackNow(ctx, str(body.serviceId), governedWatchRollback);
        return r.ok ? NextResponse.json(r, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 409);
      }
      default: return fail("invalid_payload", 400);
    }
  } catch {
    return fail("watch_unavailable", 503);
  }
}
