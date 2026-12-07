/**
 * /api/dashboard/external-gates/{harness|octopus} — connect the service account
 * V19 approves deployments as. POST {baseUrl, token, account?} checks the key
 * with the tool and stores it encrypted (account = Harness account id);
 * DELETE ?id= disconnects. Owners and admins only, same-origin. GitLab has its own route.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { connectApprovalProvider, disconnectGateConnection } from "@/lib/externalGates/externalGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (status: number, data: object) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function authorize(req: NextRequest, params: Promise<{ provider: string }>) {
  const { provider } = await params;
  if (provider !== "harness" && provider !== "octopus") return reply(404, { ok: false, error: "not_found" });
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "cross_origin_refused" });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return reply(401, { ok: false, error: "sign_in_required" });
  if (!ctx.roles.some((r) => r === "owner" || r === "admin")) return reply(403, { ok: false, error: "owner_or_admin_required" });
  return { provider: provider as "harness" | "octopus", organizationId: String(ctx.organizationId), userId: String(ctx.sessionUserId) };
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const scope = await authorize(req, params);
  if (scope instanceof NextResponse) return scope;
  const body = await req.json().catch(() => null) as { baseUrl?: unknown; token?: unknown; account?: unknown } | null;
  const r = await connectApprovalProvider(scope.provider, { organizationId: scope.organizationId, userId: scope.userId, baseUrl: body?.baseUrl, token: body?.token, account: body?.account });
  return r.ok ? reply(200, r) : reply(400, r);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const scope = await authorize(req, params);
  if (scope instanceof NextResponse) return scope;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return reply(400, { ok: false, error: "invalid_id" });
  return (await disconnectGateConnection(scope.organizationId, id)) ? reply(200, { ok: true }) : reply(404, { ok: false, error: "not_found" });
}
