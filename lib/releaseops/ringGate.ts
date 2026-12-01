/**
 * Ring gate: rolling rollout across environments (pure decision + IO boundary).
 *
 * Environments are ordered into waves by a `ring:N` tag. For a repository and commit:
 * - Ring 0 and untagged environments are not gated by earlier rings.
 * - Ring N (N > 0) waits for ring N-1: by default at least one ring N-1 environment must have
 *   deployed the commit successfully; with a `rollout:all` tag on the environment, every ring N-1
 *   environment must have.
 * - The rollout halts: if the latest deployment of the commit in ANY ring N-1 environment failed,
 *   ring N refuses until that environment is fixed or redeployed successfully.
 * - "Deployed" means what the environment runs NOW: its latest successful deployment of the repository
 *   is this commit. A ring N-1 environment that was rolled back from the commit halts ring N.
 * - Batches: a `batch:K` tag limits how many environments in the same ring may be deploying the
 *   commit at once (the smallest K in the ring applies). Further environments wait their turn.
 * Fails closed on read errors.
 */
export function ringOf(tags: readonly string[]): number | null {
  // One parser for the gate, fan-out and planning. Several ring tags: the highest wins (it waits most).
  const rings = tags.filter((x) => x.startsWith("ring:")).map((x) => Number(x.slice(5))).filter((n) => Number.isInteger(n) && n >= 0);
  return rings.length ? Math.max(...rings) : null;
}
function batchOf(tags: readonly string[]): number | null {
  const t = tags.find((x) => x.startsWith("batch:"));
  const n = t ? Number(t.slice(6)) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : null;
}

export type RingGateReason = "no_previous_ring_environment" | "previous_ring_not_deployed" | "previous_ring_failed" | "previous_ring_rolled_back" | "ring_batch_full";
export type RingGate = { ok: true; ring: number | null } | { ok: false; ring: number; previousRing: number; reason: RingGateReason; detail?: string };

/** sourceCommitSha absent means "this commit" (rows already filtered to it). */
export interface ExecutionRow { environmentId: string; status: string; conclusion: string | null; createdAt: Date; sourceCommitSha?: string | null }
export interface RingGateRepo {
  environment: {
    findFirst(args: { where: { id: string; organizationId: string }; select: { tags: true } }): Promise<{ tags: string[] } | null>;
    findMany(args: { where: { organizationId: string }; orderBy?: { id: "asc" }; select: { id: true; tags: true }; take: number }): Promise<Array<{ id: string; tags?: string[] }>>;
  };
  deploymentExecution: {
    findMany(args: { where: { organizationId: string; environmentId: { in: string[] }; repositoryFullName: string }; orderBy: { createdAt: "desc" }; select: { environmentId: true; status: true; conclusion: true; createdAt: true; sourceCommitSha: true }; take: number }): Promise<ExecutionRow[]>;
  };
}

/** Per environment: the latest execution of this commit, and what it runs now (latest success, any commit). */
function environmentState(rows: readonly ExecutionRow[], commitSha: string | undefined) {
  const isThis = (r: ExecutionRow) => !r.sourceCommitSha || !commitSha || r.sourceCommitSha === commitSha;
  const latest = new Map<string, ExecutionRow>();
  const current = new Map<string, ExecutionRow>();
  const everDeployed = new Set<string>();
  for (const r of rows) {
    if (isThis(r)) { const seen = latest.get(r.environmentId); if (!seen || r.createdAt > seen.createdAt) latest.set(r.environmentId, r); }
    if (r.status === "completed" && r.conclusion === "success") {
      const seen = current.get(r.environmentId); if (!seen || r.createdAt > seen.createdAt) current.set(r.environmentId, r);
      if (isThis(r)) everDeployed.add(r.environmentId);
    }
  }
  const runsThis = (id: string) => { const c = current.get(id); return !!c && isThis(c); };
  return {
    latest,
    succeeded: (id: string) => runsThis(id),
    failed: (id: string) => { const r = latest.get(id); return !runsThis(id) && r?.status === "completed" && !!r.conclusion && r.conclusion !== "success"; },
    rolledBack: (id: string) => everDeployed.has(id) && !runsThis(id) && latest.get(id)?.status === "completed" && latest.get(id)?.conclusion === "success",
    inFlight: (id: string) => { const r = latest.get(id); return !!r && r.status !== "completed"; },
  };
}

/** Pure decision from the environments and their executions (this commit, and what each runs now). */
export function decideRingGate(input: { environmentId: string; tags: readonly string[]; previousRing: ReadonlyArray<{ id: string }>; sameRing: ReadonlyArray<{ id: string; tags?: readonly string[] }>; executions: readonly ExecutionRow[]; commitSha?: string }): RingGate {
  const ring = ringOf(input.tags);
  const state = environmentState(input.executions, input.commitSha);
  const batch = [input.tags, ...input.sameRing.map((e) => e.tags ?? [])].map(batchOf).filter((n): n is number => n !== null).reduce<number | null>((m, n) => (m === null ? n : Math.min(m, n)), null);
  if (ring !== null && batch !== null) {
    const busy = input.sameRing.filter((e) => e.id !== input.environmentId && state.inFlight(e.id)).length;
    if (busy >= batch) return { ok: false, ring, previousRing: Math.max(ring - 1, 0), reason: "ring_batch_full", detail: `${busy} of at most ${batch} environments in ring ${ring} are deploying this commit` };
  }
  if (ring === null || ring === 0) return { ok: true, ring };
  if (input.previousRing.length === 0) return { ok: false, ring, previousRing: ring - 1, reason: "no_previous_ring_environment" };
  const prev = input.previousRing.map((e) => e.id);
  const rolledBack = prev.filter(state.rolledBack);
  if (rolledBack.length) return { ok: false, ring, previousRing: ring - 1, reason: "previous_ring_rolled_back", detail: `${rolledBack.length} ring ${ring - 1} environment(s) no longer run this commit` };
  const failed = prev.filter(state.failed);
  if (failed.length) return { ok: false, ring, previousRing: ring - 1, reason: "previous_ring_failed", detail: `${failed.length} ring ${ring - 1} environment(s) failed this commit` };
  const all = input.tags.includes("rollout:all");
  const done = prev.filter(state.succeeded).length;
  if (all ? done < prev.length : done === 0) return { ok: false, ring, previousRing: ring - 1, reason: "previous_ring_not_deployed", detail: `${done} of ${prev.length} ring ${ring - 1} environment(s) run this commit${all ? "; this environment waits for all of them" : ""}` };
  return { ok: true, ring };
}

export async function readRingGate(repo: RingGateRepo, input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string }): Promise<RingGate | "unavailable"> {
  try {
    const env = await repo.environment.findFirst({ where: { id: input.environmentId, organizationId: input.organizationId }, select: { tags: true } });
    const tags = env?.tags ?? [];
    const ring = ringOf(tags);
    if (ring === null) return { ok: true, ring };
    // Ring membership uses the same parser as fan-out, over every environment in the workspace.
    const all = await repo.environment.findMany({ where: { organizationId: input.organizationId }, orderBy: { id: "asc" }, select: { id: true, tags: true }, take: 20_001 });
    // Ring membership must be complete; past the limit, refuse rather than judge from part of the ring.
    if (all.length > 20_000) return "unavailable";
    const previousRing = ring > 0 ? all.filter((e) => ringOf(e.tags ?? []) === ring - 1) : [];
    const sameRing = all.filter((e) => ringOf(e.tags ?? []) === ring);
    const ids = [...previousRing, ...sameRing].map((e) => e.id);
    const executions = ids.length ? await repo.deploymentExecution.findMany({ where: { organizationId: input.organizationId, environmentId: { in: ids }, repositoryFullName: input.repositoryFullName }, orderBy: { createdAt: "desc" }, select: { environmentId: true, status: true, conclusion: true, createdAt: true, sourceCommitSha: true }, take: 50_000 }) : [];
    return decideRingGate({ environmentId: input.environmentId, tags, previousRing, sameRing, executions, commitSha: input.commitSha });
  } catch {
    return "unavailable";
  }
}
