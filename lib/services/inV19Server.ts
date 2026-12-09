import "server-only";
import { prisma } from "@/lib/db";
import { inV19Strip, orderStrips, type InV19Facts, type InV19Strip } from "./inV19";

/**
 * Reads, for each repository, which V19 services it uses (see inV19.ts for the rules). Each kind of fact is
 * read on its own: one that fails leaves that service "not known" for every repository, never "off".
 */

export const IN_V19_WINDOW_DAYS = 30;
const MAX_REPOS = 200;

export interface RepoRef { id: string; fullName: string }

async function settle<T>(p: Promise<T>): Promise<T | undefined> {
  try { return await p; } catch { return undefined; }
}

export async function readInV19(organizationId: string, repos: RepoRef[], now = new Date()): Promise<InV19Strip[]> {
  const list = repos.slice(0, MAX_REPOS);
  if (list.length === 0) return [];
  const names = list.map((r) => r.fullName);
  const since = new Date(now.getTime() - IN_V19_WINDOW_DAYS * 86_400_000);

  const [apps, jobs, watch, tickets] = await Promise.all([
    settle(prisma.hostingApp.findMany({ where: { organizationId, repositoryFullName: { in: names } }, take: 1000, select: { id: true, name: true, repositoryFullName: true } })),
    settle(prisma.ciJob.findMany({ where: { organizationId, repositoryId: { in: list.map((r) => r.id) }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 2000, select: { repositoryId: true, status: true, finishedAt: true, createdAt: true } })),
    settle(prisma.watchService.findMany({ where: { organizationId, repositoryFullName: { in: names } }, take: 1000, select: { id: true, name: true, repositoryFullName: true } })),
    settle(prisma.v19ChangeTicket.findMany({ where: { organizationId, repositoryFullName: { in: names }, state: { in: ["awaiting_approval", "approved"] }, windowEnd: { gt: now } }, take: 1000, select: { repositoryFullName: true } })),
  ]);

  // Secrets read by this repository's tests (key repo:<name>) and its hosting apps (key <appId>:<envId>).
  const appRepo = new Map((apps ?? []).map((a) => [a.id, a.repositoryFullName]));
  const runnerKeys = names.map((n) => `repo:${n}`);
  const uses = await settle(prisma.secretUse.findMany({
    where: { organizationId, createdAt: { gte: since }, OR: [
      { consumerKind: "runner", consumerKey: { in: runnerKeys } },
      ...(apps && apps.length ? [{ consumerKind: "hosting", OR: apps.map((a) => ({ consumerKey: { startsWith: `${a.id}:` } })) }] : []),
    ] },
    take: 5000, select: { name: true, consumerKind: true, consumerKey: true },
  }));
  // Hosting secret uses can only be attributed once the apps were read.
  const secretsKnown = uses !== undefined && apps !== undefined;

  const idToName = new Map(list.map((r) => [r.id, r.fullName]));
  const group = <T,>(rows: T[] | undefined, key: (row: T) => string | null | undefined) => {
    if (rows === undefined) return undefined;
    const m = new Map<string, T[]>();
    for (const row of rows) { const k = key(row); if (!k) continue; const arr = m.get(k) ?? []; arr.push(row); m.set(k, arr); }
    return m;
  };
  const appsBy = group(apps, (a) => a.repositoryFullName);
  const jobsBy = group(jobs, (j) => idToName.get(j.repositoryId));
  const watchBy = group(watch, (w) => w.repositoryFullName);
  const ticketsBy = group(tickets, (t) => t.repositoryFullName);
  const secretsBy = secretsKnown ? group(uses, (u) => u.consumerKind === "runner" ? u.consumerKey.slice(5) : appRepo.get(u.consumerKey.split(":")[0])) : undefined;

  const strips = list.map((r) => {
    const facts: InV19Facts = {
      repository: r.fullName,
      hostingApps: appsBy ? (appsBy.get(r.fullName) ?? []).map((a) => ({ id: a.id, name: a.name })) : undefined,
      runnerJobs: jobsBy ? (jobsBy.get(r.fullName) ?? []) : undefined,
      watchServices: watchBy ? (watchBy.get(r.fullName) ?? []).map((w) => ({ id: w.id, name: w.name })) : undefined,
      secretNames: secretsBy ? (secretsBy.get(r.fullName) ?? []).map((u) => u.name) : undefined,
      openTickets: ticketsBy ? (ticketsBy.get(r.fullName) ?? []).length : undefined,
    };
    return inV19Strip(facts, now);
  });
  return orderStrips(strips);
}
