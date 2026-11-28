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
 * - Batches: a `batch:K` tag limits how many environments in the same ring may be deploying the
 *   commit at once (the smallest K in the ring applies). Further environments wait their turn.
 * Fails closed on read errors.
 */
export function ringOf(tags: readonly string[]): number | null {
  const t = tags.find((x) => x.startsWith("ring:"));
  const n = t ? Number(t.slice(5)) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
}
function batchOf(tags: readonly string[]): number | null {
  const t = tags.find((x) => x.startsWith("batch:"));
  const n = t ? Number(t.slice(6)) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : null;
}

export type RingGateReason = "no_previous_ring_environment" | "previous_ring_not_deployed" | "previous_ring_failed" | "ring_batch_full";
export type RingGate = { ok: true; ring: number | null } | { ok: false; ring: number; previousRing: number; reason: RingGateReason; detail?: string };

export interface ExecutionRow { environmentId: string; status: string; conclusion: string | null; createdAt: Date }
export interface RingGateRepo {
  environment: {
    findFirst(args: { where: { id: string; organizationId: string }; select: { tags: true } }): Promise<{ tags: string[] } | null>;
    findMany(args: { where: { organizationId: string; tags: { has: string } }; select: { id: true; tags: true } }): Promise<Array<{ id: string; tags?: string[] }>>;
  };
  deploymentExecution: {
    findMany(args: { where: { organizationId: string; environmentId: { in: string[] }; repositoryFullName: string; sourceCommitSha: string }; orderBy: { createdAt: "desc" }; select: { environmentId: true; status: true; conclusion: true; createdAt: true }; take: number }): Promise<ExecutionRow[]>;
  };
}

/** The latest execution of the commit per environment. */
function latestPerEnvironment(rows: readonly ExecutionRow[]): Map<string, ExecutionRow> {
  const latest = new Map<string, ExecutionRow>();
  for (const r of rows) { const seen = latest.get(r.environmentId); if (!seen || r.createdAt > seen.createdAt) latest.set(r.environmentId, r); }
  return latest;
}
const succeeded = (r: ExecutionRow | undefined) => r?.status === "completed" && r.conclusion === "success";
const failed = (r: ExecutionRow | undefined) => r?.status === "completed" && !!r.conclusion && r.conclusion !== "success";
const inFlight = (r: ExecutionRow | undefined) => !!r && r.status !== "completed";

/** Pure decision from the environments and their latest executions of this commit. */
export function decideRingGate(input: { environmentId: string; tags: readonly string[]; previousRing: ReadonlyArray<{ id: string }>; sameRing: ReadonlyArray<{ id: string; tags?: readonly string[] }>; executions: readonly ExecutionRow[] }): RingGate {
  const ring = ringOf(input.tags);
  const latest = latestPerEnvironment(input.executions);
  const batch = [input.tags, ...input.sameRing.map((e) => e.tags ?? [])].map(batchOf).filter((n): n is number => n !== null).reduce<number | null>((m, n) => (m === null ? n : Math.min(m, n)), null);
  if (ring !== null && batch !== null) {
    const busy = input.sameRing.filter((e) => e.id !== input.environmentId && inFlight(latest.get(e.id))).length;
    if (busy >= batch) return { ok: false, ring, previousRing: Math.max(ring - 1, 0), reason: "ring_batch_full", detail: `${busy} of at most ${batch} environments in ring ${ring} are deploying this commit` };
  }
  if (ring === null || ring === 0) return { ok: true, ring };
  if (input.previousRing.length === 0) return { ok: false, ring, previousRing: ring - 1, reason: "no_previous_ring_environment" };
  const prev = input.previousRing.map((e) => latest.get(e.id));
  if (prev.some(failed)) return { ok: false, ring, previousRing: ring - 1, reason: "previous_ring_failed", detail: `${prev.filter(failed).length} ring ${ring - 1} environment(s) failed this commit` };
  const all = input.tags.includes("rollout:all");
  const done = prev.filter(succeeded).length;
  if (all ? done < prev.length : done === 0) return { ok: false, ring, previousRing: ring - 1, reason: "previous_ring_not_deployed", detail: `${done} of ${prev.length} ring ${ring - 1} environment(s) deployed this commit${all ? "; this environment waits for all of them" : ""}` };
  return { ok: true, ring };
}

export async function readRingGate(repo: RingGateRepo, input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string }): Promise<RingGate | "unavailable"> {
  try {
    const env = await repo.environment.findFirst({ where: { id: input.environmentId, organizationId: input.organizationId }, select: { tags: true } });
    const tags = env?.tags ?? [];
    const ring = ringOf(tags);
    if (ring === null) return { ok: true, ring };
    const [previousRing, sameRing] = await Promise.all([
      ring > 0 ? repo.environment.findMany({ where: { organizationId: input.organizationId, tags: { has: `ring:${ring - 1}` } }, select: { id: true, tags: true } }) : Promise.resolve([]),
      repo.environment.findMany({ where: { organizationId: input.organizationId, tags: { has: `ring:${ring}` } }, select: { id: true, tags: true } }),
    ]);
    const ids = [...previousRing, ...sameRing].map((e) => e.id);
    const executions = ids.length ? await repo.deploymentExecution.findMany({ where: { organizationId: input.organizationId, environmentId: { in: ids }, repositoryFullName: input.repositoryFullName, sourceCommitSha: input.commitSha }, orderBy: { createdAt: "desc" }, select: { environmentId: true, status: true, conclusion: true, createdAt: true }, take: 2000 }) : [];
    return decideRingGate({ environmentId: input.environmentId, tags, previousRing, sameRing, executions });
  } catch {
    return "unavailable";
  }
}
