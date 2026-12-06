/**
 * POST /api/v1/flags/signals — report release health for an environment from your monitoring.
 * Body: { environment, verdict: "healthy" | "degraded" | "unhealthy", reasons?: string[], flagKeys?: string[] }
 * "unhealthy" returns every V19 flag change in that environment that is rolling out, or finished within the
 * last hour, and has automatic revert on, to what it served before (only the listed flags when flagKeys is
 * given). The revert is recorded as a governed change made by V19 and the step that ran is marked halted.
 * V19 Watch will send the same signal on its own once it is connected.
 * Response 200: { reverted: [flagChangeId, ...] }. Auth: Bearer API key with `flags:flip`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { HEALTH_VERDICTS, handleHealthSignal, type HealthVerdict } from "@/lib/flags/v19/watchHook";
import { flagsApiAuth, noStore, readObject } from "@/lib/flags/v19/flagsApi";
import { isFlagKey } from "@/lib/flags/v19/flagKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await flagsApiAuth(req, "flags:flip", "POST /api/v1/flags/signals");
  if (auth instanceof NextResponse) return auth;
  const b = await readObject(req);
  if (b instanceof NextResponse) return b;
  const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 422, headers: noStore });
  if (typeof b.environment !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(b.environment)) return bad("environment_invalid");
  if (!(HEALTH_VERDICTS as readonly unknown[]).includes(b.verdict)) return bad("verdict_invalid");
  const reasons = Array.isArray(b.reasons) ? b.reasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 5).map((r) => r.trim().slice(0, 200)) : [];
  if (b.flagKeys !== undefined && (!Array.isArray(b.flagKeys) || b.flagKeys.length > 50 || !b.flagKeys.every(isFlagKey))) return bad("flag_keys_invalid");
  const env = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug: b.environment }, select: { id: true } }).catch(() => undefined);
  if (env === undefined) return NextResponse.json({ ok: false, error: "environments_unavailable" }, { status: 503, headers: noStore });
  if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
  const now = new Date();
  const result = await handleHealthSignal({ organizationId: auth.organizationId, environmentId: env.id, verdict: b.verdict as HealthVerdict, source: "api", reasons, ...(b.flagKeys ? { flagKeys: b.flagKeys as string[] } : {}), at: now }).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, error: "flags_unavailable" }, { status: 503, headers: noStore });
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: auth.organizationId, kind: "flag.health_signal", subjectKind: "environment", subjectId: env.id, outcome: "ok", summary: `Release health for ${b.environment}: ${b.verdict}${reasons.length ? ` (${reasons.join("; ")})` : ""}; ${result.reverted.length} flag change${result.reverted.length === 1 ? "" : "s"} returned`, detailJson: { apiKeyId: auth.apiKeyId, verdict: b.verdict, reverted: result.reverted } }); } catch { /* best-effort */ }
  return NextResponse.json({ ok: true, data: result }, { headers: noStore });
}
