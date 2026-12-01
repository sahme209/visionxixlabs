/**
 * POST /api/v1/environments/{slug}/slo/reset — give a service a fresh error budget after its cause is fixed.
 * Body: { service: "<name>" | "*", reason: "what caused the burn and how it was fixed" }.
 *
 * From the reset on, hours that started before it no longer count for that service, so an exhausted budget
 * stops blocking production deploys. Needs `slo:manage` and a key owned by a current owner or admin; one
 * reset a day per service; the reason is kept, audited and sent as the `slo.budget_reset` webhook.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { nextResetAllowedAt, RESET_COOLDOWN_HOURS, validateReset } from "@/lib/slo/budgetReset";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });
const unavailable = () => json({ ok: false, error: "slo_storage_unavailable" }, 503);

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  const route = "POST /api/v1/environments/{slug}/slo/reset";
  const auth = await changeApiAuth(req, "slo:manage", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return json({ ok: false, error: "api_key_owner_unavailable" }, 503);
  if (!owner || !["owner", "admin"].includes(owner.role)) return json({ ok: false, error: "slo_admin_only", detail: "Only a key owned by a workspace owner or admin can reset an error budget." }, 403);
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return json({ ok: false, error: "invalid_environment" }, 422);
  const body = await readJson(req, 4096);
  if (body instanceof NextResponse) return body;
  const input = validateReset(body.value);
  if (!input.ok) return json(input, 422);
  const { service, reason } = input.value;

  const environment = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug }, select: { id: true, tier: true, tags: true } }).catch(() => undefined);
  if (environment === undefined) return unavailable();
  if (!environment) return json({ ok: false, error: "environment_not_found" }, 404);
  const now = new Date();
  const before = await readErrorBudget(auth.organizationId, environment, now);
  if (before === undefined) return unavailable();
  if (before === null) return json({ ok: false, error: "slo_not_configured" }, 409);

  // The cooldown is checked against stored resets, not the window's, so a short window can't shorten it.
  let previous: Array<{ service: string; resetAt: Date }>;
  try {
    previous = await prisma.sloBudgetReset.findMany({ where: { organizationId: auth.organizationId, environmentId: environment.id, resetAt: { gte: new Date(now.getTime() - RESET_COOLDOWN_HOURS * 3_600_000) } }, select: { service: true, resetAt: true }, take: 500 });
  } catch {
    return unavailable();
  }
  const allowedAt = nextResetAllowedAt(service, previous, now);
  if (allowedAt) return json({ ok: false, error: "reset_too_soon", detail: `This budget was reset in the last ${RESET_COOLDOWN_HOURS} hours.`, retryAfter: allowedAt.toISOString() }, 429);
  // A service is known when it has samples in the window (before any reset) or was reset already.
  if (service !== "*" && !before.evaluation.services.some((s) => s.service === service) && !before.resets.some((r) => r.service === service)) return json({ ok: false, error: "service_not_found", detail: `No samples for ${service} in the last ${before.policy.windowDays} days.` }, 404);

  try {
    await prisma.sloBudgetReset.create({ data: { organizationId: auth.organizationId, environmentId: environment.id, service, reason, resetAt: now, apiKeyId: auth.apiKeyId, userId: owner.userId } });
  } catch {
    return unavailable();
  }
  const wasExhausted = service === "*" ? before.evaluation.exhausted.length > 0 : before.evaluation.exhausted.includes(service);
  const who = service === "*" ? "every service" : service;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: auth.organizationId, kind: "slo.budget_reset", subjectKind: "environment", subjectId: environment.id, outcome: "ok", actorUserId: owner.userId, summary: `Reset the ${slug} error budget for ${who}${wasExhausted ? " (it was exhausted)" : ""}: ${reason}`, detailJson: { apiKeyId: auth.apiKeyId, environment: slug, service, reason, wasExhausted } }).catch(() => false);
  try { await dispatchWebhookEvent({ organizationId: auth.organizationId, eventKind: "slo.budget_reset", data: { environmentId: environment.id, environment: slug, service, reason, resetAt: now.toISOString(), wasExhausted } }); } catch { /* best-effort */ }

  const after = await readErrorBudget(auth.organizationId, environment, now);
  const evaluation = after ? after.evaluation : null;
  return json({ ok: true, data: { environment: slug, service, resetAt: now.toISOString(), wasExhausted, verdict: evaluation?.verdict ?? null, deploysBlocked: evaluation ? before.policy.gate && environment.tier === "prod" && evaluation.verdict === "exhausted" : null } }, 201);
}
