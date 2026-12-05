/**
 * GET/POST /api/control/privileged-access — just-in-time privileged access for the cockpit.
 * GET: the workspace policy, your own requests and (owners/admins) everyone's. POST { action, ... }:
 * request | approve | deny | cancel | revoke | review | policy. Rules live in lib/iam/privilegedAccess.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readPrivilegedAccess, writePrivilegedAccess, type Caller, type HttpOut } from "@/lib/iam/accessGovernanceHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: HttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(): Promise<Caller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET(): Promise<NextResponse> {
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "membership_required" } });
  return send(await readPrivilegedAccess(c));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send({ status: 403, body: { ok: false, error: "cross_origin_refused" } });
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "membership_required" } });
  const body = await request.json().catch(() => null);
  return send(await writePrivilegedAccess(c, body && typeof body === "object" ? body : null));
}
