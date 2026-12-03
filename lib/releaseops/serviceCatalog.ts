/**
 * Service catalog (pure): one row per repository with its components and owners, guardrails, and the
 * latest recorded run in each environment. Built from recorded data only; nothing is inferred live.
 */
export interface CatalogRepository { id: string; fullName: string; defaultBranch: string; codeownersPresent: boolean; protectedBranches: string[]; catalogOwner?: string | null; catalogSystem?: string | null; catalogLifecycle?: string | null }
export interface CatalogComponent { repositoryId: string | null; name: string; ownerTeamLabel: string | null }
export interface CatalogExecution { repositoryFullName: string; environmentId: string; sourceCommitSha: string | null; status: string; conclusion: string | null; createdAt: Date }
export interface CatalogEnvironment { id: string; name: string; displayOrder: number }

export interface CatalogRow {
  repository: string;
  components: string[];
  owners: string[];
  /** Backstage system and lifecycle from catalog-info.yaml, when read. */
  system: string | null;
  lifecycle: string | null;
  guardrails: { codeowners: boolean; defaultBranchProtected: boolean };
  environments: Array<{ environmentId: string; commit: string | null; outcome: "succeeded" | "failed" | "in_progress" | "other"; at: string; /** Up to the last 10 outcomes here, oldest first. */ recent: Array<"succeeded" | "failed" | "in_progress" | "other"> } | null>;
  lastDeployedAt: string | null;
  recentFailureRate: number | null;
}

const outcomeOf = (e: CatalogExecution): "succeeded" | "failed" | "in_progress" | "other" =>
  e.status === "completed" ? (e.conclusion === "success" ? "succeeded" : e.conclusion === "failure" ? "failed" : "other") : ["queued", "in_progress", "reserved"].includes(e.status) ? "in_progress" : "other";

export function buildServiceCatalog(repos: readonly CatalogRepository[], components: readonly CatalogComponent[], executions: readonly CatalogExecution[], environments: readonly CatalogEnvironment[]): { environments: CatalogEnvironment[]; rows: CatalogRow[] } {
  const envs = [...environments].sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
  const rows = repos.map((r): CatalogRow => {
    const runs = executions.filter((e) => e.repositoryFullName === r.fullName).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const comps = components.filter((c) => c.repositoryId === r.id);
    const finished = runs.filter((e) => e.status === "completed").slice(0, 20);
    return {
      repository: r.fullName,
      components: comps.map((c) => c.name).sort(),
      owners: [...new Set([...comps.map((c) => c.ownerTeamLabel), r.catalogOwner ?? null].filter((o): o is string => Boolean(o)))].sort(),
      system: r.catalogSystem ?? null,
      lifecycle: r.catalogLifecycle ?? null,
      guardrails: { codeowners: r.codeownersPresent, defaultBranchProtected: r.protectedBranches.includes(r.defaultBranch) },
      environments: envs.map((env) => {
        const here = runs.filter((e) => e.environmentId === env.id);
        const latest = here[0];
        return latest ? { environmentId: env.id, commit: latest.sourceCommitSha ? latest.sourceCommitSha.slice(0, 7) : null, outcome: outcomeOf(latest), at: latest.createdAt.toISOString(), recent: here.slice(0, 10).reverse().map(outcomeOf) } : null;
      }),
      lastDeployedAt: runs[0]?.createdAt.toISOString() ?? null,
      recentFailureRate: finished.length ? Math.round((finished.filter((e) => e.conclusion !== "success").length / finished.length) * 100) : null,
    };
  }).sort((a, b) => a.repository.localeCompare(b.repository));
  return { environments: envs, rows };
}

export interface ServiceGroup {
  /** Backstage system the services belong to; null for services whose catalog-info.yaml names none. */
  system: string | null;
  rows: CatalogRow[];
  /** Environments whose latest recorded run failed, summed over the group's services. */
  failingNow: number;
  lastDeployedAt: string | null;
}

/**
 * Groups catalog rows by their Backstage system (project groups). Groups come from each repository's own
 * catalog-info.yaml, so they live in Git with the code. Named systems first, alphabetically; services in
 * no system last. `only` narrows to one system ("" for services in none).
 */
export function groupServiceCatalog(rows: readonly CatalogRow[], only?: string | null): ServiceGroup[] {
  const by = new Map<string | null, CatalogRow[]>();
  for (const r of rows) {
    const key = r.system?.trim() || null;
    if (only !== undefined && only !== null && (key ?? "") !== only) continue;
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([system, list]) => ({
      system,
      rows: list,
      failingNow: list.reduce((n, r) => n + r.environments.filter((c) => c?.outcome === "failed").length, 0),
      lastDeployedAt: list.reduce<string | null>((m, r) => (r.lastDeployedAt && (!m || r.lastDeployedAt > m) ? r.lastDeployedAt : m), null),
    }));
}
