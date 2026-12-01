/**
 * POST /api/v1/changes/{id}/outcome — report what happened to a submitted change.
 * Body: { outcome: "applied" | "failed" | "rolled_back", signals? }
 * "applied" re-checks every gate first (a freeze that began after approval still wins) and uses the
 * approval. With health signals { p95LatencyNowMs, p95LatencyBeforeMs, errorRateNow, errorRateBefore,
 * saturationNow, saturationBefore, minutesSinceDeploy, anomalyDetected }, a regression halts the change:
 * later stages are refused and `change.halted` tells your automation to roll back.
 * Auth: Bearer API key with `change:submit`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { OUTCOMES, recordOutcome } from "@/lib/changes/changeIntake";

export const dynamic = "force-dynamic";

const signals = z.object({
  p95LatencyNowMs: z.number().min(0), p95LatencyBeforeMs: z.number().min(0),
  errorRateNow: z.number().min(0).max(1), errorRateBefore: z.number().min(0).max(1),
  saturationNow: z.number().min(0).max(1), saturationBefore: z.number().min(0).max(1),
  minutesSinceDeploy: z.number().min(0), anomalyDetected: z.boolean(),
}).strict();
const bodySchema = z.object({ outcome: z.enum(OUTCOMES), signals: signals.optional() }).strict();

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "change:submit", "POST /api/v1/changes/{id}/outcome");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const result = await recordOutcome({ organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, changeId: id, outcome: parsed.data.outcome, ...(parsed.data.signals ? { signals: parsed.data.signals } : {}), now: new Date() });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error, ...(result.extra ?? {}) }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: result.change }, { headers: noStore });
}
