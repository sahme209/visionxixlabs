import "server-only";
/**
 * V19 Hosting request logs (IO): one app's logged requests for the Logs tab, newest first, 200 at a time.
 * Newest first by time (then id), so a minute that arrives late still sorts into place. Kernel: hostingRequestLog.ts. Lines come from HostingRequestSample (written by storeTraffic, kept 3 days).
 */
import { prisma } from "@/lib/db";
import { coverageSentence, cursorOf, RANGE_LABEL, REQUEST_PAGE, REQUEST_RANGES, searchTerms, type KindCounts, type RequestFilters } from "@/lib/hosting/hostingRequestLog";

type Where = NonNullable<NonNullable<Parameters<typeof prisma.hostingRequestSample.findMany>[0]>["where"]>;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TIER_ORDER = ["prod", "preprod", "stage", "uat", "qa", "test", "dev"];
const PREVIEW_KINDS = ["preview", "upload", "snapshot"];

/** One app's environments (production first, then Previews) and which slot belongs to which, for the log views. */
export async function appSlots(organizationId: string, appId: string, environment: string) {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true } });
  if (!app) return null;
  const [targets, previews] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { slot: true, environmentId: true } }),
    prisma.hostingRollout.findMany({ where: { appId, organizationId, kind: { in: PREVIEW_KINDS } }, select: { slot: true }, distinct: ["slot"] }),
  ]);
  const envRows = targets.length ? await prisma.environment.findMany({ where: { id: { in: [...new Set(targets.map((t) => t.environmentId))] }, organizationId }, select: { id: true, name: true, tier: true } }) : [];
  const rank = (tier: string) => { const i = TIER_ORDER.indexOf(String(tier).toLowerCase()); return i < 0 ? TIER_ORDER.length : i; };
  const environments = envRows.sort((a, b) => rank(a.tier) - rank(b.tier) || a.name.localeCompare(b.name)).map((e) => ({ id: e.id, name: e.name }));
  if (previews.length) environments.push({ id: "previews", name: "Previews" });

  const slotEnv = new Map<string, string>();
  /** The environment filter value that shows a slot ("previews" for preview slots). */
  const slotEnvId = new Map<string, string>();
  for (const t of targets) { slotEnv.set(t.slot, envRows.find((e) => e.id === t.environmentId)?.name ?? "Environment"); slotEnvId.set(t.slot, t.environmentId); }
  for (const p of previews) { slotEnv.set(p.slot, "Preview"); slotEnvId.set(p.slot, "previews"); }
  const slots = environment === "all" ? [...slotEnv.keys()]
    : environment === "previews" ? previews.map((p) => p.slot)
    : targets.filter((t) => t.environmentId === environment).map((t) => t.slot);
  return { environments, slotEnv, slotEnvId, slots };
}

export async function appRequests(organizationId: string, appId: string, f: RequestFilters, now = new Date()) {
  const scope = await appSlots(organizationId, appId, f.environment);
  if (!scope) return null;
  const { environments, slotEnv, slots } = scope;

  const from = new Date(now.getTime() - REQUEST_RANGES[f.range]);
  const base: Where = { organizationId, slot: { in: slots }, at: { gte: from } };
  const and: Where[] = [];
  if (f.status === "5xx") and.push({ status: { gte: 500 } });
  if (f.status === "4xx") and.push({ status: { gte: 400, lt: 500 } });
  if (f.status === "slow") and.push({ ms: { gte: 1000 } });
  const s = searchTerms(f.find);
  if (s.status !== null) and.push({ status: s.status });
  if (s.statusClass !== null) and.push({ status: { gte: s.statusClass * 100, lt: s.statusClass * 100 + 100 } });
  if (s.method) and.push({ method: s.method });
  if (s.path) and.push({ path: { contains: s.path, mode: "insensitive" } });
  if (f.before !== null) {
    const at = new Date(f.before.at);
    and.push({ OR: [{ at: { lt: at } }, { at, id: { lt: f.before.id } }] });
  }

  const [rows, kinds, served] = slots.length ? await Promise.all([
    prisma.hostingRequestSample.findMany({ where: { ...base, AND: and }, orderBy: [{ at: "desc" }, { id: "desc" }], take: REQUEST_PAGE + 1, select: { id: true, slot: true, at: true, method: true, path: true, status: true, ms: true, bytes: true, kind: true } }),
    prisma.hostingRequestSample.groupBy({ by: ["kind"], where: base, _count: { _all: true } }),
    prisma.hostingSlotSample.aggregate({ where: { organizationId, slot: { in: slots }, at: { gte: from } }, _sum: { requests: true, status5xx: true, status4xx: true } }).catch(() => null),
  ]) : [[], [], null] as const;

  const counts: KindCounts = { error: 0, client: 0, slow: 0, sample: 0 };
  for (const k of kinds) if (k.kind in counts) counts[k.kind as keyof KindCounts] = k._count._all;
  const totals = served ? { requests: served._sum.requests ?? 0, status5xx: served._sum.status5xx ?? 0, status4xx: served._sum.status4xx ?? 0 } : null;
  const page = rows.slice(0, REQUEST_PAGE);
  return {
    environments,
    lines: page.map((r) => ({ id: r.id.toString(), at: r.at.toISOString(), method: r.method, path: r.path, status: r.status, ms: r.ms, bytes: r.bytes, kind: r.kind, environment: slotEnv.get(r.slot) ?? "", slot: r.slot })),
    next: rows.length > REQUEST_PAGE ? cursorOf(page[page.length - 1]!.at, page[page.length - 1]!.id) : null,
    counts,
    sentence: coverageSentence(counts, totals, RANGE_LABEL[f.range]),
  };
}
