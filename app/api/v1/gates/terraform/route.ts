/**
 * POST /api/v1/gates/terraform — CI asks whether it may apply one saved Terraform or OpenTofu plan.
 *
 * Send the plan first (POST /api/v1/terraform/plans answers its `digest`), then ask here with
 * {repository, commit, root?, workspace?, environment, planDigest, execution?} every few seconds.
 * Authorization: Bearer <V19 key with governance:request> (the V19 deploy template's V19_PLAN_KEY also has change:observe).
 *
 * The first question opens one V19 request ("Infrastructure change") under the environment's rules, with the plan in
 * plain words; a plan the environment's tf-block rules stop is refused at once. Every later question reads the answer.
 * 200 with {decision: "waiting" | "approved" | "refused", reason, message, retryAfterSeconds}: CI waits on "waiting",
 * applies exactly that plan file on "approved" and stops on "refused". 404 plan_not_found when V19 has no plan with
 * that digest for that repository, commit, folder, workspace and environment.
 */
import { NextResponse, type NextRequest } from "next/server";
import { gatewayAuth } from "@/lib/agentGateway/apiAuth";
import { parseTfApplyQuestion } from "@/lib/tfPlan/tfApplyGate";
import { askTerraformApplyGate } from "@/lib/tfPlan/tfApplyGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await gatewayAuth(req, "governance:request", "POST /api/v1/gates/terraform");
  if ("response" in auth) return auth.response;
  const parsed = parseTfApplyQuestion(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const result = await askTerraformApplyGate(auth.caller, parsed.value);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, gateId: result.gate.id, requestId: result.gate.gatewayRequestId, ...result.answer }, { headers: { "Cache-Control": "no-store" } });
}
