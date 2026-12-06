import "server-only";

import { prisma } from "@/lib/db";
import { revertFlipAutomatically } from "./flagStore";

/**
 * The hook a release-health signal calls to protect V19 Flags rollouts.
 *
 * V19 Watch judges flag changes itself (lib/flags/v19/watchBridge.ts, per flag change, on data since its first
 * step). This environment-wide hook is for a customer's own monitoring, through POST /api/v1/flags/signals
 * (scope flags:flip), where V19 has no Watch service to judge with. Every flag change in that environment
 * that is rolling out, or finished its last step within WATCH_MINUTES_AFTER_LAST_STEP, and has automatic
 * revert on, is returned to what it served before. Only "unhealthy" acts; "degraded" is recorded by the caller.
 */

export const HEALTH_VERDICTS = ["healthy", "degraded", "unhealthy"] as const;
export type HealthVerdict = (typeof HEALTH_VERDICTS)[number];
export const SIGNAL_SOURCES = ["v19_watch", "api"] as const;
export type SignalSource = (typeof SIGNAL_SOURCES)[number];

export interface ReleaseHealthSignal {
  organizationId: string;
  environmentId: string;
  verdict: HealthVerdict;
  source: SignalSource;
  /** Short reasons, such as "5xx rate 4.1% vs 0.3% before". */
  reasons: string[];
  /** Limit the revert to these flag keys; empty means every watched flag change in the environment. */
  flagKeys?: string[];
  at: Date;
}

const SOURCE_LABEL: Record<SignalSource, string> = { v19_watch: "V19 Watch", api: "your monitoring" };

export async function handleHealthSignal(signal: ReleaseHealthSignal): Promise<{ reverted: string[] }> {
  if (signal.verdict !== "unhealthy") return { reverted: [] };
  const flagIds = signal.flagKeys?.length
    ? (await prisma.v19Flag.findMany({ where: { organizationId: signal.organizationId, key: { in: signal.flagKeys } }, select: { id: true } })).map((f) => f.id)
    : null;
  const flips = await prisma.v19FlagFlip.findMany({
    where: {
      organizationId: signal.organizationId, environmentId: signal.environmentId, autoRevert: true, currentStep: { gte: 0 },
      ...(flagIds ? { flagId: { in: flagIds } } : {}),
      // Applied flips stay watched until nextStepAt (set to the end of the watch window after the last step).
      OR: [{ status: "rolling_out" }, { status: "applied", nextStepAt: { gt: signal.at } }],
    },
    select: { id: true }, take: 100,
  });
  const reverted: string[] = [];
  for (const f of flips) {
    if (await revertFlipAutomatically(f.id, signal.reasons.slice(0, 5).map((r) => r.slice(0, 200)), SOURCE_LABEL[signal.source], signal.at).catch(() => false)) reverted.push(f.id);
  }
  return { reverted };
}
