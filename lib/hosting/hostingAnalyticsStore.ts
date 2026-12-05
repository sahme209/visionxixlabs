import "server-only";
/**
 * V19 Hosting web analytics (IO): store the per-minute samples a server reports and summarize them per app and
 * environment for the cockpit's Analytics tab.
 */
import { prisma } from "@/lib/db";
import { ANALYTICS_RANGES, ANALYTICS_RETENTION_MS, summarizeAnalytics, type AnalyticsRange, type AnalyticsSample } from "@/lib/hosting/hostingAnalytics";

const TIER_ORDER = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Record samples for slots this server really hosts (`owned`). Old samples are pruned every 10 minutes. */
export async function storeAnalytics(server: { id: string; organizationId: string }, samples: AnalyticsSample[], owned: Set<string>, now: Date): Promise<void> {
  const data = samples.filter((s) => owned.has(s.slot) && s.pageViews > 0).map((s) => ({
    organizationId: server.organizationId, serverId: server.id, slot: s.slot, at: now, pageViews: s.pageViews, visitors: s.visitors,
    topPages: s.topPages, referrers: s.referrers, devices: s.devices, browsers: s.browsers, os: s.os,
  }));
  if (data.length) await prisma.hostingAnalyticsSample.createMany({ data });
  if (now.getMinutes() % 10 === 0) await prisma.hostingAnalyticsSample.deleteMany({ where: { serverId: server.id, at: { lt: new Date(now.getTime() - ANALYTICS_RETENTION_MS) } } });
}

/** One app's analytics for an environment ("all" = every environment), over 24h, 7d or 30d. */
export async function appAnalytics(organizationId: string, appId: string, range: AnalyticsRange, environmentId: string | "all" | null, now = new Date()) {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true } });
  if (!app) return null;
  const targets = await prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { slot: true, environmentId: true } });
  const envs = targets.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, tier: true } }) : [];
  const environments = envs.sort((a, b) => TIER_ORDER.indexOf(b.tier) - TIER_ORDER.indexOf(a.tier)).map((e) => ({ id: e.id, name: e.name, tier: e.tier }));
  // Default: the app's most production-like environment.
  const chosen = environmentId === "all" ? "all" : environments.find((e) => e.id === environmentId)?.id ?? environments[0]?.id ?? "all";
  const slots = targets.filter((t) => chosen === "all" || t.environmentId === chosen).map((t) => t.slot);
  const { ms } = ANALYTICS_RANGES[range];
  const from = new Date(now.getTime() - 2 * ms);
  const rows = slots.length ? await prisma.hostingAnalyticsSample.findMany({ where: { organizationId, slot: { in: slots }, at: { gt: from } }, orderBy: { at: "asc" }, take: 50_000, select: { at: true, pageViews: true, visitors: true, topPages: true, referrers: true, devices: true, browsers: true, os: true } }) : [];
  const split = now.getTime() - ms;
  const summary = summarizeAnalytics(rows.filter((r) => r.at.getTime() > split), rows.filter((r) => r.at.getTime() <= split), range, now);
  return { range, environmentId: chosen, environments, ...summary };
}
