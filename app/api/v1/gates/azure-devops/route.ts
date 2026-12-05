/**
 * POST /api/v1/gates/azure-devops — V19 as an Azure DevOps environment check.
 *
 * Add an "Invoke REST API" check to an Azure DevOps environment, in callback
 * mode, pointing here through a Generic service connection whose password is a
 * V19 API key with the governance:request scope. The deployment becomes a V19
 * request decided by the same rules as everything else (approver groups,
 * approval levels, two people, separation of duties, freezes); V19 then tells
 * Azure DevOps the check passed or failed. Answers within Azure's 3 seconds.
 * Environment: body {"environment": "..."} or ?environment=.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { apiKeyAuthorization } from "@/lib/externalGates/azureDevOpsCheck";
import { openAzureDevOpsGate, settleGatesAfterResponse } from "@/lib/externalGates/externalGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ROUTE = "POST /api/v1/gates/azure-devops";

export async function POST(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: apiKeyAuthorization(req.headers.get("authorization")),
    sourceIp: clientIp(req) ?? null,
    requiredScope: "governance:request",
    correlationId: `v1_gate_ado_${Date.now().toString(36)}`,
    route: ROUTE,
  });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus });
  const caller = { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId };
  const result = await openAzureDevOpsGate(caller, (name) => req.headers.get(name), await req.json().catch(() => null), { environment: req.nextUrl.searchParams.get("environment") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  // Report right after answering: an allowed or refused deployment hears back in seconds.
  settleGatesAfterResponse(caller.organizationId, result.gate.gatewayRequestId);
  return NextResponse.json({ ok: true, gateId: result.gate.id, requestId: result.gate.gatewayRequestId, state: result.gate.state }, { headers: { "Cache-Control": "no-store" } });
}
