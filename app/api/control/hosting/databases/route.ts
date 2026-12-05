/**
 * GET  /api/control/hosting/databases   The workspace's one-click databases (never their passwords).
 * POST /api/control/hosting/databases   { action, ... }   (owners and admins)
 *   create   { name, kind: postgres|redis, serverId, environmentId?, appIds?, envVar?, backupsEnabled?, backupHourUtc?, backupKeep? }
 *   update   { id, appIds?, environmentId?, envVar?, backupsEnabled?, backupHourUtc?, backupKeep?, name? }
 *   backup   { id }                 back up now
 *   restore  { id, file }           replace the data with a backup
 *   reveal   { id }                 the full connection URL (audited)
 *   delete   { id, confirmName }    removes the container, its data and its backups on the server
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { createDatabase, listDatabases, removeDatabase, requestBackup, requestRestore, revealDatabaseUrl, updateDatabase } from "@/lib/hosting/hostingDatabasesStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const STATUS: Record<string, number> = { database_not_found: 404, server_not_found: 404, backup_not_found: 404, too_many_databases: 409, database_not_running: 409, restore_in_progress: 409, confirm_name_mismatch: 422, encryption_unavailable: 503 };

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { databases: await listDatabases(ctx.organizationId), canEdit: ctx.isAdmin } }, { headers: noStore });
  } catch {
    return fail("hosting_unavailable", 503);
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const text = await request.text();
  if (text.length > 32 * 1024) return fail("payload_too_large", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return fail("invalid_payload", 400); }
  try {
    let result: { ok: true; id?: string; url?: string } | { ok: false; error: string };
    switch (body.action) {
      case "create": result = await createDatabase(ctx, body); break;
      case "update": result = await updateDatabase(ctx, body); break;
      case "backup": result = await requestBackup(ctx, body.id); break;
      case "restore": result = await requestRestore(ctx, body.id, body.file); break;
      case "reveal": result = await revealDatabaseUrl(ctx, body.id); break;
      case "delete": result = await removeDatabase(ctx, body.id, body.confirmName); break;
      default: return fail("invalid_action", 400);
    }
    if (!result.ok) return fail(result.error, STATUS[result.error] ?? 422);
    return NextResponse.json({ ok: true, data: { ...(result.id ? { id: result.id } : {}), ...(result.url ? { url: result.url } : {}) } }, { headers: noStore });
  } catch {
    return fail("hosting_unavailable", 503);
  }
}
