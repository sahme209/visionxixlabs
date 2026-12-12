/**
 * GET  /api/control/hosted-runners   Whether V19-hosted runners can be used here, the workspace's switch,
 *                                    speed and monthly limit, this month's money and the last charged runs.
 * POST /api/control/hosted-runners   (same origin, owners and admins) { enabled, speed, monthlyLimitCents, mode? }
 *                                    or { action: "start", ciJobId }: start one waiting run on V19's machine
 *                                    (held from the balance, the most it can cost; startHostedRun).
 * GET also lists `waiting`: up to 10 runs waiting for a runner with nothing held yet, each with its price
 * (estimateRun) and the button label (startOfferLabel), so the run's own line can offer it.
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
import { HOSTED_RUNNERS, HOSTED_SPEEDS, estimateRun, hostedRunnersLive, hostedSpeed, isHostedSpeed, limitMeter, rateLabel, startOfferLabel, validMonthlyLimit, type HostedSpeed } from "@/lib/ci/hostedRunners";
import { hostedMoney, isHostedMode, pastRunSeconds, startHostedRun } from "@/lib/ci/hostedRunnerStore";
import { balanceBilling } from "@/lib/ci/hostedRunnerBilling";
import { parsePipeline } from "@/lib/ci/ciKernel";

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
    const speed: HostedSpeed = setting && isHostedSpeed(setting.speed) ? setting.speed : "standard";
    const waiting = setting?.enabled ? await waitingOffers(ctx.organizationId, speed) : [];
    return NextResponse.json({
      ok: true,
      data: {
        live: true,
        canManage: ctx.isAdmin,
        enabled: Boolean(setting?.enabled),
        speed,
        mode: setting && isHostedMode(setting.mode) ? setting.mode : "ask",
        waiting,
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

/** Runs waiting for a runner with nothing held yet, oldest first, each with its price. An unreadable file is left out. */
async function waitingOffers(organizationId: string, speed: HostedSpeed) {
  const jobs = await prisma.ciJob.findMany({ where: { organizationId, status: "queued", cancelRequested: false }, orderBy: { createdAt: "asc" }, take: 10, select: { id: true, owner: true, name: true, pipeline: true } });
  if (!jobs.length) return [];
  const held = new Set((await prisma.hostedRunCharge.findMany({ where: { ciJobId: { in: jobs.map((j) => j.id) }, status: "held" }, select: { ciJobId: true } })).map((c) => c.ciJobId));
  const out: { ciJobId: string; repository: string; label: string; sentence: string; mostCents: number }[] = [];
  for (const job of jobs) {
    if (held.has(job.id)) continue;
    const parsed = parsePipeline(JSON.stringify(job.pipeline));
    if (!parsed.ok) continue;
    const estimate = estimateRun(hostedSpeed(speed), parsed.pipeline, await pastRunSeconds(organizationId, speed, job.owner, job.name));
    out.push({ ciJobId: job.id, repository: `${job.owner}/${job.name}`, label: startOfferLabel(estimate), sentence: estimate.sentence, mostCents: estimate.mostCents });
  }
  return out;
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  if (!hostedRunnersLive()) return fail("hosted_runners_not_offered", 409);
  const body = await req.json().catch(() => null) as { action?: unknown; ciJobId?: unknown; enabled?: unknown; speed?: unknown; monthlyLimitCents?: unknown; mode?: unknown } | null;
  if (body?.action === "start") {
    if (typeof body.ciJobId !== "string" || !body.ciJobId || body.ciJobId.length > 100) return fail("invalid_payload", 400);
    try {
      const started = await startHostedRun(ctx.organizationId, body.ciJobId, ctx.userId, balanceBilling);
      return NextResponse.json(started.ok ? { ok: true, data: { holdCents: started.holdCents, sentence: started.sentence } } : { ok: false, error: started.refusal, sentence: started.sentence, fix: started.fix }, { status: started.ok ? 200 : 409, headers: noStore });
    } catch {
      return fail("hosted_runners_unavailable", 503);
    }
  }
  if (!body || typeof body.enabled !== "boolean" || !isHostedSpeed(body.speed) || !validMonthlyLimit(body.monthlyLimitCents) || (body.mode !== undefined && !isHostedMode(body.mode))) return fail("invalid_payload", 400);
  const data = { enabled: body.enabled, speed: body.speed, monthlyLimitCents: body.monthlyLimitCents, ...(isHostedMode(body.mode) ? { mode: body.mode } : {}), updatedByUserId: ctx.userId };
  try {
    const before = await prisma.hostedRunnerSetting.findUnique({ where: { organizationId: ctx.organizationId } });
    await prisma.hostedRunnerSetting.upsert({ where: { organizationId: ctx.organizationId }, create: { organizationId: ctx.organizationId, ...data }, update: data });
    try {
      await auditRecord({
        organizationId: ctx.organizationId as OrganizationId, actorUserId: ctx.userId as UserId, action: "hosted_runner.setting_changed", outcome: "success",
        entityRef: `hosted_runner_setting:${ctx.organizationId}`, correlationId: randomUUID() as CorrelationId,
        detail: { enabled: data.enabled, speed: data.speed, monthlyLimitCents: data.monthlyLimitCents, mode: isHostedMode(body.mode) ? body.mode : before?.mode ?? "ask", before: before ? { enabled: before.enabled, speed: before.speed, monthlyLimitCents: before.monthlyLimitCents, mode: before.mode } : null },
      });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return fail("hosted_runners_unavailable", 503);
  }
}
