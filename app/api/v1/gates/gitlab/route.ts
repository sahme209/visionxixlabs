/**
 * POST /api/v1/gates/gitlab — GitLab Deployment webhook for V19 deploy gating.
 *
 * In the GitLab project: Settings → Webhooks, this address, Deployment events,
 * and a V19 API key with governance:request as the Secret token (sent as
 * X-Gitlab-Token). The protected environment requires approval from the V19
 * approver user connected on Control → Agent gateway. A blocked deployment
 * becomes a V19 request decided by that environment's rules; V19 then approves
 * or rejects it in GitLab as that user. Optional ?environment= names the V19
 * environment when it differs from GitLab's.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { receiveGitlabDeployment, settleGatesAfterResponse } from "@/lib/externalGates/externalGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const key = req.headers.get("x-gitlab-token")?.trim() ?? "";
  const auth = await authenticateApiKey({
    authorizationHeader: /^\S{1,500}$/.test(key) ? `Bearer ${key}` : null,
    sourceIp: clientIp(req) ?? null,
    requiredScope: "governance:request",
    correlationId: `v1_gate_gitlab_${Date.now().toString(36)}`,
    route: "POST /api/v1/gates/gitlab",
  });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus });
  const caller = { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId };
  const result = await receiveGitlabDeployment(caller, await req.json().catch(() => null), { environment: req.nextUrl.searchParams.get("environment") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  if ("ignored" in result) return NextResponse.json({ ok: true, ignored: result.ignored });
  settleGatesAfterResponse(caller.organizationId, result.gate.gatewayRequestId);
  return NextResponse.json({ ok: true, gateId: result.gate.id, requestId: result.gate.gatewayRequestId, state: result.gate.state }, { headers: { "Cache-Control": "no-store" } });
}
