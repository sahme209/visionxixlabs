/**
 * GET /api/v1/environments/{slug}/slo — the environment's error budget: target, window, each service's
 * availability, remaining budget and last-hour burn rate, and whether production deploys are blocked.
 * Auth: Bearer API key with `slo:report`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "slo:report", "GET /api/v1/environments/{slug}/slo");
  if (auth instanceof NextResponse) return auth;
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return NextResponse.json({ ok: false, error: "invalid_environment" }, { status: 422, headers: noStore });
  const environment = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug }, select: { id: true, tier: true, tags: true } }).catch(() => undefined);
  if (environment === undefined) return NextResponse.json({ ok: false, error: "environments_unavailable" }, { status: 503, headers: noStore });
  if (!environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
  const budget = await readErrorBudget(auth.organizationId, environment, new Date());
  if (budget === undefined) return NextResponse.json({ ok: false, error: "slo_storage_unavailable" }, { status: 503, headers: noStore });
  if (budget === null) return NextResponse.json({ ok: false, error: "slo_not_configured" }, { status: 409, headers: noStore });
  const { policy, evaluation } = budget;
  const deploysBlocked = policy.gate && environment.tier === "prod" && evaluation.verdict === "exhausted";
  return NextResponse.json({ ok: true, data: {
    environment: slug, target: policy.target, windowDays: policy.windowDays, gate: policy.gate, verdict: evaluation.verdict, deploysBlocked,
    exhausted: evaluation.exhausted, fastBurning: evaluation.fastBurning,
    services: evaluation.services.map((s) => ({ service: s.service, availability: s.report.observedAvailability, totalRequests: s.report.totalRequests, failures: s.report.totalFailures, budgetFailures: s.report.budgetFailures, remainingBudget: s.report.remainingBudget, burnRate: s.report.burnRate, lastHourBurnRate: s.lastHourBurnRate, verdict: s.report.verdict })),
  } }, { headers: noStore });
}
