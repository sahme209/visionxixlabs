/**
 * POST /api/v1/flags/flips — ask to change what a V19 flag serves in one environment, as the key's owner.
 * Body: { flagKey, environment, enabled, onVariant?, offVariant?, steps? (e.g. [10, 50, 100]), stepMinutes?,
 *         autoRevert? (default true), scheduledFor? (ISO, within 30 days), reason (10+ characters) }
 * Each step is a governed feature_flag change: the environment's freezes, change windows, change tickets,
 * approvals and staged rollout apply, and nothing is served differently until a step is applied. One
 * approval covers every step of the plan it was given for. Turning a flag off returns it to its earlier
 * off state, so a freeze doesn't stop it (the environment's approval rule still does).
 * Response 201: the flag change, with status scheduled | awaiting_approval | rolling_out | applied | blocked.
 * Optional Idempotency-Key header: a retried request with the same key and body returns the first answer and
 * asks for nothing twice. Refusals give the key back, so a retry after a refusal runs again.
 * Auth: Bearer API key with `flags:flip`; its owner needs the owner, admin or operator role and can never
 * approve their own change.
 */
import { NextResponse, type NextRequest } from "next/server";
import { requestFlip } from "@/lib/flags/v19/flagStore";
import { idempotentRequest } from "@/lib/security/idempotentRequest";
import { flagsApiAuth, keyOwnerCaller, noStore, readObject } from "@/lib/flags/v19/flagsApi";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await flagsApiAuth(req, "flags:flip", "POST /api/v1/flags/flips");
  if (auth instanceof NextResponse) return auth;
  const caller = await keyOwnerCaller(auth);
  if (caller instanceof NextResponse) return caller;
  const b = await readObject(req);
  if (b instanceof NextResponse) return b;
  return idempotentRequest(req, { organizationId: caller.organizationId, routePath: "POST /api/v1/flags/flips", body: b, headers: noStore, keepSuccessOnly: true }, async () => {
    const r = await requestFlip(caller, { flagKey: b.flagKey, environment: b.environment, enabled: b.enabled, onVariant: b.onVariant, offVariant: b.offVariant, steps: b.steps, stepMinutes: b.stepMinutes, autoRevert: b.autoRevert, scheduledFor: b.scheduledFor, reason: b.reason, targeting: b.targeting });
    if (!r.ok) return { status: r.status, body: { ok: false, error: r.error, ...(r.detail ? { detail: r.detail } : {}) } };
    return { status: 201, body: { ok: true, data: r.value } };
  });
}
