/**
 * POST /api/desktop/api-keys/{id}/rotate — an owner or admin replaces one of this workspace's keys from the
 * desktop app (Settings → API keys). Same rules as the cockpit; the new secret is returned once.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { rotateApiKey } from "@/lib/security/apiKeyRotationServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "POST /api/desktop/api-keys/[id]/rotate", allowApiKey: false, requireWorkspaceAdmin: true });
  if (!principal) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, headers: noStore });
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null) as { overlapHours?: unknown; scopes?: unknown } | null;
  try {
    const user = await prisma.user.findFirst({ where: { id: principal.userId }, select: { email: true } });
    if (!user?.email) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, headers: noStore });
    const r = await rotateApiKey({ organizationId: principal.organizationId, apiKeyId: id, overlapHours: body?.overlapHours, scopes: body?.scopes, actorUserId: principal.userId, actorEmail: user.email, surface: "desktop" });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
    return NextResponse.json({ ok: true, data: { apiKey: r.apiKey, oldKeyEndsAt: r.oldKeyEndsAt } }, { status: 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "api_keys_unavailable" }, { status: 503, headers: noStore });
  }
}
