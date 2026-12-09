/**
 * GET  /api/control/rollback-config?executionId=…   What rolling back to that deployment won't undo: the V19
 *                                                    secrets rotated and the V19 flags changed since it went live.
 *                                                    Any member of the workspace.
 * POST /api/control/rollback-config  { action: "restore", executionId, items: [id, …] }   (same origin)
 *      Files the ordinary governed requests to put the picked secrets and flags back (secrets: owners and admins;
 *      flags: owners, admins and operators; both need a role that can deploy). Approvals still apply.
 * The cockpit twin of /api/desktop/rollback-config. Rules in lib/rollbackConfig/rollbackConfigKernel.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { canChangeFlags } from "@/lib/flags/v19/flagsHttp";
import { resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { readRollbackConfig, requestRestores } from "@/lib/rollbackConfig/rollbackConfigStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), roles: c.roles };
}

/** Restoring needs a person who can deploy now (custom role restrictions included), then the role rule per kind. */
async function restoreRights(ctx: { organizationId: string; userId: string; roles: string[] }) {
  const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
  const canDeploy = actor.ok;
  return {
    actor,
    secrets: canDeploy && ctx.roles.some((r) => r === "owner" || r === "admin"),
    flags: canDeploy && canChangeFlags(ctx.roles),
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const executionId = request.nextUrl.searchParams.get("executionId") ?? "";
  if (!ID_RE.test(executionId)) return fail("invalid_execution", 400);
  try {
    const r = await readRollbackConfig(ctx.organizationId, executionId, { migrations: true });
    if (!r.ok) return fail(r.error, 404);
    const rights = await restoreRights(ctx);
    return NextResponse.json({ ok: true, data: { report: r.report, canRestoreSecrets: rights.secrets, canRestoreFlags: rights.flags } }, { headers: noStore });
  } catch {
    return fail("rollback_config_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.action !== "restore" || typeof body.executionId !== "string" || !ID_RE.test(body.executionId) || !Array.isArray(body.items) || body.items.length > 50) return fail("invalid_payload", 400);
  try {
    const rights = await restoreRights(ctx);
    if (!rights.actor.ok) return fail(rights.actor.error, rights.actor.status);
    const r = await requestRestores({ organizationId: ctx.organizationId, userId: ctx.userId, canManageSecrets: rights.secrets, canChangeFlags: rights.flags }, body.executionId, body.items);
    if (!r.ok) return fail(r.error, r.error === "execution_not_found" ? 404 : 409);
    return NextResponse.json({ ok: true, data: { outcomes: r.outcomes } }, { headers: noStore });
  } catch {
    return fail("rollback_config_unavailable", 503);
  }
}
