import "server-only";
/**
 * V19 Hosting release health (IO): for an app's newest releases that served an environment on their own, the error
 * lines it printed (HostingRuntimeLog, 3 days), the requests and 5xx answers while it was live (HostingSlotSample,
 * 7 days) and the issues first seen in it (HostingErrorGroup.firstRolloutId), each next to the release before.
 * Kernel: hostingReleaseHealth.ts.
 */
import { prisma } from "@/lib/db";
import { RUNTIME_LOG_RETENTION_MS, TRAFFIC_RETENTION_MS } from "@/lib/hosting/hostingOps";
import {
  compareRelease, coveredSpan, HEALTH_RELEASES, releaseWindows,
  type ReleaseHealth, type ReleaseWindow, type WindowNumbers,
} from "@/lib/hosting/hostingReleaseHealth";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ReleaseHealthView extends ReleaseHealth {
  releaseId: string;
  environmentId: string;
  current: boolean;
  previous: { id: string; commitSha: string } | null;
  issues: Array<{ id: string; title: string; status: string; fingerprint: string; count: number }>;
}

/** Release health for one app's newest releases, keyed by release id; null when the app isn't in this workspace. */
export async function appReleaseHealth(organizationId: string, appId: string, now = new Date()): Promise<Record<string, ReleaseHealthView> | null> {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true } });
  if (!app) return null;
  const [targets, rollouts] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { slot: true, environmentId: true } }),
    prisma.hostingRollout.findMany({
      where: { appId, organizationId, kind: "release", status: "healthy" }, orderBy: { createdAt: "desc" }, take: 60,
      select: { id: true, environmentId: true, commitSha: true, status: true, canaryState: true, startedAt: true, finishedAt: true, canaryEndedAt: true },
    }),
  ]);
  const slotOf = new Map(targets.map((t) => [t.environmentId, t.slot]));
  const envNames = new Map((targets.length ? await prisma.environment.findMany({ where: { id: { in: targets.map((t) => t.environmentId) }, organizationId }, select: { id: true, name: true } }) : []).map((e) => [e.id, e.name]));
  const windows = releaseWindows(rollouts, now).filter((w) => slotOf.has(w.environmentId));
  // The newest releases, plus the one before each so every shown release has something to compare with.
  const shown = windows.slice(0, HEALTH_RELEASES);
  const needed = new Map<string, ReleaseWindow>();
  for (const w of shown) {
    needed.set(w.releaseId, w);
    const prev = w.previousId ? windows.find((x) => x.releaseId === w.previousId) : undefined;
    if (prev) needed.set(prev.releaseId, prev);
  }
  const list = [...needed.values()];
  if (!list.length) return {};

  const logged = list.map((w) => ({ w, span: coveredSpan(w, now, RUNTIME_LOG_RETENTION_MS) })).filter((x): x is { w: ReleaseWindow; span: { from: Date; to: Date } } => !!x.span);
  const [issues, lines, traffic] = await Promise.all([
    prisma.hostingErrorGroup.findMany({
      where: { organizationId, firstRolloutId: { in: shown.map((w) => w.releaseId) } }, orderBy: [{ count: "desc" }, { firstSeenAt: "asc" }], take: 500,
      select: { id: true, title: true, status: true, fingerprint: true, count: true, firstRolloutId: true },
    }).catch(() => []),
    logged.length ? prisma.hostingRuntimeLog.groupBy({
      by: ["rolloutId"], _count: { _all: true },
      where: { organizationId, level: "error", OR: logged.map(({ w, span }) => ({ slot: slotOf.get(w.environmentId)!, rolloutId: w.releaseId, at: { gte: span.from, lt: span.to } })) },
    }).catch(() => null) : Promise.resolve([]),
    Promise.all(list.map(async (w) => {
      const s = coveredSpan(w, now, TRAFFIC_RETENTION_MS);
      if (!s) return [w.releaseId, null] as const;
      const a = await prisma.hostingSlotSample.aggregate({ where: { organizationId, slot: slotOf.get(w.environmentId)!, at: { gte: s.from, lt: s.to } }, _sum: { requests: true, status5xx: true } }).catch(() => null);
      return [w.releaseId, a ? { requests: a._sum.requests ?? 0, status5xx: a._sum.status5xx ?? 0 } : null] as const;
    })),
  ]);
  const linesOf = new Map((lines ?? []).map((l) => [l.rolloutId ?? "", l._count._all]));
  const trafficOf = new Map(traffic);
  const issuesOf = new Map<string, ReleaseHealthView["issues"]>();
  for (const i of issues) {
    const k = i.firstRolloutId ?? "";
    const arr = issuesOf.get(k) ?? [];
    arr.push({ id: i.id, title: i.title, status: i.status, fingerprint: i.fingerprint, count: i.count });
    issuesOf.set(k, arr);
  }
  const numbersOf = (w: ReleaseWindow): WindowNumbers => {
    const span = logged.find((x) => x.w.releaseId === w.releaseId)?.span ?? null;
    const t = trafficOf.get(w.releaseId) ?? null;
    return {
      liveMs: w.to.getTime() - w.from.getTime(),
      // A failed count is "no numbers", never zero errors.
      errorLines: lines === null ? 0 : (linesOf.get(w.releaseId) ?? 0),
      errorMs: lines === null || !span ? 0 : span.to.getTime() - span.from.getTime(),
      requests: t ? t.requests : null, status5xx: t ? t.status5xx : null,
      newIssues: issuesOf.get(w.releaseId)?.length ?? 0,
    };
  };

  const out: Record<string, ReleaseHealthView> = {};
  for (const w of shown) {
    const prev = w.previousId ? needed.get(w.previousId) ?? null : null;
    const health = compareRelease(numbersOf(w), prev ? numbersOf(prev) : null, prev?.commitSha ?? null, envNames.get(w.environmentId) ?? "this environment");
    out[w.releaseId] = {
      ...health, releaseId: w.releaseId, environmentId: w.environmentId, current: w.current,
      previous: prev ? { id: prev.releaseId, commitSha: prev.commitSha } : null,
      issues: (issuesOf.get(w.releaseId) ?? []).slice(0, 5),
    };
  }
  return out;
}
