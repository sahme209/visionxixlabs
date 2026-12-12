/**
 * GET/POST /api/desktop/privileged-access — the desktop app's just-in-time privileged access, with the
 * same rules as the cockpit (lib/iam/accessGovernanceHttp.ts). Desktop sessions only; API keys can't
 * ask for, approve or use an elevation.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { prisma } from "@/lib/db";
import { readPrivilegedAccess, writePrivilegedAccess, type Caller, type HttpOut } from "@/lib/iam/accessGovernanceHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: HttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(request: NextRequest, route: string): Promise<Caller | null> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route, allowApiKey: false });
  if (!p || !p.role) return null;
  return { organizationId: p.organizationId, userId: p.userId, isAdmin: isWorkspaceAdminRole(p.role) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "GET /api/desktop/privileged-access");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const out = await readPrivilegedAccess(c);
  // Owners and admins also see how many people hold admin rights all the time (the Borrowed time "Always on" rail).
  // Counted here as the cockpit page counts it; an unreadable count is null and the rail is left out.
  const body = out.body as { ok?: boolean; data?: Record<string, unknown> };
  if (c.isAdmin && body.ok && body.data) {
    const standing = await prisma.orgMembership.count({ where: { organizationId: c.organizationId, role: { in: ["owner", "admin"] } } }).catch(() => null);
    return send({ status: out.status, body: { ...body, data: { ...body.data, standing } } });
  }
  return send(out);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "POST /api/desktop/privileged-access");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await writePrivilegedAccess(c, body && typeof body === "object" ? body : null));
}
