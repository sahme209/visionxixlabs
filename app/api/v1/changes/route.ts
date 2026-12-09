/**
 * POST /api/v1/changes — submit any change that can take production down and isn't a code deployment
 * (config, feature flag, policy, database, IAM, network, infrastructure). It passes the same gates as a
 * deployment: archived tenant, change window and freeze, change ticket, approvals (the environment's rule,
 * raised by the change's risk), and a staged blast radius in production. Apply the change only when the
 * decision is "allowed", then report it with POST /api/v1/changes/{id}/outcome.
 * Body: { environment, kind, target, summary, contentHash (sha256 hex), blastRadiusPercent (1..100),
 *         destructive?, rollbackPlan?, executorIdentity?, changeTicket?, declaredRisk?, agentId?,
 *         emergency?, emergencyReason?, content? (the exact content, up to 1 MiB; required when the target has
 *         a config contract, and its sha256 must equal contentHash) }
 * A change that breaks its target's config contract is blocked with reason "contract_violation".
 * Header: Idempotency-Key (optional, 8–255 characters). Retrying with the same key and body returns the first
 * answer (header X-VXL-Idempotent-Replay: true) instead of filing a second change and asking approvers twice.
 * Server errors (5xx) are not kept, so a retry after one runs again.
 * Response 201: { id, decision: allowed | awaiting_approval | blocked, risk, riskReasons, requiredApprovals, stage, reason?, detail?, approvalRequestId? }
 *
 * GET /api/v1/changes?environment=&status=&limit= — recent changes, newest first.
 *
 * Auth: Bearer API key with `change:submit`. Approvals come from people in the cockpit; the key's
 * owner can never approve their own key's change.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isSpecificExecutor } from "@/lib/changes/observedChange";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { submitChange } from "@/lib/changes/changeIntake";
import { RISK_LEVELS, SUBMITTABLE_KINDS } from "@/lib/changes/changeRisk";
import { hashRequestBody, parseIdempotencyKeyHeader } from "@/lib/security/idempotency";
import { claimIdempotencySlot, completeIdempotencySlot, releaseIdempotencySlot } from "@/lib/security/idempotencyStore";

const ROUTE_PATH = "POST /api/v1/changes";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  environment: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  kind: z.enum(SUBMITTABLE_KINDS),
  target: z.string().trim().min(1).max(300),
  summary: z.string().trim().min(10).max(2000),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/, "sha256 hex of the exact change content"),
  blastRadiusPercent: z.number().int().min(1).max(100),
  destructive: z.boolean().optional(),
  rollbackPlan: z.string().trim().min(10).max(2000).optional(),
  // The exact identity that will apply the change (an ARN, role/session, email or service account), not a bare word.
  executorIdentity: z.string().trim().min(3).max(300).refine(isSpecificExecutor, "name the exact identity, such as assumed-role/Deployer/v19-session or an ARN").optional(),
  changeTicket: z.string().trim().min(3).max(40).optional(),
  declaredRisk: z.enum(RISK_LEVELS).optional(),
  agentId: z.string().trim().min(1).max(200).optional(),
  emergency: z.boolean().optional(),
  emergencyReason: z.string().trim().min(20).max(1000).optional(),
  content: z.string().max(1_048_576).optional(),
}).strict().refine((b) => !b.emergency || !!b.emergencyReason, { message: "emergencyReason (20+ characters) is required with emergency", path: ["emergencyReason"] });

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "change:submit", "POST /api/v1/changes");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 1_200_000);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;

  // Optional idempotency: a CI job that times out and retries must not file the change twice.
  const idemHeader = req.headers.get("idempotency-key");
  let slot: string | null = null;
  if (idemHeader !== null) {
    const key = parseIdempotencyKeyHeader(idemHeader);
    if (!key.ok) return NextResponse.json({ ok: false, error: "idempotency_key_invalid", message: `Idempotency-Key header invalid: ${key.reason}.` }, { status: 400, headers: noStore });
    const claim = await claimIdempotencySlot({ organizationId: auth.organizationId, idempotencyKey: key.key, routePath: ROUTE_PATH, requestBodyHash: hashRequestBody(JSON.stringify(b)) });
    if (claim.decision.kind === "replay_completed" && claim.decision.cachedResponse) {
      const cached = claim.decision.cachedResponse;
      return NextResponse.json(cached.body as Record<string, unknown>, { status: cached.httpStatus, headers: { ...noStore, "X-VXL-Idempotent-Replay": "true" } });
    }
    if (claim.decision.kind === "in_flight" || claim.decision.kind === "body_mismatch") {
      return NextResponse.json({ ok: false, error: claim.decision.kind, message: claim.decision.message }, { status: claim.decision.httpStatus ?? 409, headers: noStore });
    }
    slot = claim.recordId;
  }

  let result: Awaited<ReturnType<typeof submitChange>>;
  try {
    result = await submitChange({
      organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, environmentSlug: b.environment, kind: b.kind, target: b.target, summary: b.summary,
      contentHash: b.contentHash, blastRadiusPercent: b.blastRadiusPercent, destructive: b.destructive ?? false, rollbackPlan: b.rollbackPlan ?? null,
      executorIdentity: b.executorIdentity ?? null, changeTicket: b.changeTicket ?? null, ...(b.declaredRisk ? { declaredRisk: b.declaredRisk } : {}),
      agentId: b.agentId ?? null, emergency: b.emergency ?? false, emergencyReason: b.emergencyReason ?? null, ...(b.content !== undefined ? { content: b.content } : {}), now: new Date(),
    });
  } catch (err) {
    if (slot) await releaseIdempotencySlot(slot);
    throw err;
  }
  const status = result.status;
  const responseBody = result.ok
    ? { ok: true, data: result.change }
    : { ok: false, error: result.error, ...(result.detail ? { detail: result.detail } : {}), ...(result.extra ?? {}) };
  if (slot) {
    if (status >= 500) await releaseIdempotencySlot(slot);
    else await completeIdempotencySlot({ recordId: slot, status: result.ok ? "completed" : "failed", responseStatus: status, responseBody, organizationId: auth.organizationId, correlationId: `v1_change_submit_${Date.now().toString(36)}` });
  }
  return NextResponse.json(responseBody, { status, headers: noStore });
}

const STATUSES = new Set(["allowed", "awaiting_approval", "blocked", "applied", "failed", "rolled_back", "halted"]);

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "change:submit", "GET /api/v1/changes");
  if (auth instanceof NextResponse) return auth;
  const url = new URL(req.url);
  const env = url.searchParams.get("environment");
  const status = url.searchParams.get("status");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 200);
  if (status && !STATUSES.has(status)) return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 422, headers: noStore });
  try {
    const environment = env ? await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug: env }, select: { id: true } }) : null;
    if (env && !environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
    const rows = await prisma.governedChange.findMany({ where: { organizationId: auth.organizationId, ...(environment ? { environmentId: environment.id } : {}), ...(status ? { status } : {}) }, orderBy: { createdAt: "desc" }, take: limit, select: { id: true, environmentId: true, kind: true, target: true, summary: true, blastRadiusPercent: true, risk: true, status: true, blockedReason: true, emergency: true, createdAt: true, appliedAt: true, outcomeAt: true } });
    return NextResponse.json({ ok: true, data: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), appliedAt: r.appliedAt?.toISOString() ?? null, outcomeAt: r.outcomeAt?.toISOString() ?? null })) }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "changes_unavailable" }, { status: 503, headers: noStore });
  }
}
