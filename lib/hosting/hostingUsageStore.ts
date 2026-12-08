import "server-only";
/**
 * V19 Hosting usage (IO): reads one app's traffic and deploys for the cockpit's Usage tab. Kernel: hostingUsage.ts.
 *
 * Days still inside the per-minute retention are summed from HostingSlotSample (exact, and available for days before
 * daily totals were kept); older days come from HostingUsageDay, which storeTraffic adds to every minute.
 */
import { prisma } from "@/lib/db";
import { TRAFFIC_RETENTION_MS } from "@/lib/hosting/hostingOps";
import { dayStart, mergeSources, summarizeUsage, USAGE_RANGES, type SlotDay, type UsageGroup, type UsageRange, type UsageRollout } from "@/lib/hosting/hostingUsage";
import { storedSettingsOf } from "@/lib/hosting/hostingAlerts";
import { meterSentence, monthMeters, monthStart, type MonthTotals, type UsageLimits } from "@/lib/hosting/hostingUsageLimits";

const DAY = 86_400_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TIER_ORDER = ["prod", "preprod", "stage", "uat", "qa", "test", "dev"];
const PREVIEW_KINDS = ["preview", "upload", "snapshot"];

type SampleDay = { slot: string; day: Date; requests: bigint | number | null; bytesOut: number | null; status4xx: bigint | number | null; status5xx: bigint | number | null };

/** Each slot's totals per UTC day in [from, to), one source per day. */
async function slotDays(organizationId: string, slots: string[], from: number, to: number, now: number): Promise<SlotDay[]> {
  if (!slots.length || from >= to) return [];
  const samplesFrom = Math.max(from, dayStart(now - TRAFFIC_RETENTION_MS));
  const [samples, daily] = await Promise.all([
    samplesFrom < to
      ? prisma.$queryRaw<SampleDay[]>`SELECT "slot", date_trunc('day', "at") AS "day", SUM("requests") AS "requests", SUM("bytesOut") AS "bytesOut", SUM("status4xx") AS "status4xx", SUM("status5xx") AS "status5xx"
          FROM "HostingSlotSample" WHERE "organizationId" = ${organizationId} AND "slot" = ANY(${slots}) AND "at" >= ${new Date(samplesFrom)} AND "at" < ${new Date(to)} GROUP BY 1, 2`
      : Promise.resolve([] as SampleDay[]),
    prisma.hostingUsageDay.findMany({ where: { organizationId, slot: { in: slots }, day: { gte: new Date(from), lt: new Date(to) } }, select: { slot: true, day: true, requests: true, bytesOut: true, status4xx: true, status5xx: true } }),
  ]);
  const fromSamples: SlotDay[] = samples.map((r) => ({ slot: r.slot, day: dayStart(new Date(r.day).getTime()), requests: Number(r.requests ?? 0), bytesOut: Number(r.bytesOut ?? 0), status4xx: Number(r.status4xx ?? 0), status5xx: Number(r.status5xx ?? 0) }));
  const fromDaily: SlotDay[] = daily.map((r) => ({ slot: r.slot, day: dayStart(r.day.getTime()), requests: r.requests, bytesOut: r.bytesOut, status4xx: r.status4xx, status5xx: r.status5xx }));
  return mergeSources(fromSamples, fromDaily, now, TRAFFIC_RETENTION_MS);
}

/** Every slot that serves the app: its environments and every preview, upload and release address. */
async function appSlots(organizationId: string, appId: string): Promise<string[]> {
  const [targets, previews] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { slot: true } }),
    prisma.hostingRollout.findMany({ where: { appId, organizationId, kind: { in: PREVIEW_KINDS } }, select: { slot: true }, distinct: ["slot"] }),
  ]);
  return [...new Set([...targets, ...previews].map((t) => t.slot))];
}

/** Requests and data the whole app served this calendar month (UTC) so far, all environments and previews together. */
export async function appMonthTotals(organizationId: string, appId: string, now = new Date(), slots?: string[]): Promise<MonthTotals> {
  const nowMs = now.getTime();
  const rows = await slotDays(organizationId, slots ?? (await appSlots(organizationId, appId)), monthStart(nowMs), dayStart(nowMs) + DAY, nowMs);
  return rows.reduce((t, r) => ({ requests: t.requests + r.requests, bytesOut: t.bytesOut + r.bytesOut }), { requests: 0, bytesOut: 0 });
}

export function limitsOf(rawAlerts: unknown): UsageLimits {
  const r = storedSettingsOf(rawAlerts).rules;
  return { monthlyRequests: r.monthlyRequests, monthlyGb: r.monthlyGb };
}

/** One app's usage over 7, 30 or 90 days, by day and by environment (previews together). Null when the app isn't the workspace's. */
export async function appUsage(organizationId: string, appId: string, range: UsageRange, now = new Date()) {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true, alerts: true } });
  if (!app) return null;
  const nowMs = now.getTime();
  const n = USAGE_RANGES[range];
  const from = dayStart(nowMs) - (n - 1) * DAY;
  const to = dayStart(nowMs) + DAY;

  const [targets, previewSlots] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { slot: true, environmentId: true } }),
    prisma.hostingRollout.findMany({ where: { appId, organizationId, kind: { in: PREVIEW_KINDS } }, select: { slot: true }, distinct: ["slot"] }),
  ]);
  const envs = targets.length ? await prisma.environment.findMany({ where: { id: { in: [...new Set(targets.map((t) => t.environmentId))] }, organizationId }, select: { id: true, name: true, tier: true } }) : [];
  const rank = (tier: string) => { const i = TIER_ORDER.indexOf(String(tier).toLowerCase()); return i < 0 ? TIER_ORDER.length : i; };
  const groups: UsageGroup[] = envs
    .sort((a, b) => rank(a.tier) - rank(b.tier) || a.name.localeCompare(b.name))
    .map((e) => ({ key: e.id, name: e.name, slots: targets.filter((t) => t.environmentId === e.id).map((t) => t.slot) }));
  if (previewSlots.length) groups.push({ key: "previews", name: "Previews", slots: previewSlots.map((p) => p.slot) });
  const slots = [...new Set(groups.flatMap((g) => g.slots))];

  const [firstDaily, firstSample] = slots.length ? await Promise.all([
    prisma.hostingUsageDay.findFirst({ where: { organizationId, slot: { in: slots } }, orderBy: { day: "asc" }, select: { day: true } }),
    prisma.hostingSlotSample.findFirst({ where: { organizationId, slot: { in: slots } }, orderBy: { at: "asc" }, select: { at: true } }),
  ]) : [null, null];
  const firsts = [firstDaily?.day.getTime(), firstSample?.at.getTime()].filter((v): v is number => typeof v === "number");
  const firstCountedDay = firsts.length ? dayStart(Math.min(...firsts)) : null;

  const prevFrom = from - n * DAY;
  const [rows, previousRows, rollouts] = await Promise.all([
    slotDays(organizationId, slots, from, to, nowMs),
    firstCountedDay !== null && firstCountedDay <= prevFrom ? slotDays(organizationId, slots, prevFrom, from, nowMs) : Promise.resolve(null),
    prisma.hostingRollout.findMany({ where: { appId, organizationId, createdAt: { gte: new Date(from), lt: new Date(to) } }, select: { slot: true, kind: true, status: true, createdAt: true, buildStats: true }, take: 5000 }),
  ]);
  const usageRollouts: UsageRollout[] = rollouts.map((r) => {
    const s = r.buildStats && typeof r.buildStats === "object" && !Array.isArray(r.buildStats) ? (r.buildStats as { seconds?: unknown }).seconds : null;
    return { slot: r.slot, kind: r.kind, status: r.status, createdAt: r.createdAt, buildSeconds: typeof s === "number" && Number.isFinite(s) && s >= 0 ? s : null };
  });
  const summary = summarizeUsage({ range, now: nowMs, rows, previousRows, rollouts: usageRollouts, groups, firstCountedDay });
  // This month (UTC) against the limits, read apart from the range so a 7-day view still shows the whole month.
  const month = await appMonthTotals(organizationId, appId, now, slots).catch(() => null);
  const meters = month ? monthMeters(month, limitsOf(app.alerts), nowMs).map((m) => ({ ...m, sentence: meterSentence(m, nowMs) })) : null;
  return { ...summary, month: meters ? { from: new Date(monthStart(nowMs)).toISOString().slice(0, 10), meters } : null };
}
