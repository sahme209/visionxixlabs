/**
 * POST /api/v1/governance/requests/{id}/credentials — key broker for AI agents.
 * After a person approves the agent's exact deploy, infrastructure change, data migration or command
 * in a named environment, the agent gets ONE short-lived OpenID Connect token (subject ending
 * `:agent`) to exchange for temporary cloud credentials, instead of holding a long-lived key.
 * Body: { audience?: "sts.amazonaws.com" }. Only the API key that made the request can call it.
 * Scope: governance:request. Every issue and refusal is audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { gatewayAuth, noStore } from "@/lib/agentGateway/apiAuth";
import { issueAgentCredential } from "@/lib/agentGateway/agentCredentials";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await gatewayAuth(req, "governance:request", "POST /api/v1/governance/requests/[id]/credentials");
  if ("response" in auth) return auth.response;
  const result = await issueAgentCredential(auth.caller, (await ctx.params).id, await req.json().catch(() => null));
  return result.ok
    ? NextResponse.json({ ok: true, data: result.data }, noStore)
    : NextResponse.json({ ok: false, error: result.error, ...(result.detail ?? {}) }, { status: result.status, ...noStore });
}
