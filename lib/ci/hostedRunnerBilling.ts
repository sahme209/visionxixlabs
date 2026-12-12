import "server-only";
import { prisma } from "@/lib/db";
import { reserveAICredits, releaseAICreditReservation } from "@/lib/billing/aiCreditReservation";
import { awsCostCents, hostedSpeed, type HoldError, type HostedSpeed } from "./hostedRunners";

/**
 * V19-hosted runs are paid from the same prepaid balance as AI credit: one balance, one statement.
 *
 *   hold   — before a run may start, the most it can cost is reserved from the balance through the
 *            same admission every AI request uses (pool, workspace spending limit, overdue invoice).
 *   alive  — a hold lives five minutes; the every-minute cron renews the holds of runs still waiting
 *            or running, so a long run keeps its money reserved and a stopped cron lets it lapse.
 *   settle — when the run ends, one usage record (provider "v19_hosted_runner", the speed as model)
 *            carries the exact charge and the hold closes at that amount. Idempotent by the job.
 *   release— a run that ran elsewhere, or never ran, gives its hold back.
 */
export const HOSTED_USAGE_PROVIDER = "v19_hosted_runner";
const HOLD_TTL_MS = 5 * 60 * 1000;
export const holdKey = (ciJobId: string) => `hosted_run_${ciJobId}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 200);
const usageId = (ciJobId: string) => `hosted_run:${ciJobId}`;

export interface HostedBilling {
  hold(organizationId: string, ciJobId: string, cents: number): Promise<{ ok: true } | { ok: false; error: HoldError }>;
  /** Renews these runs' holds; returns the job ids whose hold is still reserved. */
  keepAlive(organizationId: string, ciJobIds: string[], now: Date): Promise<Set<string>>;
  settle(input: { organizationId: string; ciJobId: string; speed: HostedSpeed; cents: number; seconds: number; reason: string; now: Date }): Promise<boolean>;
  release(organizationId: string, ciJobId: string, now: Date): Promise<void>;
}

export const balanceBilling: HostedBilling = {
  async hold(organizationId, ciJobId, cents) {
    const res = await reserveAICredits(prisma, { organizationId, idempotencyKey: holdKey(ciJobId), reservedCents: cents, correlationId: usageId(ciJobId) });
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  },

  async keepAlive(organizationId, ciJobIds, now) {
    if (!ciJobIds.length) return new Set();
    const keys = ciJobIds.map(holdKey);
    await prisma.aIUsageReservation.updateMany({
      where: { organizationId, idempotencyKey: { in: keys }, status: "reserved", usageEventId: null, expiresAt: { gt: now } },
      data: { expiresAt: new Date(now.getTime() + HOLD_TTL_MS) },
    });
    const alive = await prisma.aIUsageReservation.findMany({ where: { organizationId, idempotencyKey: { in: keys }, status: "reserved", expiresAt: { gt: now } }, select: { idempotencyKey: true } });
    const aliveKeys = new Set(alive.map((r) => r.idempotencyKey));
    return new Set(ciJobIds.filter((id) => aliveKeys.has(holdKey(id))));
  },

  async settle({ organizationId, ciJobId, speed, cents, seconds, reason, now }) {
    try {
      return await prisma.$transaction(async (tx) => {
        const hold = await tx.aIUsageReservation.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: holdKey(ciJobId) } } });
        if (cents <= 0) {
          if (hold && hold.status === "reserved") await tx.aIUsageReservation.updateMany({ where: { id: hold.id, status: "reserved" }, data: { status: "released", releasedAt: now } });
          return true;
        }
        const event = await tx.usageEvent.upsert({
          where: { externalUsageId: usageId(ciJobId) },
          create: {
            organizationId, externalUsageId: usageId(ciJobId), eventKind: "ai_invocation", provider: HOSTED_USAGE_PROVIDER, model: speed,
            costCents: awsCostCents(hostedSpeed(speed), seconds), billedCents: cents, billingStatus: "settled", correlationId: usageId(ciJobId),
            metadata: { kind: "hosted_test_run", ciJobId, seconds, reason }, createdAt: now,
          },
          update: {},
        });
        if (event.organizationId !== organizationId || event.billedCents !== cents) return false;
        // The hold closes at the charge; it never exceeds the hold (the store caps the charge first).
        if (hold && hold.status === "reserved" && hold.reservedCents >= cents) {
          await tx.aIUsageReservation.updateMany({ where: { id: hold.id, status: "reserved" }, data: { status: "settled", settledCents: cents, usageEventId: event.id, settledAt: now } });
        } else if (hold && hold.status === "reserved") {
          await tx.aIUsageReservation.updateMany({ where: { id: hold.id, status: "reserved" }, data: { status: "released", releasedAt: now } });
        }
        return true;
      });
    } catch {
      return false;
    }
  },

  async release(organizationId, ciJobId, now) {
    const hold = await prisma.aIUsageReservation.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: holdKey(ciJobId) } }, select: { id: true } });
    if (hold) await releaseAICreditReservation(prisma, organizationId, hold.id, now);
  },
};
