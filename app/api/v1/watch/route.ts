/**
 * V19 Watch from code (scripts, CI, Terraform-style tooling, the vxl CLI and the SDKs).
 *
 * GET  /api/v1/watch   services with their release verdict, checks, history, status pages, page incidents and
 *                      heartbeats (never a heartbeat address or an alert destination). Scope `watch:read`.
 * POST /api/v1/watch   { action, ...fields } as the key's owner, who must still be a member allowed to apply changes.
 *                      Scope `watch:manage`. Same actions and rules as cockpit Watch:
 *   save_service, delete_service, save_check, delete_check, save_heartbeat (address returned once),
 *   rotate_heartbeat, delete_heartbeat, save_status_page, delete_status_page, post_incident, update_incident,
 *   mute_service, run_check.
 *   Not here on purpose: alert destinations (secret URLs), a rollback by hand, and switching a service to automatic
 *   rollback (it acts as a person with deploy rights; do that in the cockpit).
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { deleteCheck, deleteService, deleteStatusPage, runCheckNow, saveCheck, saveService, saveStatusPage, watchOverview } from "@/lib/watch/watchStore";
import { probe } from "@/lib/watch/watchProbe";
import { muteService } from "@/lib/watch/watchOutageStore";
import { postIncident, readPageIncidents, updateIncident } from "@/lib/watch/watchPageIncidentStore";
import { deleteHeartbeat, readHeartbeats, rotateHeartbeat, saveHeartbeat } from "@/lib/watch/watchHeartbeatStore";
import { watchApiStatus } from "@/lib/watch/watchApi";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "watch:read", "GET /api/v1/watch");
  if (auth instanceof NextResponse) return auth;
  const organizationId = String(auth.organizationId);
  try {
    return NextResponse.json({ ok: true, data: { ...(await watchOverview(organizationId)), pageIncidents: await readPageIncidents(organizationId), heartbeats: await readHeartbeats(organizationId) } }, { headers: noStore });
  } catch {
    return fail("watch_unavailable", 503);
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "watch:manage", "POST /api/v1/watch");
  if (auth instanceof NextResponse) return auth;
  const organizationId = String(auth.organizationId);
  const owner = await resolveApiKeyOwner(organizationId, String(auth.apiKeyId));
  if (owner === undefined) return fail("api_key_owner_unavailable", 503);
  if (!owner) return fail("api_key_owner_not_member", 403);
  if (!hasPermission(owner.role as OrgRole, "actions:apply")) return fail("forbidden_role", 403);
  const parsed = await readJson(req, 64 * 1024);
  if (parsed instanceof NextResponse) return parsed;
  const body = parsed.value as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("invalid_payload", 400);
  const ctx = { organizationId, userId: owner.userId };
  const done = (r: { ok: true } & Record<string, unknown> | { ok: false; error: string }) => (r.ok ? NextResponse.json(r, { headers: noStore }) : fail(r.error, watchApiStatus(r.error)));
  const removed = (yes: boolean) => (yes ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404));
  try {
    switch (body.action) {
      case "save_service": {
        if (body.rollbackMode === "rollback") return fail("rollback_mode_in_cockpit", 400);
        return done(await saveService({ ...ctx, canDeploy: false }, str(body.id) || null, body));
      }
      case "delete_service": return removed(await deleteService(ctx, str(body.id)));
      case "save_check": return done(await saveCheck(ctx, str(body.serviceId), str(body.id) || null, body));
      case "delete_check": return removed(await deleteCheck(ctx, str(body.serviceId), str(body.id)));
      case "save_heartbeat": return done(await saveHeartbeat(ctx, str(body.serviceId), str(body.id) || null, body));
      case "rotate_heartbeat": return done(await rotateHeartbeat(ctx, str(body.id)));
      case "delete_heartbeat": return removed(await deleteHeartbeat(ctx, str(body.id)));
      case "save_status_page": return done(await saveStatusPage(ctx, str(body.id) || null, body));
      case "delete_status_page": return removed(await deleteStatusPage(ctx, str(body.id)));
      case "post_incident": return done(await postIncident(ctx, str(body.pageId), body));
      case "update_incident": return done(await updateIncident(ctx, str(body.id), body));
      case "mute_service": return done(await muteService(ctx, str(body.serviceId), Number(body.minutes)));
      case "run_check": {
        const r = await runCheckNow(ctx, str(body.id), probe);
        return r.ok ? NextResponse.json(r, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 429);
      }
      default: return fail("invalid_action", 400);
    }
  } catch {
    return fail("watch_unavailable", 503);
  }
}
