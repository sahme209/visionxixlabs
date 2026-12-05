/**
 * GET/POST /api/desktop/access-reviews — access review campaigns in the desktop app, with the same rules
 * as the cockpit (lib/iam/accessGovernanceHttp.ts). Owners and admins; desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { readAccessReviews, writeAccessReviews, type Caller, type HttpOut } from "@/lib/iam/accessGovernanceHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
function send(o: HttpOut): NextResponse {
  if (o.csv) return new NextResponse(o.csv.text, { status: 200, headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${o.csv.filename}"` } });
  return NextResponse.json(o.body, { status: o.status, headers: noStore });
}

async function caller(request: NextRequest, route: string): Promise<Caller | null> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route, allowApiKey: false });
  if (!p || !p.role) return null;
  return { organizationId: p.organizationId, userId: p.userId, isAdmin: isWorkspaceAdminRole(p.role) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "GET /api/desktop/access-reviews");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readAccessReviews(c, request.nextUrl.searchParams));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "POST /api/desktop/access-reviews");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeAccessReviews(c, body && typeof body === "object" ? body : null));
}
