/**
 * /api/dashboard/external-gates/gitlab — connect the GitLab user V19 approves
 * deployments as. GET lists connections (never tokens); POST {baseUrl, token}
 * checks the token with GitLab and stores it encrypted; DELETE ?id= disconnects.
 * Owners and admins only, same-origin.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { connectGitlab, disconnectGitlab, listGateConnections } from "@/lib/externalGates/externalGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (status: number, data: object) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function authorize(req: NextRequest, write: boolean) {
  if (write && !isSameOriginRequest(req)) return reply(403, { ok: false, error: "cross_origin_refused" });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return reply(401, { ok: false, error: "sign_in_required" });
  if (!ctx.roles.some((r) => r === "owner" || r === "admin")) return reply(403, { ok: false, error: "owner_or_admin_required" });
  return { organizationId: String(ctx.organizationId), userId: String(ctx.sessionUserId) };
}

export async function GET(req: NextRequest) {
  const scope = await authorize(req, false);
  if (scope instanceof NextResponse) return scope;
  const connections = await listGateConnections(scope.organizationId).catch(() => null);
  return connections ? reply(200, { ok: true, connections }) : reply(503, { ok: false, error: "unavailable" });
}

export async function POST(req: NextRequest) {
  const scope = await authorize(req, true);
  if (scope instanceof NextResponse) return scope;
  const body = await req.json().catch(() => null) as { baseUrl?: unknown; token?: unknown } | null;
  const r = await connectGitlab({ ...scope, baseUrl: body?.baseUrl, token: body?.token });
  return r.ok ? reply(200, r) : reply(400, r);
}

export async function DELETE(req: NextRequest) {
  const scope = await authorize(req, true);
  if (scope instanceof NextResponse) return scope;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return reply(400, { ok: false, error: "invalid_id" });
  return (await disconnectGitlab(scope.organizationId, id)) ? reply(200, { ok: true }) : reply(404, { ok: false, error: "not_found" });
}
