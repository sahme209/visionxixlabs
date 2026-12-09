import "server-only";
/**
 * V19 Hosting custom events (IO): take `v19.track()` events from the /v19/speed.js script on an app's pages and
 * summarize them for the Analytics tab. Kernel: hostingEvents.ts. Switch the intake off with V19_HOSTING_EVENTS=off.
 *
 * An event counts only when the page's own address (its Origin, or Referer without the path) is one of the app's
 * environments' addresses, exactly like Speed Insights. Each app takes at most 600 events a minute per V19 instance.
 */
import { prisma } from "@/lib/db";
import { ANALYTICS_RANGES, type AnalyticsRange } from "@/lib/hosting/hostingAnalytics";
import { EVENTS_RETENTION_MS, summarizeEvents, type EventBeacon } from "@/lib/hosting/hostingEvents";
import { hostAllowed } from "@/lib/hosting/hostingVitals";
import { appHosts } from "@/lib/hosting/hostingVitalsStore";

const TIER_ORDER = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PER_MINUTE = 600;
const budget = new Map<string, { minute: number; used: number }>();
let lastPrune = 0;

/** Stores one event when it came from one of the app's addresses. Returns whether it was kept. */
export async function recordEvent(beacon: EventBeacon, host: string | null, now = new Date()): Promise<boolean> {
  if (process.env.V19_HOSTING_EVENTS === "off" || !ID_RE.test(beacon.appId)) return false;
  const app = await appHosts(beacon.appId, now.getTime());
  if (!app) return false;
  const target = app.targets.find((t) => hostAllowed(host, t.hosts));
  if (!target) return false;
  const minute = Math.floor(now.getTime() / 60_000);
  const b = budget.get(beacon.appId);
  const used = b && b.minute === minute ? b.used : 0;
  if (used >= PER_MINUTE) return false;
  if (budget.size > 5000) budget.clear();
  budget.set(beacon.appId, { minute, used: used + 1 });
  await prisma.hostingEventSample.create({ data: {
    organizationId: app.organizationId, appId: beacon.appId, environmentId: target.environmentId, at: now,
    name: beacon.name, path: beacon.path, device: beacon.device, props: beacon.props,
  } });
  // Old events go at most every 10 minutes per instance.
  if (now.getTime() - lastPrune > 600_000) {
    lastPrune = now.getTime();
    await prisma.hostingEventSample.deleteMany({ where: { at: { lt: new Date(now.getTime() - EVENTS_RETENTION_MS) } } }).catch(() => undefined);
  }
  return true;
}

/** One app's custom events for an environment ("all" = every environment), over 24h, 7d or 30d. */
export async function appEvents(organizationId: string, appId: string, range: AnalyticsRange, environmentId: string | "all" | null, now = new Date()) {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true } });
  if (!app) return null;
  const targets = await prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { environmentId: true } });
  const envs = targets.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, tier: true } }) : [];
  const environments = envs.sort((a, b) => TIER_ORDER.indexOf(b.tier) - TIER_ORDER.indexOf(a.tier)).map((e) => ({ id: e.id, name: e.name, tier: e.tier }));
  const chosen = environmentId === "all" ? "all" : environments.find((e) => e.id === environmentId)?.id ?? environments[0]?.id ?? "all";
  const span = ANALYTICS_RANGES[range].ms;
  const from = new Date(now.getTime() - span);
  const envWhere = chosen === "all" ? {} : { environmentId: chosen };
  const [rows, before] = await Promise.all([
    prisma.hostingEventSample.findMany({
      where: { organizationId, appId, at: { gt: from }, ...envWhere },
      orderBy: { at: "desc" }, take: 50_000, select: { name: true, path: true, props: true },
    }),
    prisma.hostingEventSample.groupBy({
      by: ["name"], where: { organizationId, appId, at: { gt: new Date(from.getTime() - span), lte: from }, ...envWhere }, _count: { _all: true },
    }),
  ]);
  const previous = before.map((b) => ({ name: b.name, count: b._count._all }));
  return { range, environmentId: chosen, environments, capped: rows.length === 50_000, ...summarizeEvents(rows, previous) };
}
