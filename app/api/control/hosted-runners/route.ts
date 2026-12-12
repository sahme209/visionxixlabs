/**
 * GET  /api/control/hosted-runners   Whether V19-hosted runners can be used here, the workspace's switch,
 *                                    speed and monthly limit, this month's money and the last charged runs.
 * POST /api/control/hosted-runners   (same origin, owners and admins) { enabled, speed, monthlyLimitCents }
 *
 * While V19 does not offer hosted runners (V19_HOSTED_RUNNERS off) GET says `live: false` and POST is
 * refused, so the page shows nothing and nobody can switch on something V19 can't run.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { HOSTED_RUNNERS, HOSTED_SPEEDS, hostedRunnersLive, isHostedSpeed, limitMeter, rateLabel, validMonthlyLimit } from "@/lib/ci/hostedRunners";
import { hostedMoney } from "@/lib/ci/hostedRunnerStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!hostedRunnersLive()) return NextResponse.json({ ok: true, data: { live: false } }, { headers: noStore });
  try {
    const now = new Date();
    const [setting, money, charges] = await Promise.all([
      prisma.hostedRunnerSetting.findUnique({ where: { organizationId: ctx.organizationId } }),
      hostedMoney(ctx.organizationId, now),
      prisma.hostedRunCharge.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
    const jobs = charges.length ? await prisma.ciJob.findMany({ where: { id: { in: charges.map((c) => c.ciJobId) } }, select: { id: true, owner: true, name: true, commitSha: true } }) : [];
    const jobOf = new Map(jobs.map((j) => [j.id, j] as const));
    const limit = setting?.monthlyLimitCents ?? HOSTED_RUNNERS.defaultMonthlyLimitCents;
    return NextResponse.json({
      ok: true,
      data: {
        live: true,
        canManage: ctx.isAdmin,
        enabled: Boolean(setting?.enabled),
        speed: setting && isHostedSpeed(setting.speed) ? setting.speed : "standard",
        monthlyLimitCents: limit,
        limits: { min: HOSTED_RUNNERS.minMonthlyLimitCents, max: HOSTED_RUNNERS.maxMonthlyLimitCents },
        speeds: HOSTED_SPEEDS.map((s) => ({ speed: s.speed, label: s.label, cpus: s.cpus, memoryGb: s.memoryGb, rate: rateLabel(s) })),
        money,
        meter: limitMeter(money.spentCents, money.heldCents, limit),
        charges: charges.map((c) => {
          const job = jobOf.get(c.ciJobId);
          return { ciJobId: c.ciJobId, repository: job ? `${job.owner}/${job.name}` : null, commitSha: job?.commitSha ?? null, status: c.status, cents: c.cents, holdCents: c.holdCents, sentence: c.sentence, at: (c.settledAt ?? c.createdAt).toISOString() };
        }),
      },
    }, { headers: noStore });
  } catch {
    return fail("hosted_runners_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  if (!hostedRunnersLive()) return fail("hosted_runners_not_offered", 409);
  const body = await req.json().catch(() => null) as { enabled?: unknown; speed?: unknown; monthlyLimitCents?: unknown } | null;
  if (!body || typeof body.enabled !== "boolean" || !isHostedSpeed(body.speed) || !validMonthlyLimit(body.monthlyLimitCents)) return fail("invalid_payload", 400);
  const data = { enabled: body.enabled, speed: body.speed, monthlyLimitCents: body.monthlyLimitCents, updatedByUserId: ctx.userId };
  try {
    const before = await prisma.hostedRunnerSetting.findUnique({ where: { organizationId: ctx.organizationId } });
    await prisma.hostedRunnerSetting.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, ...data }, update: data });
    try {
      await auditRecord({
        organizationId: ctx.organizationId as OrganizationId, actorUserId: ctx.userId as UserId, action: "hosted_runner.setting_changed", outcome: "success",
        entityRef: `hosted_runner_setting:${ctx.organizationId}`, correlationId: randomUUID() as CorrelationId,
        detail: { enabled: data.enabled, speed: data.speed, monthlyLimitCents: data.monthlyLimitCents, before: before ? { enabled: before.enabled, speed: before.speed, monthlyLimitCents: before.monthlyLimitCents } : null },
      });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return fail("hosted_runners_unavailable", 503);
  }
}
