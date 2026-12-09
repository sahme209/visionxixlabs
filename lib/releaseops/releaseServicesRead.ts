import "server-only";
/**
 * Reads what V19's own services recorded about one release (see releaseServices.ts). Each service is read on its
 * own: a failed read marks that service "could not be read" in the record instead of failing the whole export or
 * passing for "nothing recorded".
 */
import { prisma } from "@/lib/db";
import { flakyVerdict, parseAttempts } from "@/lib/ci/ciKernel";
import { flipsDuringRelease, FLIP_WINDOW_MS, incidentSourceOf, type PackFlagFlip, type PackIncident, type PackRunnerTest, type PackSecretRead, type PackWatchRecord, type ReleaseServicesInput, type ServiceKey, type ServicesSetUp } from "./releaseServices";

export interface ReleaseDeploymentRef { id: string; environmentId: string; createdAt: Date; completedAt: Date | null }

export async function readReleaseServices(
  organizationId: string, repositoryFullName: string, commits: readonly string[], deployments: readonly ReleaseDeploymentRef[], envName: (id: string) => string, nameOf: (userId: string) => string,
): Promise<Omit<ReleaseServicesInput, "deployments">> {
  const [owner, name] = repositoryFullName.split("/") as [string, string];
  const ids = deployments.map((d) => d.id);
  const envIds = [...new Set(deployments.map((d) => d.environmentId))];
  const unreadable: ServiceKey[] = [];
  const setUp: ServicesSetUp = {};
  const read = async <T>(service: ServiceKey, run: () => Promise<T>): Promise<T | null> => {
    try { return await run(); } catch { unreadable.push(service); return null; }
  };
  const has = async (key: keyof ServicesSetUp, count: () => Promise<number>) => {
    try { setUp[key] = (await count()) > 0; } catch { /* left undefined: the line says V19 could not tell */ }
  };

  const [runnerTests, secretsRead, flagFlips, watch, incidents] = await Promise.all([
    read("runner", async (): Promise<PackRunnerTest[]> => {
      const jobs = await prisma.ciJob.findMany({ where: { organizationId, owner, name, commitSha: { in: [...commits] } }, take: 5, select: { id: true, status: true, attempt: true, attempts: true, finishedAt: true, durationMs: true, reason: true } });
      return jobs.map((j) => {
        const earlier = parseAttempts(j.attempts);
        return { jobId: j.id, status: j.status, attempt: j.attempt, earlierAttempts: earlier.length, earlierFailed: earlier.filter((a) => a.status === "failed" || a.status === "timed_out").length, flaky: Boolean(flakyVerdict(j)), finishedAt: j.finishedAt?.toISOString() ?? null, durationMs: j.durationMs ?? null, reason: j.reason ? j.reason.slice(0, 300) : null };
      });
    }),
    read("secrets", async (): Promise<PackSecretRead[]> => {
      if (!ids.length) return [];
      const uses = await prisma.secretUse.findMany({ where: { organizationId, consumerId: { in: ids } }, take: 500, select: { consumerId: true, environmentId: true, name: true, version: true, consumerLabel: true, createdAt: true } });
      const envOf = new Map(deployments.map((d) => [d.id, d.environmentId]));
      return uses.map((u) => ({ executionId: u.consumerId, environment: envName(u.environmentId || envOf.get(u.consumerId) || ""), name: u.name, version: u.version, readBy: u.consumerLabel.slice(0, 120), at: u.createdAt.toISOString() }));
    }),
    read("flags", async (): Promise<PackFlagFlip[]> => {
      if (!deployments.length) return [];
      const from = new Date(Math.min(...deployments.map((d) => (d.completedAt ?? d.createdAt).getTime())));
      const to = new Date(Math.max(...deployments.map((d) => (d.completedAt ?? d.createdAt).getTime())) + FLIP_WINDOW_MS);
      // Every deployment in those environments over the window, so a later deploy of another commit ends this one's turn.
      const [around, flips] = await Promise.all([
        prisma.deploymentExecution.findMany({ where: { organizationId, environmentId: { in: envIds }, createdAt: { gte: new Date(from.getTime() - FLIP_WINDOW_MS), lte: to } }, take: 1000, select: { id: true, environmentId: true, createdAt: true, completedAt: true } }),
        prisma.v19FlagFlip.findMany({ where: { organizationId, environmentId: { in: envIds }, status: { in: ["rolling_out", "applied", "reverted"] }, OR: [{ startedAt: { gte: from, lte: to } }, { startedAt: null, createdAt: { gte: from, lte: to } }] }, take: 200, select: { id: true, flagId: true, environmentId: true, enabled: true, status: true, requestedBy: true, startedAt: true, completedAt: true, createdAt: true, reason: true } }),
      ]);
      const all = [...new Map([...around, ...deployments].map((d) => [d.id, d])).values()];
      const during = flipsDuringRelease(flips, all, new Set(ids));
      if (!during.length) return [];
      const [flags, people] = await Promise.all([
        prisma.v19Flag.findMany({ where: { organizationId, id: { in: [...new Set(during.map((f) => f.flagId))] } }, select: { id: true, key: true } }),
        prisma.user.findMany({ where: { id: { in: [...new Set(during.map((f) => f.requestedBy))] } }, select: { id: true, email: true } }).catch(() => []),
      ]);
      const keyOf = new Map(flags.map((f) => [f.id, f.key]));
      const emailOf = new Map(people.map((p) => [p.id, p.email]));
      return during.map((f) => ({ id: f.id, flag: keyOf.get(f.flagId) ?? "(deleted flag)", environment: envName(f.environmentId), turnsOn: f.enabled, status: f.status, requestedBy: emailOf.get(f.requestedBy) ?? nameOf(f.requestedBy), startedAt: (f.startedAt ?? f.createdAt).toISOString(), completedAt: f.completedAt?.toISOString() ?? null, reason: f.reason.slice(0, 300), duringDeployment: f.duringDeployment }));
    }),
    read("watch", async (): Promise<PackWatchRecord[]> => {
      if (!ids.length) return [];
      const groups = await prisma.watchSample.groupBy({ by: ["executionId", "serviceId", "ok"], where: { organizationId, executionId: { in: ids } }, _count: { _all: true }, _min: { at: true }, _max: { at: true } });
      if (!groups.length) return [];
      const services = await prisma.watchService.findMany({ where: { organizationId, id: { in: [...new Set(groups.map((g) => g.serviceId))] } }, select: { id: true, name: true, environmentId: true } });
      const svc = new Map(services.map((s) => [s.id, s]));
      const merged = new Map<string, PackWatchRecord>();
      for (const g of groups) {
        if (!g.executionId) continue;
        const key = `${g.executionId}\u0000${g.serviceId}`;
        const s = svc.get(g.serviceId);
        const cur = merged.get(key) ?? { executionId: g.executionId, service: s?.name ?? "(deleted Watch service)", environment: envName(s?.environmentId ?? ""), checks: 0, failed: 0, firstAt: g._min.at!.toISOString(), lastAt: g._max.at!.toISOString() };
        cur.checks += g._count._all; if (!g.ok) cur.failed += g._count._all;
        if (g._min.at && g._min.at.toISOString() < cur.firstAt) cur.firstAt = g._min.at.toISOString();
        if (g._max.at && g._max.at.toISOString() > cur.lastAt) cur.lastAt = g._max.at.toISOString();
        merged.set(key, cur);
      }
      return [...merged.values()];
    }),
    read("on_call", async (): Promise<PackIncident[]> => {
      if (!ids.length) return [];
      const rows = await prisma.deploymentIncident.findMany({ where: { organizationId, releaseId: { in: ids } }, take: 100, select: { id: true, releaseId: true, severity: true, status: true, title: true, reportedAt: true } });
      if (!rows.length) return [];
      const pages = await prisma.onCallPage.findMany({ where: { organizationId, incidentId: { in: rows.map((r) => r.id) } }, select: { incidentId: true, acknowledgedAt: true } });
      const pageOf = new Map(pages.map((p) => [p.incidentId, p]));
      const envOf = new Map(deployments.map((d) => [d.id, d.environmentId]));
      return rows.map((r) => ({ id: r.id, executionId: r.releaseId, environment: envName(envOf.get(r.releaseId) ?? ""), source: incidentSourceOf(r.id), severity: r.severity, status: r.status, title: r.title.slice(0, 200), openedAt: r.reportedAt.toISOString(), paged: pageOf.has(r.id), acknowledgedAt: pageOf.get(r.id)?.acknowledgedAt?.toISOString() ?? null }));
    }),
    has("runner", () => prisma.ciJob.count({ where: { organizationId, owner, name } })),
    has("secrets", () => prisma.releaseSecret.count({ where: { organizationId } })),
    has("flags", () => prisma.v19Flag.count({ where: { organizationId } })),
    has("watch", () => prisma.watchService.count({ where: { organizationId, repositoryFullName: { equals: repositoryFullName, mode: "insensitive" } } })),
    has("onCall", () => prisma.onCallSchedule.count({ where: { organizationId } })),
  ]);
  return {
    runnerTests: runnerTests ?? [], secretsRead: secretsRead ?? [], flagFlips: flagFlips ?? [], watch: watch ?? [], incidents: incidents ?? [],
    unreadable, setUp,
  };
}
