import "server-only";
/**
 * V19 Hosting Speed Insights (IO): take measurements from the /v19/speed.js script on an app's pages, and summarize
 * them for the cockpit's Speed tab. Kernel: hostingVitals.ts. Switch the intake off with V19_HOSTING_SPEED=off.
 *
 * A measurement counts only when the page's own address (its Origin, or Referer without the path) is one of the
 * app's environments' addresses: its custom domains or its default address. Previews and anything else are dropped.
 * Each app takes at most 1,200 measurements a minute per V19 instance; the rest are dropped.
 */
import { prisma } from "@/lib/db";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost } from "@/lib/hosting/hostingPlatform";
import { ANALYTICS_RANGES, type AnalyticsRange } from "@/lib/hosting/hostingAnalytics";
import { hostAllowed, summarizeVitals, VITALS_RETENTION_MS, type Beacon } from "@/lib/hosting/hostingVitals";

const TIER_ORDER = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PER_MINUTE = 1200;

type AppHosts = { organizationId: string; targets: Array<{ environmentId: string; hosts: string[] }>; until: number };
const hostsCache = new Map<string, AppHosts | null>();
const budget = new Map<string, { minute: number; used: number }>();
let lastPrune = 0;

export async function appHosts(appId: string, now: number): Promise<AppHosts | null> {
  const cached = hostsCache.get(appId);
  if (cached !== undefined && (cached === null ? false : cached.until > now)) return cached;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId }, select: { id: true, organizationId: true } });
  if (!app) { hostsCache.set(appId, null); setTimeout(() => hostsCache.delete(appId), 60_000).unref?.(); return null; }
  const targets = await prisma.hostingTarget.findMany({ where: { appId, organizationId: app.organizationId }, select: { environmentId: true, slot: true, domains: true, serverId: true } });
  const servers = targets.length ? await prisma.hostingServer.findMany({ where: { id: { in: targets.map((t) => t.serverId) }, organizationId: app.organizationId }, select: { id: true, facts: true } }) : [];
  const ipOf = new Map(servers.map((s) => [s.id, cleanFacts(s.facts).publicIp]));
  const value: AppHosts = {
    organizationId: app.organizationId,
    targets: targets.map((t) => ({ environmentId: t.environmentId, hosts: [...t.domains, defaultHost(t.slot, ipOf.get(t.serverId)) ?? ""].filter(Boolean) })),
    until: now + 60_000,
  };
  if (hostsCache.size > 2000) hostsCache.clear();
  hostsCache.set(appId, value);
  return value;
}

/** The host of the page that sent the beacon: Origin first, else the Referer's host. */
export function pageHost(origin: string | null, referer: string | null): string | null {
  for (const v of [origin, referer]) {
    if (!v || v === "null") continue;
    try { return new URL(v).host; } catch { /* next */ }
  }
  return null;
}

/** Stores one beacon's measurements when it came from one of the app's addresses. Returns how many were kept. */
export async function recordVitals(beacon: Beacon, host: string | null, now = new Date()): Promise<number> {
  if (process.env.V19_HOSTING_SPEED === "off" || !ID_RE.test(beacon.appId)) return 0;
  const app = await appHosts(beacon.appId, now.getTime());
  if (!app) return 0;
  const target = app.targets.find((t) => hostAllowed(host, t.hosts));
  if (!target) return 0;
  const minute = Math.floor(now.getTime() / 60_000);
  const b = budget.get(beacon.appId);
  const used = b && b.minute === minute ? b.used : 0;
  const take = Math.max(0, Math.min(beacon.metrics.length, PER_MINUTE - used));
  if (budget.size > 5000) budget.clear();
  budget.set(beacon.appId, { minute, used: used + take });
  if (!take) return 0;
  await prisma.hostingVitalSample.createMany({ data: beacon.metrics.slice(0, take).map((m) => ({
    organizationId: app.organizationId, appId: beacon.appId, environmentId: target.environmentId, at: now, path: beacon.path, metric: m.name, value: m.value, device: beacon.device,
  })) });
  // Old measurements go at most every 10 minutes per instance.
  if (now.getTime() - lastPrune > 600_000) {
    lastPrune = now.getTime();
    await prisma.hostingVitalSample.deleteMany({ where: { at: { lt: new Date(now.getTime() - VITALS_RETENTION_MS) } } }).catch(() => undefined);
  }
  return take;
}

/** One app's Speed Insights for an environment ("all" = every environment), over 24h, 7d or 30d. */
export async function appVitals(organizationId: string, appId: string, range: AnalyticsRange, environmentId: string | "all" | null, now = new Date()) {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true } });
  if (!app) return null;
  const targets = await prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { environmentId: true } });
  const envs = targets.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, tier: true } }) : [];
  const environments = envs.sort((a, b) => TIER_ORDER.indexOf(b.tier) - TIER_ORDER.indexOf(a.tier)).map((e) => ({ id: e.id, name: e.name, tier: e.tier }));
  const chosen = environmentId === "all" ? "all" : environments.find((e) => e.id === environmentId)?.id ?? environments[0]?.id ?? "all";
  const from = new Date(now.getTime() - ANALYTICS_RANGES[range].ms);
  const rows = await prisma.hostingVitalSample.findMany({
    where: { organizationId, appId, at: { gt: from }, ...(chosen === "all" ? {} : { environmentId: chosen }) },
    orderBy: { at: "desc" }, take: 50_000, select: { path: true, metric: true, value: true, device: true },
  });
  return { range, environmentId: chosen, environments, capped: rows.length === 50_000, ...summarizeVitals(rows) };
}
