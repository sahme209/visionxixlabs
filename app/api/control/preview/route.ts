/**
 * /api/control/preview — the preview window's workspace setting (cockpit, Governance → Preview window).
 *
 * GET ?organizationId=  whether the desktop preview window is on, the hosts an admin added, every registered
 *     address with where it comes from, and recent visits (any workspace member).
 * PUT { organizationId, enabled, addedHosts }  owners and admins switch it on or off and set the added hosts.
 *
 * Addresses from V19 Hosting and V19 Watch are registered by those products and are not edited here.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { listPreviewTargets, listPreviewVisits, readPreviewPolicy, savePreviewPolicy } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

async function sessionUserId(): Promise<string | null> {
  const session = await getServerSession(authOptions);
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const userId = await sessionUserId();
  if (!userId) return json({ ok: false, error: "sign_in_required" }, 401);
  const organizationId = req.nextUrl.searchParams.get("organizationId");
  if (!(await authorizedForOrganization(userId, organizationId))) return json({ ok: false, error: "forbidden" }, 403);
  try {
    const policy = await readPreviewPolicy(organizationId!);
    const [targets, visits, canManage] = await Promise.all([listPreviewTargets(organizationId!, policy), listPreviewVisits(organizationId!, userId), authorizedForOrganization(userId, organizationId, true)]);
    return json({ ok: true, data: { policy, targets, visits, canManage } });
  } catch {
    return json({ ok: false, error: "preview_unavailable" }, 503);
  }
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return json({ ok: false, error: "cross_origin_refused" }, 403);
  const userId = await sessionUserId();
  if (!userId) return json({ ok: false, error: "sign_in_required" }, 401);
  const text = await req.text().catch(() => "");
  if (text.length > 16 * 1024) return json({ ok: false, error: "payload_too_large" }, 413);
  let body: Record<string, unknown> = {};
  try { const v = JSON.parse(text); if (v && typeof v === "object" && !Array.isArray(v)) body = v; } catch { /* invalid */ }
  if (!(await authorizedForOrganization(userId, body.organizationId, true))) return json({ ok: false, error: "forbidden" }, 403);
  const result = await savePreviewPolicy({ organizationId: body.organizationId as string, userId, body });
  return result.ok ? json({ ok: true, data: { policy: result.policy } }) : json({ ok: false, error: result.error, ...(result.host !== undefined ? { host: result.host } : {}) }, result.status);
}
