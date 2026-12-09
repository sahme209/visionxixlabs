/**
 * POST /api/v1/gates/kubernetes — a rollout in a Kubernetes cluster asks whether it may go ahead.
 *
 * Sent by the V19 gate Job: an Argo CD PreSync hook, an Argo Rollouts `job` analysis metric, or any Job
 * (Helm hook, Flux, a kubectl pipeline). Body: {source: "argocd" | "argo-rollouts" | "job", cluster, namespace,
 * name, revision?, commit?, repository?, environment?, step?}. Optional ?environment= names the V19 environment.
 * Authorization: Bearer <V19 key with governance:request>, mounted from a Kubernetes Secret.
 *
 * The first question opens a V19 request under the environment's rules (after the Kubernetes change review);
 * every later question reads the answer. Always 200 with {decision: "waiting" | "approved" | "refused", reason,
 * message, retryAfterSeconds}: the Job waits on "waiting", exits 0 on "approved" and 1 on "refused".
 */
import { NextResponse, type NextRequest } from "next/server";
import { gatewayAuth } from "@/lib/agentGateway/apiAuth";
import { parseKubernetesWaiting } from "@/lib/externalGates/kubernetesGate";
import { askKubernetesGate } from "@/lib/externalGates/kubernetesGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await gatewayAuth(req, "governance:request", "POST /api/v1/gates/kubernetes");
  if ("response" in auth) return auth.response;
  const parsed = parseKubernetesWaiting(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const result = await askKubernetesGate(auth.caller, parsed.value, { environment: req.nextUrl.searchParams.get("environment") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, gateId: result.gate.id, requestId: result.gate.gatewayRequestId, ...result.answer }, { headers: { "Cache-Control": "no-store" } });
}
