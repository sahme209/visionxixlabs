/**
 * POST /api/control/api-keys/{id}/rotate — a workspace owner/admin replaces one of this workspace's keys.
 * Body { overlapHours: 0 | 24 | 168, scopes? } (scopes may only narrow). The replacement keeps the name, permissions (unless narrowed), environment and IP
 * ranges and lasts as long as the original was given; its secret is returned once.
 */
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { rotateApiKey } from "@/lib/security/apiKeyRotationServer";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" } as const;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId || !c.email) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401 });
  const organizationId = String(c.organizationId);
  if (!await authorizedForOrganization(String(c.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null) as { overlapHours?: unknown; scopes?: unknown } | null;
  try {
    const r = await rotateApiKey({ organizationId, apiKeyId: id, overlapHours: body?.overlapHours, scopes: body?.scopes, actorUserId: String(c.sessionUserId), actorEmail: c.email, surface: "cockpit" });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
    return NextResponse.json({ ok: true, apiKey: r.apiKey, oldKeyEndsAt: r.oldKeyEndsAt }, { status: 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "api_keys_unavailable" }, { status: 503, headers: noStore });
  }
}
