/**
 * Deploy calendar for pipelines. A CI job books its own time on an environment, waits for it to open,
 * deploys with POST /api/v1/deployments, and cancels it if it gives up. The key acts as its owner (the
 * same person its deploys run as), so the slot it books is the one the "needs a booked slot" rule
 * looks for. Every check the apps make applies: change window, freeze, the overlap rule, 5 minutes to
 * 12 hours, up to 90 days ahead.
 *
 * GET /api/v1/deploy-slots?environment=<slug>&minutes=30
 *   Where the key's owner stands now (`standing`: may the slot rule let a deploy through, and why), the
 *   booked slots that haven't ended in the next 7 days, and up to three clear times of `minutes`.
 *
 * POST /api/v1/deploy-slots
 *   Body: { environment, title, startsAt?: "now" | "next" | ISO time, endsAt? | minutes? (default 30),
 *           repository?, ref?, note? }
 *   "next" books the first clear time (window open, no freeze, no other slot) in the next 14 days.
 *   Booking again with the same title on that environment while the slot is still ahead or open
 *   returns it (200, reused) instead of booking a second one, so a retried step is safe.
 *
 * Auth: Bearer API key with `deploy:slots` (or `deploy:*`). The owner must still be a member who can deploy.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { bookSlot, readEnvironmentSlots } from "@/lib/deployCalendar/calendarStore";
import { CALENDAR_ERRORS, SLOT_MAX_MINUTES, SLOT_MIN_MINUTES, suggestOpenings } from "@/lib/deployCalendar/calendarKernel";
import { API_DEFAULT_MINUTES, apiSlot, bookingWarnings, parseApiSlotRequest, slotStanding } from "@/lib/deployCalendar/slotApi";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, error, ...(CALENDAR_ERRORS[error] ? { message: CALENDAR_ERRORS[error] } : {}), ...extra }, { status, headers: noStore });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:slots", "GET /api/v1/deploy-slots");
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const slug = params.get("environment") ?? "";
  if (!SLUG.test(slug)) return fail(422, "invalid_query", { detail: "environment is an environment slug, such as production." });
  const minutesRaw = Number(params.get("minutes") ?? API_DEFAULT_MINUTES);
  if (!Number.isInteger(minutesRaw) || minutesRaw < SLOT_MIN_MINUTES || minutesRaw > SLOT_MAX_MINUTES) {
    return fail(422, "invalid_query", { detail: `minutes is a whole number from ${SLOT_MIN_MINUTES} to ${SLOT_MAX_MINUTES}.` });
  }
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const now = new Date();
  const read = await readEnvironmentSlots(auth.organizationId, slug, now);
  if (read === "not_found") return fail(404, "environment_not_found");
  if (!read) return fail(503, "deploy_calendar_unavailable");
  const ownerId = actor.actor.userId;
  const openings = suggestOpenings({ environment: read.environment, minutes: minutesRaw, from: now, slots: read.slots, policy: read.policy, limit: 3, days: 7 });
  return NextResponse.json({
    ok: true,
    data: {
      environment: { slug: read.environment.slug, name: read.environment.name, slotRequired: read.environment.slotRequired === true },
      standing: slotStanding({ environment: read.environment, slots: read.slots, ownerId, now }),
      slots: read.slots.map((s) => apiSlot(s, read.environment.slug, ownerId, now)),
      openings,
      readAt: now.toISOString(),
    },
  }, { headers: noStore });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:slots", "POST /api/v1/deploy-slots");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const now = new Date();
  const parsed = parseApiSlotRequest(body.value, now);
  if (!parsed.ok) return parsed.error === "environment_required" ? fail(422, "invalid_payload", { detail: "environment is required." }) : fail(422, parsed.error, { detail: parsed.detail });
  const r = parsed.value;
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const [env, key] = await Promise.all([
    prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug: r.environment }, select: { id: true, slug: true } }).catch(() => undefined),
    prisma.apiKey.findFirst({ where: { id: auth.apiKeyId, organizationId: auth.organizationId }, select: { name: true } }).catch(() => null),
  ]);
  if (env === undefined) return fail(503, "deploy_calendar_unavailable");
  if (!env) return fail(404, "environment_not_found");
  const placement = r.placement;
  const startsAt = placement.kind === "at" ? placement.startsAt : now;
  const endsAt = placement.kind === "at" ? placement.endsAt : new Date(now.getTime() + placement.minutes * 60_000);
  const result = await bookSlot({
    organizationId: auth.organizationId, userId: actor.actor.userId, now,
    body: { environmentId: env.id, title: r.title, repositoryFullName: r.repository ?? undefined, ref: r.ref ?? undefined, note: r.note ?? undefined, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
    via: { apiKeyId: auth.apiKeyId, apiKeyName: key?.name?.slice(0, 60) ?? null },
    reuseByTitle: true,
    ...(placement.kind === "next" ? { next: { minutes: placement.minutes } } : {}),
  });
  if (!result.ok) return fail(result.status, result.error);
  return NextResponse.json({
    ok: true,
    data: {
      slot: apiSlot(result.slot, env.slug, actor.actor.userId, now),
      verdict: result.check.verdict,
      warnings: bookingWarnings(result.check),
      reused: result.reused === true,
    },
  }, { status: result.reused ? 200 : 201, headers: noStore });
}
