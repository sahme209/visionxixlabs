import "server-only";
/**
 * V19 Hosting monthly usage limits (IO): every 15 minutes, from storeTraffic, each app on the reporting server that
 * has a limit gets its month-to-date requests and data sent (hostingUsageStore.appMonthTotals) compared with the
 * limit; a step (50%, 75%, 100%) not yet told this month raises one usage_limit alert. Best-effort.
 * Kernel: hostingUsageLimits.ts.
 */
import { prisma } from "@/lib/db";
import { alertOnUsageLimit } from "@/lib/hosting/hostingAlertsStore";
import { appMonthTotals, limitsOf } from "@/lib/hosting/hostingUsageStore";
import { monthStart, stepsToldIn, usageLimitSummary } from "@/lib/hosting/hostingUsageLimits";

/** Minutes past the hour when limits are checked. */
export const USAGE_CHECK_EVERY_MIN = 15;

export async function checkUsageLimits(organizationId: string, serverId: string, slots: string[], now = new Date()): Promise<void> {
  if (now.getUTCMinutes() % USAGE_CHECK_EVERY_MIN !== 0) return;
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, serverId, slot: { in: [...new Set(slots)] }, appId: { not: null } }, select: { appId: true } });
  for (const appId of new Set(targets.map((t) => t.appId as string))) {
    try {
      const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { alerts: true } });
      if (!app) continue;
      const limits = limitsOf(app.alerts);
      if (limits.monthlyRequests === null && limits.monthlyGb === null) continue;
      const [totals, told] = await Promise.all([
        appMonthTotals(organizationId, appId, now),
        prisma.hostingAlert.findMany({ where: { organizationId, appId, kind: "usage_limit", startedAt: { gte: new Date(monthStart(now.getTime())) } }, select: { summary: true } }),
      ]);
      const next = usageLimitSummary(totals, limits, new Set(told.flatMap((a) => stepsToldIn(a.summary))), now.getTime());
      if (next) await alertOnUsageLimit(organizationId, appId, next.summary, now);
    } catch { /* best-effort */ }
  }
}
