/**
 * POST /api/v1/gates/finished — an outside pipeline's deploy finished; its hold on the V19 environment ends.
 *
 * Only matters when the environment has one deploy at a time on: V19 let the run go on its turn and
 * keeps the environment held for it until this call (or until the environment's longest hold runs out,
 * which raises a conflict alert). Add it as the pipeline's last step, run whether the deploy passed or not.
 * GitLab needs no call: its Deployment webhook already says when a deployment ends.
 *
 * Body: {"provider": "azure_devops", "planId": "$(System.PlanId)", "result"?: "succeeded" | "failed"}
 *       {"provider": "harness", "executionId", "orgIdentifier", "projectIdentifier", "result"?}
 *       {"provider": "octopus", "taskId", "spaceId", "result"?}
 *       {"provider": "terraform", <the same body CI asked /api/v1/gates/terraform with>, "result"?}
 * Authorization: Bearer <V19 key with governance:request> (the same key the gate uses).
 */
import { NextResponse, type NextRequest } from "next/server";
import { gatewayAuth } from "@/lib/agentGateway/apiAuth";
import { finishExternalRun } from "@/lib/externalGates/externalGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await gatewayAuth(req, "governance:request", "POST /api/v1/gates/finished");
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const provider = typeof body?.provider === "string" ? body.provider : "";
  const result = await finishExternalRun(provider, auth.caller, body);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, runs: result.runs, freed: result.freed }, { headers: { "Cache-Control": "no-store" } });
}
