/**
 * POST /api/v1/gates/harness — a run is waiting on its approval; V19 decides it.
 * Harness: an HTTP step before a Harness Approval step posts {executionId, orgIdentifier, projectIdentifier, callbackId?, pipeline?, service?, commit?, environment?}.
 * The Approval step's approvers are the V19 service account connected on Control → Agent gateway.
 * Authorization: Bearer <V19 key with governance:request>. Optional ?environment= names the V19 environment.
 * The run becomes a V19 request under the environment's rules; V19 then approves or rejects it as that account.
 */
import { NextResponse, type NextRequest } from "next/server";
import { gatewayAuth } from "@/lib/agentGateway/apiAuth";
import { openApprovalGate, settleGatesAfterResponse } from "@/lib/externalGates/externalGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await gatewayAuth(req, "governance:request", "POST /api/v1/gates/harness");
  if ("response" in auth) return auth.response;
  const result = await openApprovalGate("harness", auth.caller, await req.json().catch(() => null), { environment: req.nextUrl.searchParams.get("environment") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  settleGatesAfterResponse(auth.caller.organizationId, result.gate.gatewayRequestId);
  return NextResponse.json({ ok: true, gateId: result.gate.id, requestId: result.gate.gatewayRequestId, state: result.gate.state }, { headers: { "Cache-Control": "no-store" } });
}
