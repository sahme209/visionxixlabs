/**
 * POST /api/v1/governance/emergency-changes — the V19 gate (scripts/v19-gate/gate.sh) reports a release it let
 * through under the workspace's outage fallback rule while V19 could not be reached. Body: { rule (the signed
 * V19_OUTAGE_FALLBACK value), repository, environment, job, commit, ref, actor, runUrl, requestId?,
 * unreachableSince, allowedAt, lastError, outcome?, detail? }.
 *
 * V19 checks the rule against its own key and this workspace, records the release as an emergency change
 * awaiting an owner's or admin's review, and flags misuse (a revoked rule, too short a wait). Reporting the
 * same run again only adds a missing outcome. Scope: governance:request.
 */
import { NextResponse, type NextRequest } from "next/server";
import { gatewayAuth, noStore } from "@/lib/agentGateway/apiAuth";
import { recordEmergencyChange } from "@/lib/governance/outageFallbackService";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await gatewayAuth(req, "governance:request", "POST /api/v1/governance/emergency-changes");
  if ("response" in auth) return auth.response;
  const text = await req.text().catch(() => "");
  if (text.length > 32 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  const result = await recordEmergencyChange(auth.caller, body);
  return result.ok
    ? NextResponse.json({ ok: true, id: result.id, duplicate: result.duplicate, flags: result.flags }, { status: result.duplicate ? 200 : 201, ...noStore })
    : NextResponse.json({ ok: false, error: result.error, ...(result.field ? { field: result.field } : {}) }, { status: result.status });
}
