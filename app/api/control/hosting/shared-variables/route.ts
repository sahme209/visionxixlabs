/**
 * GET  /api/control/hosting/shared-variables   The workspace's shared variables, the apps each is linked to, and the
 *                                               apps and environments to choose from (any member).
 * POST /api/control/hosting/shared-variables   (owners and admins)
 *   save    { id?, updatedAt?, key, value, scope: "*" | "<environmentId>" | "preview", appIds: [...], plain? }
 *   remove  { id }
 * Shared variables are plain text; a credential-looking one is refused (`looks_like_secret`) unless plain: true.
 * Changes apply to each linked app from its next deploy. Audited by name, never the value.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { removeSharedVariable, saveSharedVariable, sharedVariablesView } from "@/lib/hosting/hostingSharedVariablesStore";
import { SHARED_VARIABLE_STATUS } from "@/lib/hosting/hostingSharedVariables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { ...(await sharedVariablesView(ctx.organizationId)), canEdit: ctx.isAdmin } }, { headers: noStore });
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
  if (text.length > 64 * 1024) return fail("payload_too_large", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return fail("invalid_payload", 400); }
  try {
    if (body.action === "save") {
      const r = await saveSharedVariable(ctx.organizationId, { userId: ctx.userId }, body);
      if (!r.ok) return fail(r.error, SHARED_VARIABLE_STATUS[r.error] ?? 422);
      return NextResponse.json({ ok: true, data: { variable: r.variable, created: r.created, message: r.message } }, { headers: noStore });
    }
    if (body.action === "remove") {
      if (typeof body.id !== "string") return fail("shared_variable_not_found", 404);
      const r = await removeSharedVariable(ctx.organizationId, { userId: ctx.userId }, { id: body.id });
      if (!r.ok) return fail(r.error, 404);
      return NextResponse.json({ ok: true, data: { message: r.message } }, { headers: noStore });
    }
    return fail("unknown_action", 400);
  } catch {
    return fail("hosting_unavailable", 503);
  }
}
