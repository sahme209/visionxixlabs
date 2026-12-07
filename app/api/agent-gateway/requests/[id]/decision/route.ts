/**
 * POST /api/agent-gateway/requests/{id}/decision
 * Body: { organizationId, decision: "approve" | "reject", note? }
 * A workspace owner/admin decides an agent's pending request (A10). The person
 * who minted the agent's API key cannot approve its requests.
 */
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { NextResponse, type NextRequest } from "next/server";
import { settleGatesAfterResponse } from "@/lib/externalGates/externalGateService";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { decideGatewayRequest } from "@/lib/agentGateway/gatewayService";
import { recordReachAfterDecision } from "@/lib/reach/reachStore";
import { sessionAllowedInWorkspace } from "@/lib/auth/sessionWithinPolicy";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const session = await getServerSession(authOptions);
  const user = session?.user as { id?: string; email?: string | null } | undefined;
  if (!user?.id) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401 });
  const body = await req.json().catch(() => null) as { organizationId?: unknown; decision?: unknown; note?: unknown; reachDigest?: unknown } | null;
  if (!await authorizedForOrganization(user.id, body?.organizationId, true)) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  // The workspace's session rules (two-step sign-in, session length, idle limit) apply to approvals too.
  if (!await sessionAllowedInWorkspace(session, body!.organizationId as string)) return NextResponse.json({ ok: false, error: "session_expired_by_policy" }, { status: 401 });
  const id = (await ctx.params).id;
  const result = await decideGatewayRequest({ organizationId: body!.organizationId as string, userId: user.id, userEmail: user.email ?? null, id, decision: body?.decision, note: body?.note });
  // A deployment waiting in another CI/CD system (Azure DevOps check) hears the decision at once.
  if (result.ok) settleGatesAfterResponse(body!.organizationId as string, id);
  if (result.ok && (body?.decision === "approve" || body?.decision === "reject")) recordReachAfterDecision({ organizationId: body!.organizationId as string, userId: user.id, subject: { kind: "gateway", id }, decision: body.decision, seenDigest: body.reachDigest });
  return result.ok ? NextResponse.json({ ok: true, request: result.request }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ ok: false, error: result.error }, { status: result.status });
}
