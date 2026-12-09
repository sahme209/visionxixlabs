/**
 * What each environment of a V19 Hosting app gets, variable by variable: where each value comes from, what is set in
 * some environments but missing in others, and what the next deploy changes compared with the version running now.
 * Pure. The order mirrors a deploy: the environment's variables, then the workspace's shared variables linked to the
 * app, then the app's for all environments, then the app's for that one (`mergeConfig`), and V19 secrets last (the agent writes them after the plain values).
 *
 * Secrets are named, never valued. A running version's plain values are known (each rollout keeps the variables it
 * ran with); its secrets are not, so a secret never shows as changed.
 */

export type VariableSource = "environment" | "shared" | "app_all" | "app_env" | "secret";

export interface MatrixEnvInput {
  environmentId: string;
  environmentName: string;
  tier: string;
  /** The environment's own plain variables (Variables & secrets). */
  variables: Array<{ key: string; value: string }>;
  /** The plain variables the running version started with; null when nothing runs or it predates recording them. */
  running: Array<[string, string]> | null;
}

export interface MatrixInput {
  environments: MatrixEnvInput[];
  /** App variables: "*" for all environments, otherwise keyed by environment id. */
  appVariables: Record<string, Record<string, string>>;
  /** Shared variables linked to this app ("*" or keyed by environment id); an app's own value of the same name wins. */
  sharedVariables?: Record<string, Record<string, string>>;
  /** The app's V19 secrets as the environment variable they become, and which environments have a value ("" = all). */
  secrets: Array<{ key: string; environmentIds: string[] }>;
}

export interface MatrixCell {
  source: VariableSource | null;
  /** Plain value; null for a secret or a missing variable. */
  value: string | null;
  /** A plain value or secret that a lower layer also sets, so this one wins. */
  overrides: VariableSource | null;
  /** Compared with the running version: "added", "changed" or "removed" on the next deploy. Plain values only. */
  next: "added" | "changed" | "removed" | null;
}

export interface MatrixRow {
  key: string;
  cells: Record<string, MatrixCell>;
  /** Environments without it while at least one other has it. */
  missingIn: string[];
}

export interface VariableMatrix {
  environments: Array<{ environmentId: string; environmentName: string; tier: string; changesOnNextDeploy: number; runningKnown: boolean }>;
  rows: MatrixRow[];
  /** Plain sentences, most important first: gaps in production, other gaps, pending changes. */
  notes: string[];
  /** The gap sentences alone, in the same order. */
  gapNotes: string[];
  /** One sentence per environment whose next deploy changes variables. */
  pendingNotes: Array<{ environmentId: string; count: number; text: string }>;
}

const TIER_ORDER = ["prod", "preprod", "stage", "uat", "qa", "test", "dev"];
const rank = (tier: string) => { const i = TIER_ORDER.indexOf(tier); return i < 0 ? TIER_ORDER.length : i; };

/** The plain variables a deploy to this environment would hand the app, with where each came from. */
function plainFor(env: MatrixEnvInput, app: MatrixInput["appVariables"], shared: MatrixInput["appVariables"]): Map<string, { value: string; source: VariableSource; overrides: VariableSource | null }> {
  const out = new Map<string, { value: string; source: VariableSource; overrides: VariableSource | null }>();
  const put = (key: string, value: string, source: VariableSource) => { const prev = out.get(key); out.set(key, { value, source, overrides: prev?.source ?? null }); };
  for (const v of env.variables) put(v.key, v.value, "environment");
  for (const [k, v] of Object.entries(shared["*"] ?? {})) put(k, v, "shared");
  for (const [k, v] of Object.entries(shared[env.environmentId] ?? {})) put(k, v, "shared");
  for (const [k, v] of Object.entries(app["*"] ?? {})) put(k, v, "app_all");
  for (const [k, v] of Object.entries(app[env.environmentId] ?? {})) put(k, v, "app_env");
  return out;
}

export function variableMatrix(input: MatrixInput): VariableMatrix {
  const envs = [...input.environments];
  const keys = new Set<string>();
  const perEnv = new Map<string, Map<string, MatrixCell>>();
  for (const env of envs) {
    const plain = plainFor(env, input.appVariables, input.sharedVariables ?? {});
    const cells = new Map<string, MatrixCell>();
    const running = env.running ? new Map(env.running) : null;
    for (const [key, p] of plain) {
      const was = running?.get(key);
      cells.set(key, { source: p.source, value: p.value, overrides: p.overrides, next: running ? (was === undefined ? "added" : was !== p.value ? "changed" : null) : null });
    }
    for (const s of input.secrets) {
      if (!s.environmentIds.includes("") && !s.environmentIds.includes(env.environmentId)) continue;
      const prev = cells.get(s.key);
      // A secret replaces a plain value of the same name; whether that differs from what runs now isn't knowable.
      cells.set(s.key, { source: "secret", value: null, overrides: prev?.source ?? null, next: null });
    }
    if (running) for (const key of running.keys()) if (!cells.has(key)) cells.set(key, { source: null, value: null, overrides: null, next: "removed" });
    for (const k of cells.keys()) keys.add(k);
    perEnv.set(env.environmentId, cells);
  }

  const empty: MatrixCell = { source: null, value: null, overrides: null, next: null };
  const rows: MatrixRow[] = [...keys].sort().map((key) => {
    const cells: Record<string, MatrixCell> = {};
    for (const env of envs) cells[env.environmentId] = perEnv.get(env.environmentId)?.get(key) ?? empty;
    const present = envs.filter((e) => cells[e.environmentId].source !== null);
    const missingIn = present.length > 0 && present.length < envs.length ? envs.filter((e) => cells[e.environmentId].source === null).map((e) => e.environmentId) : [];
    return { key, cells, missingIn };
  });
  // Gaps first (production gaps before others), then the rest alphabetically.
  const gapRank = (r: MatrixRow) => (r.missingIn.length === 0 ? 99 : Math.min(...r.missingIn.map((id) => rank(envs.find((e) => e.environmentId === id)?.tier ?? ""))));
  rows.sort((a, b) => gapRank(a) - gapRank(b) || a.key.localeCompare(b.key));

  const name = (id: string) => envs.find((e) => e.environmentId === id)?.environmentName ?? "an environment";
  const notes: string[] = [];
  const gaps = rows.filter((r) => r.missingIn.length);
  const byEnv = new Map<string, string[]>();
  for (const r of gaps) for (const id of r.missingIn) byEnv.set(id, [...(byEnv.get(id) ?? []), r.key]);
  const gapEnvs = [...byEnv.keys()].sort((a, b) => rank(envs.find((e) => e.environmentId === a)?.tier ?? "") - rank(envs.find((e) => e.environmentId === b)?.tier ?? ""));
  for (const id of gapEnvs) {
    const missing = byEnv.get(id)!;
    const elsewhere = envs.filter((e) => e.environmentId !== id && missing.some((k) => perEnv.get(e.environmentId)?.get(k)?.source)).map((e) => e.environmentName);
    notes.push(`${name(id)} doesn't have ${list(missing)}, which ${list(elsewhere)} ${elsewhere.length === 1 ? "has" : "have"}.`);
  }
  const environments = envs.map((e) => {
    const changes = rows.filter((r) => r.cells[e.environmentId].next !== null).length;
    return { environmentId: e.environmentId, environmentName: e.environmentName, tier: e.tier, changesOnNextDeploy: changes, runningKnown: e.running !== null };
  });
  const gapNotes = [...notes];
  const pendingNotes = environments.filter((e) => e.changesOnNextDeploy).map((e) => ({ environmentId: e.environmentId, count: e.changesOnNextDeploy,
    text: `The next deploy to ${e.environmentName} changes ${e.changesOnNextDeploy} variable${e.changesOnNextDeploy === 1 ? "" : "s"} compared with the version running now.` }));
  notes.push(...pendingNotes.map((p) => p.text));
  return { environments, rows, notes, gapNotes, pendingNotes };
}

function list(xs: string[]): string {
  if (xs.length <= 2) return xs.join(" and ");
  return `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`;
}

/**
 * Where to copy a missing plain value from: the nearest environment by tier that has it as a plain value (so a gap in
 * Development takes Staging's value before Production's). Secrets are never copied; null when no plain value exists.
 */
export function copySource(matrix: Pick<VariableMatrix, "environments" | "rows">, key: string, environmentId: string): { environmentId: string; environmentName: string; value: string } | null {
  const row = matrix.rows.find((r) => r.key === key);
  const target = matrix.environments.find((e) => e.environmentId === environmentId);
  if (!row || !target || row.cells[environmentId]?.source) return null;
  const candidates = matrix.environments
    .filter((e) => e.environmentId !== environmentId)
    .map((e) => ({ e, cell: row.cells[e.environmentId] }))
    .filter((c): c is { e: typeof c.e; cell: MatrixCell & { value: string } } => Boolean(c.cell && c.cell.source && c.cell.source !== "secret" && c.cell.value !== null))
    .sort((a, b) => Math.abs(rank(a.e.tier) - rank(target.tier)) - Math.abs(rank(b.e.tier) - rank(target.tier)) || rank(b.e.tier) - rank(a.e.tier));
  const best = candidates[0];
  return best ? { environmentId: best.e.environmentId, environmentName: best.e.environmentName, value: best.cell.value } : null;
}
