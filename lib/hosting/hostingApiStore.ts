import "server-only";
/**
 * V19 Hosting from the terminal (IO): the read-only reads behind GET /api/v1/hosting/apps, .../releases,
 * .../releases/{id} and .../logs, which `vxl host apps`, `ls`, `inspect` and `logs` call with a `hosting:read` key.
 * Kernel: hostingApi.ts. Reuses the app page's own readers (release health, what changed, commit titles, failure
 * explanations) so the terminal and the cockpit always say the same thing. One write lives here too: a single app
 * variable added, changed or removed by `vxl host env add|rm` with a `hosting:variables` key (changeHostingVariable).
 */
import { sharedLayerForApp } from "@/lib/hosting/hostingSharedVariablesStore";
import { withShared } from "@/lib/hosting/hostingSharedVariables";
import { prisma } from "@/lib/db";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost, secretEnvKey } from "@/lib/hosting/hostingPlatform";
import { resolveDeploymentVariables, type ConfigSnapshotRepo } from "@/lib/releaseops/deploymentConfigSnapshot";
import { variableMatrix, type VariableSource } from "@/lib/hosting/hostingVariableMatrix";
import { branchScope, PREVIEW_SCOPE, validBranch, variablesOf } from "@/lib/hosting/hostingOps";
import { planVariableEdit, variableEditSentence, type VariableChange } from "@/lib/hosting/hostingVariableEdit";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { commitInfoFor } from "@/lib/hosting/hostingCommitInfoStore";
import type { CommitInfo } from "@/lib/hosting/hostingCommitInfo";
import { appReleaseHealth, type ReleaseHealthView } from "@/lib/hosting/hostingReleaseHealthStore";
import { releaseChanges } from "@/lib/hosting/hostingReleaseChangesStore";
import { explainFailure } from "@/lib/hosting/hostingFailure";
import { appSlots } from "@/lib/hosting/hostingRequestLogStore";
import { resolve4, resolve6 } from "node:dns/promises";
import { lookupStrict, routeStatusOf } from "@/lib/hosting/hostingApps";
import { routingOf } from "@/lib/hosting/hostingRouting";
import { domainSetup } from "@/lib/hosting/hostingDomainSetup";
import {
  countDomains, domainsSentence, httpsErrorLine, findWords, previewVariablesOf, LOG_FIRST_WINDOW_MS, nextCursor, personName, REF_RE, releaseState, RELEASES_DEFAULT,
  type LogQuery, type ReleaseState,
} from "@/lib/hosting/hostingApi";

const TIER_ORDER = ["prod", "preprod", "stage", "uat", "qa", "test", "dev"];
const tierRank = (tier: string | undefined) => { const i = TIER_ORDER.indexOf(String(tier ?? "").toLowerCase()); return i < 0 ? TIER_ORDER.length : i; };

type AppRow = { id: string; name: string; slug: string };

/** An app by slug or id, only in this workspace. */
export async function resolveHostingApp(organizationId: string, ref: string): Promise<AppRow | null> {
  if (!REF_RE.test(ref)) return null;
  return prisma.hostingApp.findFirst({ where: { organizationId, OR: [{ slug: ref.toLowerCase() }, { id: ref }] }, select: { id: true, name: true, slug: true } });
}

async function environmentsOf(organizationId: string, appId: string) {
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId }, select: { id: true, environmentId: true, slot: true, serverId: true, domains: true } });
  const [envs, servers] = await Promise.all([
    targets.length ? prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, slug: true, tier: true } }) : Promise.resolve([]),
    targets.length ? prisma.hostingServer.findMany({ where: { organizationId, id: { in: [...new Set(targets.map((t) => t.serverId))] } }, select: { id: true, facts: true } }) : Promise.resolve([]),
  ]);
  return targets.map((t) => {
    const env = envs.find((e) => e.id === t.environmentId);
    const ip = cleanFacts(servers.find((s) => s.id === t.serverId)?.facts).publicIp;
    const host = defaultHost(t.slot, ip);
    return { targetId: t.id, id: t.environmentId, name: env?.name ?? "Removed environment", slug: env?.slug ?? "", tier: env?.tier ?? "dev", url: host ? `https://${host}` : null, domains: t.domains };
  }).sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.name.localeCompare(b.name));
}

/**
 * Each environment's addresses with where every custom domain stands (`vxl host domains`): the step, the exact DNS
 * records to add, change or remove, the www/bare partner worth adding and HTTPS. Read-only: DNS is looked up now
 * (2 s per lookup, "couldn't check" rather than "no record" on a timeout), HTTPS is what the server last reported.
 */
export async function hostingAppDomains(organizationId: string, appRef: string) {
  const app = await resolveHostingApp(organizationId, appRef);
  if (!app) return { ok: false as const, error: "app_not_found" as const };
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId: app.id }, select: { id: true, environmentId: true, slot: true, serverId: true, domains: true } });
  const routing = await prisma.hostingApp.findFirst({ where: { id: app.id, organizationId }, select: { routing: true } });
  const redirectTo = new Map(routingOf(routing?.routing).domainRedirects.map((r) => [r.from, r.to]));
  const [envs, servers] = await Promise.all([
    targets.length ? prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, slug: true, tier: true } }) : Promise.resolve([]),
    targets.length ? prisma.hostingServer.findMany({ where: { organizationId, id: { in: [...new Set(targets.map((t) => t.serverId))] } }, select: { id: true, facts: true, routeStatus: true } }) : Promise.resolve([]),
  ]);
  const environments = await Promise.all(targets.map(async (t) => {
    const env = envs.find((e) => e.id === t.environmentId);
    const server = servers.find((s) => s.id === t.serverId);
    const ip = cleanFacts(server?.facts).publicIp ?? null;
    const routes = routeStatusOf(server?.routeStatus);
    const host = defaultHost(t.slot, ip ?? undefined);
    const custom = await Promise.all(t.domains.map(async (domain) => {
      const [ipv4, ipv6] = await Promise.all([lookupStrict(domain, resolve4), lookupStrict(domain, resolve6)]);
      const tls = routes.find((r) => r.domain === domain) ?? null;
      const s = domainSetup({ domain, publicIp: ip, ipv4, ipv6, https: tls, siblings: t.domains });
      return { domain, kind: "custom" as const, redirectsTo: redirectTo.get(domain) ?? null, step: s.step, headline: s.headline, detail: s.detail, zone: s.zone, records: s.records, partner: s.partner,
        https: tls ? { ok: tls.ok, validTo: tls.validTo ?? null, error: httpsErrorLine(tls.error) } : null };
    }));
    return { id: t.environmentId, name: env?.name ?? "Removed environment", slug: env?.slug ?? "", tier: env?.tier ?? "dev", serverAddress: ip,
      defaultAddress: host ? `https://${host}` : null, domains: custom };
  }));
  environments.sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.name.localeCompare(b.name));
  const count = countDomains(environments.flatMap((e) => e.domains.map((d) => d.step)));
  return { ok: true as const, app, environments: environments.map(({ tier: _tier, ...e }) => e), count, sentence: domainsSentence(count) };
}

/** The release serving each environment now (by target id): the newest healthy one that isn't mid gradual rollout. */
async function liveByTarget(organizationId: string, targetIds: string[]): Promise<Map<string, { id: string; commitSha: string; finishedAt: Date | null }>> {
  const rows = await Promise.all(targetIds.map((targetId) => prisma.hostingRollout.findFirst({
    where: { organizationId, targetId, kind: "release", status: "healthy", OR: [{ canaryState: null }, { canaryState: { not: "running" } }] },
    orderBy: { createdAt: "desc" }, select: { id: true, commitSha: true, finishedAt: true },
  })));
  return new Map(targetIds.flatMap((id, i) => (rows[i] ? [[id, rows[i]!] as const] : [])));
}

/** Every hosted app in the workspace with its environments, their address and what is live there. */
export async function listHostingApps(organizationId: string) {
  const apps = await prisma.hostingApp.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, slug: true, repositoryFullName: true } });
  return Promise.all(apps.map(async (a) => {
    const envs = await environmentsOf(organizationId, a.id);
    const live = await liveByTarget(organizationId, envs.map((e) => e.targetId));
    return {
      id: a.id, slug: a.slug, name: a.name, repository: a.repositoryFullName,
      environments: envs.map((e) => {
        const r = live.get(e.targetId);
        return { id: e.id, slug: e.slug, name: e.name, url: e.url, domains: e.domains, live: r ? { releaseId: r.id, commitSha: r.commitSha, since: r.finishedAt?.toISOString() ?? null } : null };
      }),
    };
  }));
}

export interface ReleaseLine {
  id: string;
  environment: { id: string; slug: string; name: string } | null;
  state: ReleaseState;
  status: string;
  commitSha: string;
  commitTitle: string | null;
  branch: string | null;
  startedBy: string | null;
  rollback: boolean;
  canaryPercent: number | null;
  createdAt: string;
  finishedAt: string | null;
  reason: string | null;
  health: { verdict: string; pill: string | null; sentence: string } | null;
}

type RolloutRow = Awaited<ReturnType<typeof readReleases>>[number];
const ROLLOUT = {
  id: true, targetId: true, environmentId: true, repositoryFullName: true, commitSha: true, branch: true, status: true, reason: true, canaryState: true,
  canarySteps: true, canaryStep: true, triggeredByUserId: true, executionId: true, createdAt: true, finishedAt: true, logTail: true, port: true, healthPath: true, buildMode: true,
} as const;
function readReleases(organizationId: string, appId: string, where: { environmentId?: string; id?: string }, take: number) {
  return prisma.hostingRollout.findMany({ where: { organizationId, appId, kind: "release", ...where }, orderBy: { createdAt: "desc" }, take, select: ROLLOUT });
}

async function linesFor(organizationId: string, appId: string, rows: RolloutRow[], envs: Awaited<ReturnType<typeof environmentsOf>>, health: Record<string, ReleaseHealthView> | null): Promise<ReleaseLine[]> {
  const targetIds = [...new Set(rows.map((r) => r.targetId).filter((x): x is string => !!x))];
  const userIds = [...new Set(rows.map((r) => r.triggeredByUserId).filter((x): x is string => !!x))];
  const executionIds = rows.map((r) => r.executionId).filter((x): x is string => !!x);
  const [live, users, executions, commits] = await Promise.all([
    liveByTarget(organizationId, targetIds),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    executionIds.length ? prisma.deploymentExecution.findMany({ where: { organizationId, id: { in: executionIds } }, select: { id: true, rollbackOfExecutionId: true } }) : Promise.resolve([]),
    commitInfoFor(organizationId, rows.map((r) => ({ repo: r.repositoryFullName, sha: r.commitSha, branch: r.branch }))).catch(() => new Map<string, CommitInfo>()),
  ]);
  return rows.map((r) => {
    const env = envs.find((e) => e.id === r.environmentId);
    const h = health?.[r.id];
    const steps = r.canarySteps ?? [];
    return {
      id: r.id,
      environment: env ? { id: env.id, slug: env.slug, name: env.name } : null,
      state: releaseState(r, r.targetId ? live.get(r.targetId)?.id ?? null : null, r.id),
      status: r.status,
      commitSha: r.commitSha,
      commitTitle: commits.get(`${r.repositoryFullName.toLowerCase()}@${r.commitSha}`)?.title ?? null,
      branch: r.branch,
      startedBy: personName(users.find((u) => u.id === r.triggeredByUserId)?.name),
      rollback: Boolean(executions.find((e) => e.id === r.executionId)?.rollbackOfExecutionId),
      canaryPercent: r.status === "healthy" && r.canaryState === "running" ? steps[r.canaryStep] ?? null : null,
      createdAt: r.createdAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      reason: r.status === "failed" || r.status === "cancelled" ? r.reason : null,
      health: h ? { verdict: h.verdict, pill: h.pill, sentence: h.sentence } : null,
    };
  });
}

/** An app's releases, newest first, in every environment or one (slug or id). Null when the app isn't here. */
export async function listHostingReleases(organizationId: string, appRef: string, opts: { environment: string | null; limit?: number }) {
  const app = await resolveHostingApp(organizationId, appRef);
  if (!app) return { ok: false as const, error: "app_not_found" as const };
  const envs = await environmentsOf(organizationId, app.id);
  let environmentId: string | undefined;
  if (opts.environment) {
    const ref = opts.environment.toLowerCase();
    const env = envs.find((e) => e.slug === ref || e.id === opts.environment);
    if (!env) return { ok: false as const, error: "environment_not_found" as const };
    environmentId = env.id;
  }
  const [rows, health] = await Promise.all([
    readReleases(organizationId, app.id, environmentId ? { environmentId } : {}, opts.limit ?? RELEASES_DEFAULT),
    appReleaseHealth(organizationId, app.id).catch(() => null),
  ]);
  return { ok: true as const, app, releases: await linesFor(organizationId, app.id, rows, envs, health) };
}

/** One release in full: where it stands, its health next to the one before, what changed and, if it failed, why. */
export async function getHostingRelease(organizationId: string, appRef: string, releaseId: string) {
  const app = await resolveHostingApp(organizationId, appRef);
  if (!app) return { ok: false as const, error: "app_not_found" as const };
  if (!REF_RE.test(releaseId)) return { ok: false as const, error: "release_not_found" as const };
  const [rows, envs, health] = await Promise.all([
    readReleases(organizationId, app.id, { id: releaseId }, 1),
    environmentsOf(organizationId, app.id),
    appReleaseHealth(organizationId, app.id).catch(() => null),
  ]);
  const row = rows[0];
  if (!row) return { ok: false as const, error: "release_not_found" as const };
  const [line] = await linesFor(organizationId, app.id, rows, envs, health);
  const [changes, failureLines] = await Promise.all([
    releaseChanges(organizationId, app.id, row.id, null).catch(() => null),
    row.status === "failed"
      ? prisma.hostingLogChunk.findMany({ where: { organizationId, rolloutId: row.id, stream: { in: ["build", "app"] } }, orderBy: { id: "desc" }, take: 200, select: { text: true } }).catch(() => [])
      : Promise.resolve([]),
  ]);
  const failure = row.status === "failed"
    ? explainFailure({ reason: row.reason, logTail: row.logTail, lines: failureLines.reverse().flatMap((c) => c.text.split("\n")), port: row.port, healthPath: row.healthPath, buildMode: row.buildMode })
    : null;
  const env = envs.find((e) => e.id === row.environmentId);
  const h = health?.[row.id];
  return {
    ok: true as const,
    app,
    release: {
      ...line!,
      url: line!.state === "live" || line!.state === "rolling_out" ? env?.url ?? null : null,
      health: h ? { verdict: h.verdict, pill: h.pill, sentence: h.sentence, errorRate: h.errorRate, previousErrorRate: h.previousErrorRate, serverErrorShare: h.serverErrorShare, previousServerErrorShare: h.previousServerErrorShare, newIssues: h.newIssues, previous: h.previous } : null,
      changes: changes ? { verdict: changes.verdict, sentence: changes.sentence, against: changes.against, added: changes.added, addedCount: changes.addedCount, removed: changes.removed, removedCount: changes.removedCount, files: changes.files, compareUrl: changes.compareUrl } : null,
      failure: failure ? { title: failure.title, detail: failure.detail, evidence: failure.evidence } : null,
    },
  };
}

/**
 * An app's log lines for the terminal, oldest first. Without `after`: the newest `lines` of the last 24 hours, and a
 * cursor at the newest line stored so far. With `after`: only lines stored after that line number (what `--follow`
 * asks for every few seconds), so a minute that reaches V19 late still shows.
 */
export async function readHostingLogs(organizationId: string, appRef: string, q: LogQuery) {
  const app = await resolveHostingApp(organizationId, appRef);
  if (!app) return { ok: false as const, error: "app_not_found" as const };
  let envFilter = "all";
  if (q.environment) {
    if (q.environment.toLowerCase() === "previews") envFilter = "previews";
    else {
      const ref = q.environment.toLowerCase();
      const env = (await environmentsOf(organizationId, app.id)).find((e) => e.slug === ref || e.id === q.environment);
      if (!env) return { ok: false as const, error: "environment_not_found" as const };
      envFilter = env.id;
    }
  }
  const scope = await appSlots(organizationId, app.id, envFilter);
  if (!scope) return { ok: false as const, error: "app_not_found" as const };
  const since = new Date(Date.now() - LOG_FIRST_WINDOW_MS);
  const window = q.after !== null ? { id: { gt: q.after } } : { at: { gte: since } };
  const order = q.after !== null ? [{ id: "asc" as const }] : [{ at: "desc" as const }, { id: "desc" as const }];
  const words = findWords(q.find);

  if (q.kind === "runtime") {
    const level = q.level === "error" ? { level: { in: ["error", "dropped"] } } : q.level === "warn" ? { level: { in: ["error", "warn", "dropped"] } } : {};
    const rows = scope.slots.length ? await prisma.hostingRuntimeLog.findMany({
      where: { organizationId, slot: { in: scope.slots }, ...window, ...level, AND: words.map((w) => ({ text: { contains: w, mode: "insensitive" as const } })) },
      orderBy: order, take: q.lines, select: { id: true, slot: true, at: true, level: true, text: true, copy: true },
    }) : [];
    const ordered = q.after !== null ? rows : [...rows].reverse();
    const newest = q.after === null && scope.slots.length ? await prisma.hostingRuntimeLog.findFirst({ where: { organizationId, slot: { in: scope.slots } }, orderBy: { id: "desc" }, select: { id: true } }) : null;
    return {
      ok: true as const, app, kind: q.kind,
      lines: ordered.map((r) => ({ id: r.id.toString(), at: r.at.toISOString(), environment: scope.slotEnv.get(r.slot) ?? "", level: r.level, text: r.text, copy: r.copy })),
      cursor: nextCursor([...rows.map((r) => r.id), ...(newest ? [newest.id] : [])], q.after),
      more: rows.length === q.lines,
    };
  }
  const status = q.status === "5xx" ? { status: { gte: 500 } } : q.status === "4xx" ? { status: { gte: 400, lt: 500 } } : q.status === "slow" ? { ms: { gte: 1000 } } : {};
  const rows = scope.slots.length ? await prisma.hostingRequestSample.findMany({
    where: { organizationId, slot: { in: scope.slots }, ...window, ...status, AND: words.map((w) => ({ path: { contains: w, mode: "insensitive" as const } })) },
    orderBy: order, take: q.lines, select: { id: true, slot: true, at: true, method: true, path: true, status: true, ms: true, bytes: true, kind: true },
  }) : [];
  const ordered = q.after !== null ? rows : [...rows].reverse();
  const newest = q.after === null && scope.slots.length ? await prisma.hostingRequestSample.findFirst({ where: { organizationId, slot: { in: scope.slots } }, orderBy: { id: "desc" }, select: { id: true } }) : null;
  return {
    ok: true as const, app, kind: q.kind,
    lines: ordered.map((r) => ({ id: r.id.toString(), at: r.at.toISOString(), environment: scope.slotEnv.get(r.slot) ?? "", method: r.method, path: r.path, status: r.status, ms: r.ms, bytes: r.bytes, kind: r.kind })),
    cursor: nextCursor([...rows.map((r) => r.id), ...(newest ? [newest.id] : [])], q.after),
    more: rows.length === q.lines,
  };
}

export interface EnvVariableCell { source: VariableSource; secret: boolean; value: string | null }
export interface EnvVariableRow { key: string; values: Record<string, EnvVariableCell | null>; missingIn: string[] }

/**
 * What each environment of an app starts with, variable by variable (what `vxl host env ls` prints and `env pull`
 * writes): plain values with where they come from, V19 secrets by name only, never their values.
 */
export async function hostingEnvVariables(organizationId: string, appRef: string): Promise<
  | { ok: true; app: AppRow; environments: Array<{ id: string; name: string; slug: string; tier: string }>; variables: EnvVariableRow[]; previews: ReturnType<typeof previewVariablesOf> }
  | { ok: false; error: "app_not_found" }
> {
  const found = await resolveHostingApp(organizationId, appRef);
  if (!found) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: found.id, organizationId }, select: { variables: true, secretNames: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId: found.id }, select: { environmentId: true } });
  const envIds = [...new Set(targets.map((t) => t.environmentId))];
  const [envs, secrets, lists] = await Promise.all([
    envIds.length ? prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, slug: true, tier: true } }) : Promise.resolve([]),
    app.secretNames.length ? prisma.releaseSecret.findMany({ where: { organizationId, name: { in: app.secretNames } }, select: { name: true, environmentId: true }, take: 500 }) : Promise.resolve([]),
    Promise.all(envIds.map(async (id) => ({ id, list: await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId: id }) }))),
  ]);
  const environments = [...envs].sort((a, b) => tierRank(b.tier) - tierRank(a.tier));
  const listById = new Map(lists.map((l) => [l.id, l.list]));
  const shared = await sharedLayerForApp(organizationId, found.id);
  const matrix = variableMatrix({
    environments: environments.map((e) => ({ environmentId: e.id, environmentName: e.name, tier: e.tier, running: null,
      variables: (listById.get(e.id) ?? []).map((v) => ({ key: v.key, value: v.value })) })),
    appVariables: variablesOf(app.variables),
    sharedVariables: shared,
    secrets: app.secretNames.map((n) => ({ key: secretEnvKey(n), environmentIds: secrets.filter((x) => x.name === n).map((x) => x.environmentId ?? "") })),
  });
  const variables = matrix.rows.map((row) => ({
    key: row.key,
    missingIn: row.missingIn,
    values: Object.fromEntries(environments.map((e) => {
      const c = row.cells[e.id];
      if (!c || !c.source) return [e.id, null];
      const secret = c.source === "secret";
      return [e.id, { source: c.source, secret, value: secret ? null : c.value }];
    })),
  }));
  return { ok: true, app: found, environments: environments.map((e) => ({ id: e.id, name: e.name, slug: e.slug, tier: e.tier })), variables, previews: previewVariablesOf(withShared(shared, variablesOf(app.variables))) };
}


/**
 * Add, change or remove one app variable from the terminal (`vxl host env add|rm`). The key's owner was checked by
 * the route (a current owner or admin). The write only lands if nobody else saved the app meanwhile; the audit entry
 * names the variable and where it was set, never its value.
 */
export async function changeHostingVariable(
  organizationId: string,
  actor: { userId: string; apiKeyId: string },
  appRef: string,
  input: ({ action: "set"; key: string; value: string; environment: string; plain: boolean } | { action: "remove"; key: string; environment: string }) & { preview?: { branch: string | null } },
): Promise<
  | { ok: true; app: AppRow; key: string; environment: { id: string; name: string; slug: string } | null; preview: { branch: string | null } | null; change: VariableChange; message: string }
  | { ok: false; error: string; key?: string }
> {
  const found = await resolveHostingApp(organizationId, appRef);
  if (!found) return { ok: false, error: "app_not_found" };
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId: found.id }, select: { environmentId: true } });
  const envIds = [...new Set(targets.map((t) => t.environmentId))];
  const envs = envIds.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, slug: true } }) : [];
  let environment: { id: string; name: string; slug: string } | null = null;
  const preview = input.preview ?? null;
  if (preview && preview.branch !== null && !validBranch(preview.branch)) return { ok: false, error: "branch_invalid" };
  if (!preview && input.environment !== "*") {
    const ref = input.environment.toLowerCase();
    environment = envs.find((e) => e.slug.toLowerCase() === ref || e.id === input.environment || e.name.toLowerCase() === ref) ?? null;
    if (!environment) return { ok: false, error: "environment_not_found" };
  }
  const scope = preview ? (preview.branch ? branchScope(preview.branch) : PREVIEW_SCOPE) : environment ? environment.id : "*";
  const where = preview ? (preview.branch ? `previews of ${preview.branch}` : "every preview") : environment ? environment.name : "every environment";
  for (let attempt = 0; attempt < 2; attempt++) {
    const app = await prisma.hostingApp.findFirst({ where: { id: found.id, organizationId }, select: { variables: true, updatedAt: true } });
    if (!app) return { ok: false, error: "app_not_found" };
    const plan = planVariableEdit(variablesOf(app.variables), input.action === "set"
      ? { action: "set", key: input.key, value: input.value, scope, plain: input.plain }
      : { action: "remove", key: input.key, scope }, envIds);
    if (!plan.ok) return plan;
    const key = input.key.trim();
    if (plan.change !== "unchanged") {
      const saved = await prisma.hostingApp.updateMany({ where: { id: found.id, organizationId, updatedAt: app.updatedAt }, data: { variables: plan.next } });
      if (saved.count === 0) continue;
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, kind: "hosting.variables_updated", subjectKind: "hosting_app", subjectId: found.id, actorUserId: actor.userId,
        summary: `${variableEditSentence(plan.change, key, where).replace(/\.$/, "")} of ${found.name}, from the terminal`,
        detailJson: { names: [`${scope}:${key}`], change: plan.change, via: "api_key", apiKeyId: actor.apiKeyId },
      }).catch(() => undefined);
    }
    return { ok: true, app: found, key, environment, preview, change: plan.change, message: variableEditSentence(plan.change, key, where) };
  }
  return { ok: false, error: "changed_meanwhile" };
}
