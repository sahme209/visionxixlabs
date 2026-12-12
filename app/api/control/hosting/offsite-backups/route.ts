/**
 * GET  /api/control/hosting/offsite-backups   Where backups are copied off the servers, and the latest copies (any member).
 * POST /api/control/hosting/offsite-backups   (owners and admins)
 *   save    { region, bucket, prefix?, roleArn }   checks V19 can sign in as the role first (`role_sign_in_failed`)
 *   remove  {}                                     copies already in the bucket stay there
 * V19 holds no AWS key: it assumes the role through its OIDC issuer and gives each server a 15-minute address per file.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readOffsite, removeOffsite, saveOffsite } from "@/lib/hosting/hostingOffsiteStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, detail?: string) => NextResponse.json({ ok: false, error, ...(detail ? { detail } : {}) }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { ...(await readOffsite(ctx.organizationId)), canEdit: ctx.isAdmin } }, { headers: noStore });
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
  if (text.length > 8 * 1024) return fail("payload_too_large", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return fail("invalid_payload", 400); }
  try {
    if (body.action === "save") {
      const r = await saveOffsite(ctx, body);
      if (!r.ok) return fail(r.error, r.error === "role_sign_in_failed" ? 424 : 422, "detail" in r ? r.detail : undefined);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (body.action === "remove") {
      const r = await removeOffsite(ctx);
      if (!r.ok) return fail(r.error, 404);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    return fail("unknown_action", 400);
  } catch {
    return fail("hosting_unavailable", 503);
  }
}
