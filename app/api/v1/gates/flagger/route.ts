/**
 * POST /api/v1/gates/flagger — Flagger confirm-rollout / confirm-promotion webhook for V19 gating.
 *
 * Flagger asks again every analysis interval and moves the canary on only on HTTP 200. V19 answers 200 when
 * the rollout is approved, 423 while it waits and 403 when it is refused. Flagger sends only the Canary's
 * webhook `metadata`, so put cluster, environment, and when you have them commit and repository there
 * (step: "promotion" on a confirm-promotion hook asks separately before promotion).
 * Authorization: Bearer header when your Flagger sends one; otherwise metadata.v19_api_key (a key with only
 * governance:request, kept out of shared repositories, because anyone who can read the Canary can read it).
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { flaggerStatus, parseFlaggerWebhook } from "@/lib/externalGates/kubernetesGate";
import { askKubernetesGate } from "@/lib/externalGates/kubernetesGateService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const meta = body?.metadata && typeof body.metadata === "object" ? body.metadata as Record<string, unknown> : {};
  const key = typeof meta.v19_api_key === "string" ? meta.v19_api_key.trim() : "";
  const header = req.headers.get("authorization") ?? (/^\S{1,500}$/.test(key) ? `Bearer ${key}` : null);
  const auth = await authenticateApiKey({
    authorizationHeader: header, sourceIp: clientIp(req) ?? null, requiredScope: "governance:request",
    correlationId: `v1_gate_flagger_${Date.now().toString(36)}`, route: "POST /api/v1/gates/flagger",
  });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus });
  const parsed = parseFlaggerWebhook(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const result = await askKubernetesGate({ organizationId: auth.organizationId, apiKeyId: auth.apiKeyId }, parsed.value, { environment: req.nextUrl.searchParams.get("environment") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  return NextResponse.json({ ok: result.answer.decision === "approved", gateId: result.gate.id, requestId: result.gate.gatewayRequestId, ...result.answer }, { status: flaggerStatus(result.answer), headers: { "Cache-Control": "no-store" } });
}
