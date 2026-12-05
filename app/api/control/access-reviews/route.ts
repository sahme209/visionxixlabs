/**
 * GET/POST /api/control/access-reviews — access review campaigns for the cockpit (owners and admins).
 * GET: campaigns; ?id= one campaign; ?id=&format=json|csv the signed certification report.
 * POST { action }: create | decide | cancel | complete. Rules live in lib/iam/accessReviewCampaign.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readAccessReviews, writeAccessReviews, type Caller, type HttpOut } from "@/lib/iam/accessGovernanceHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
function send(o: HttpOut): NextResponse {
  if (o.csv) return new NextResponse(o.csv.text, { status: 200, headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${o.csv.filename}"` } });
  return NextResponse.json(o.body, { status: o.status, headers: noStore });
}

async function caller(): Promise<Caller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "membership_required" } });
  return send(await readAccessReviews(c, request.nextUrl.searchParams));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send({ status: 403, body: { ok: false, error: "cross_origin_refused" } });
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "membership_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeAccessReviews(c, body && typeof body === "object" ? body : null));
}
