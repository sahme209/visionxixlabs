import "server-only";
/**
 * A customer's public status page (/watch/<slug>) built with V19's own /status engine: the same daily bars,
 * "not checked" honesty rule and uptime maths (lib/status/statusHistory.ts), fed by V19 Watch check runs.
 * Only published pages load; nothing private (URLs, repositories, reasons, releases) is ever shown.
 */
import { prisma } from "@/lib/db";
import { dailyBars, uptimeWindowsText, windowUptime, type DayBar } from "@/lib/status/statusHistory";
import { componentStatus, hourVerdictsFromCounts, worstVerdict, type WatchVerdict } from "./watchKernel";
import { serviceHealth } from "./watchStore";
import { loadPublicIncidents } from "./watchPageIncidentStore";
import { headlineWithIncidents, type PublicIncident } from "./watchPageIncidents";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

export interface PublicWatchComponent { name: string; status: ReturnType<typeof componentStatus>; bars: DayBar[]; uptime90: number | null; uptime30: number | null; uptimeText: string | null }
export interface PublicWatchPage { title: string; overall: ReturnType<typeof componentStatus>; components: PublicWatchComponent[]; generatedAt: string; incidents: { open: PublicIncident[]; past: PublicIncident[] } | null }

export async function loadPublicWatchPage(slug: string, now = new Date()): Promise<PublicWatchPage | null> {
  if (!SLUG_RE.test(slug)) return null;
  const page = await prisma.watchStatusPage.findUnique({ where: { slug } });
  if (!page || !page.published) return null;
  const services = await prisma.watchService.findMany({ where: { organizationId: page.organizationId, id: { in: page.serviceIds } } });
  const ordered = page.serviceIds.map((id) => services.find((s) => s.id === id)).filter((s): s is (typeof services)[number] => Boolean(s));
  const since = new Date(now.getTime() - 90 * 86_400_000);
  const counts = ordered.length ? await prisma.$queryRaw<Array<{ serviceId: string; hour: Date; runs: bigint; failed: bigint }>>`
    SELECT "serviceId", date_trunc('hour', "at") AS hour, count(*) AS runs, count(*) FILTER (WHERE NOT "ok") AS failed
    FROM "WatchSample" WHERE "serviceId" = ANY(${ordered.map((s) => s.id)}) AND "at" >= ${since}
    GROUP BY 1, 2` : [];
  const verdicts: WatchVerdict[] = [];
  const components = await Promise.all(ordered.map(async (s) => {
    const rows = counts.filter((c) => c.serviceId === s.id).map((c) => ({ hour: new Date(c.hour), runs: Number(c.runs), failed: Number(c.failed) }));
    const bars = dailyBars(hourVerdictsFromCounts(rows), [], now, 90);
    const verdict = (await serviceHealth(s, now).catch(() => null))?.health.verdict ?? "unknown";
    verdicts.push(verdict);
    return { name: s.name, status: componentStatus(verdict), bars, uptime90: windowUptime(bars, now, 90).operationalPercent, uptime30: windowUptime(bars, now, 30).operationalPercent, uptimeText: windowUptime(bars, now, 90).operationalPercent === null ? null : uptimeWindowsText(bars, now, [30, 90]) };
  }));
  const incidents = await loadPublicIncidents(page.id, new Map(ordered.map((s) => [s.id, s.name])), now);
  // An open incident a person posted outranks a green measurement: the headline never says "all operational" under it.
  const overall = headlineWithIncidents(componentStatus(worstVerdict(verdicts)), incidents?.open ?? []);
  return { title: page.title, overall, components, generatedAt: now.toISOString(), incidents };
}
