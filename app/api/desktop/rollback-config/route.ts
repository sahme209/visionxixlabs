/**
 * GET  /api/desktop/rollback-config?executionId=…   What rolling back to that deployment won't undo: the V19
 *                                                    secrets rotated and the V19 flags changed since it went live.
 * POST /api/desktop/rollback-config  { action: "restore", executionId, items: [id, …] }
 *      Files the ordinary governed requests to put the picked secrets and flags back (secrets: owners and admins;
 *      flags: owners, admins and operators; both need a session that can deploy). Approvals still apply.
 * Desktop sessions only. Rules in lib/rollbackConfig/rollbackConfigKernel.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { canChangeFlags } from "@/lib/flags/v19/flagsHttp";
import { readRollbackConfig, requestRestores } from "@/lib/rollbackConfig/rollbackConfigStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/rollback-config", allowApiKey: false });
  if (!p || !p.role) return fail("desktop_session_required", 401);
  const executionId = request.nextUrl.searchParams.get("executionId") ?? "";
  if (!ID_RE.test(executionId)) return fail("invalid_execution", 400);
  try {
    const r = await readRollbackConfig(String(p.organizationId), executionId, { migrations: true });
    if (!r.ok) return fail(r.error, 404);
    const canDeploy = p.capabilities.includes("deploy:execute");
    return NextResponse.json({ ok: true, data: { report: r.report, canRestoreSecrets: canDeploy && isWorkspaceAdminRole(p.role), canRestoreFlags: canDeploy && canChangeFlags([p.role]) } }, { headers: noStore });
  } catch {
    return fail("rollback_config_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", requireWorkspaceMembership: true, route: "POST /api/desktop/rollback-config", allowApiKey: false });
  if (!p || !p.role) return fail("desktop_session_required", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.action !== "restore" || typeof body.executionId !== "string" || !ID_RE.test(body.executionId) || !Array.isArray(body.items) || body.items.length > 50) return fail("invalid_payload", 400);
  try {
    const r = await requestRestores({ organizationId: String(p.organizationId), userId: String(p.userId), canManageSecrets: isWorkspaceAdminRole(p.role), canChangeFlags: canChangeFlags([p.role]) }, body.executionId, body.items);
    if (!r.ok) return fail(r.error, r.error === "execution_not_found" ? 404 : 409);
    return NextResponse.json({ ok: true, data: { outcomes: r.outcomes } }, { headers: noStore });
  } catch {
    return fail("rollback_config_unavailable", 503);
  }
}
