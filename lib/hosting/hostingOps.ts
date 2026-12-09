/**
 * V19 Hosting operations: pure decisions for scaling, Git auto-deploy, deploy hooks, scheduled jobs, app
 * variables, traffic and uptime, and runtime events. No I/O, no Node-only imports (safe in the browser).
 */
import { firewallHitsOf } from "@/lib/hosting/hostingFirewallRules";
import { REPOSITORY_RE } from "@/lib/releaseops/serviceTargets";

export const MAX_INSTANCES = 10;
export const MAX_JOBS = 10;
export const MAX_VARIABLES_PER_SCOPE = 100;
export const TRAFFIC_RETENTION_MS = 7 * 86_400_000;
export const JOB_TIMEOUT_MS = 15 * 60_000;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const JOB_NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BRANCH_RE = /^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._\/-]{1,200}$/;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

// ---------- scaling ----------

export interface ScaleInput { instances: number; cpuLimit: number | null; memoryLimitMb: number | null }
export type ScaleError = "instances_invalid" | "cpu_limit_invalid" | "memory_limit_invalid";
export function validateScale(raw: Record<string, unknown>): { ok: true; value: ScaleInput } | { ok: false; error: ScaleError } {
  const instances = raw.instances === undefined ? 1 : Number(raw.instances);
  if (!Number.isInteger(instances) || instances < 1 || instances > MAX_INSTANCES) return { ok: false, error: "instances_invalid" };
  const cpu = raw.cpuLimit === undefined || raw.cpuLimit === null || raw.cpuLimit === "" ? null : Number(raw.cpuLimit);
  if (cpu !== null && (!Number.isFinite(cpu) || cpu < 0.1 || cpu > 64)) return { ok: false, error: "cpu_limit_invalid" };
  const mem = raw.memoryLimitMb === undefined || raw.memoryLimitMb === null || raw.memoryLimitMb === "" ? null : Number(raw.memoryLimitMb);
  if (mem !== null && (!Number.isInteger(mem) || mem < 64 || mem > 262_144)) return { ok: false, error: "memory_limit_invalid" };
  return { ok: true, value: { instances, cpuLimit: cpu === null ? null : Math.round(cpu * 100) / 100, memoryLimitMb: mem } };
}

/** The label the agent puts on each copy, so a change of limits is noticed and applied in place. */
export function limitsLabel(cpuLimit: number | null, memoryLimitMb: number | null): string {
  return `cpu=${cpuLimit ?? "none"};mem=${memoryLimitMb ?? "none"}`;
}

/** Readable form of a limits label, e.g. "0.5 CPU, 256 MB memory" or "No CPU or memory limit". */
export function describeLimits(label: string): string {
  const m = /^cpu=([^;]+);mem=(.+)$/.exec(label.trim());
  if (!m) return label;
  const cpu = m[1] === "none" ? null : `${m[1]} CPU`;
  const mem = m[2] === "none" ? null : `${m[2]} MB memory`;
  if (!cpu && !mem) return "No CPU or memory limit";
  return [cpu ?? "no CPU limit", mem ?? "no memory limit"].join(", ");
}

// ---------- Git auto-deploy and deploy hooks ----------

export function validBranch(branch: unknown): branch is string {
  return typeof branch === "string" && BRANCH_RE.test(branch) && !branch.endsWith(".lock") && !branch.endsWith("/");
}

export type PushDecision = { action: "deploy"; installationId: string; repositoryFullName: string; branch: string; commitSha: string } | { action: "ignore"; reason: string };
interface PushPayload { ref?: unknown; after?: unknown; deleted?: unknown; installation?: { id?: unknown }; repository?: { full_name?: unknown } }
/** What a GitHub push delivery means for auto-deploy: only new commits on a branch count (not tags or deletions). */
export function pushDecision(payload: unknown): PushDecision {
  const p = (payload && typeof payload === "object" ? payload : {}) as PushPayload;
  const ref = typeof p.ref === "string" ? p.ref : "";
  if (!ref.startsWith("refs/heads/")) return { action: "ignore", reason: "not_a_branch" };
  if (p.deleted === true) return { action: "ignore", reason: "branch_deleted" };
  const commitSha = typeof p.after === "string" && /^[0-9a-f]{40}$/.test(p.after) && !/^0+$/.test(p.after) ? p.after : "";
  if (!commitSha) return { action: "ignore", reason: "no_commit" };
  const installationId = typeof p.installation?.id === "number" && Number.isSafeInteger(p.installation.id) ? String(p.installation.id) : "";
  const repositoryFullName = typeof p.repository?.full_name === "string" ? p.repository.full_name.toLowerCase() : "";
  const branch = ref.slice("refs/heads/".length);
  if (!installationId || !REPOSITORY_RE.test(repositoryFullName) || !validBranch(branch)) return { action: "ignore", reason: "not_a_push" };
  return { action: "deploy", installationId, repositoryFullName, branch, commitSha };
}

/**
 * Whether a push changed anything an app in `rootDirectory` depends on, from the file lists GitHub includes in
 * the push. "no" only when every listed file sits outside the folder and outside the repository's top level
 * (shared lockfiles and configs there can affect any app); "unknown" when GitHub left the list incomplete.
 */
export function pushTouchesRoot(payload: unknown, rootDirectory: string): "yes" | "no" | "unknown" {
  const root = rootDirectory.replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!root || root === ".") return "yes";
  const p = (payload && typeof payload === "object" ? payload : {}) as { commits?: unknown; forced?: unknown; created?: unknown };
  if (p.forced === true || p.created === true || !Array.isArray(p.commits) || p.commits.length === 0 || p.commits.length >= 20) return "unknown";
  const files: string[] = [];
  for (const c of p.commits) {
    const commit = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    for (const key of ["added", "removed", "modified"]) {
      const list = commit[key];
      if (!Array.isArray(list)) return "unknown";
      for (const f of list) if (typeof f === "string") files.push(f);
    }
  }
  if (!files.length) return "unknown";
  return files.some((f) => !f.includes("/") || f === root || f.startsWith(`${root}/`)) ? "yes" : "no";
}

export function deployHookTokenShapeOk(token: string): boolean { return /^v19dh_[A-Za-z0-9_-]{43}$/.test(token); }

// ---------- scheduled jobs (5-field cron, UTC) ----------

const FIELDS: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
export interface CronSpec { minute: Set<number>; hour: Set<number>; day: Set<number>; month: Set<number>; weekday: Set<number>; dayAny: boolean; weekdayAny: boolean }

/** "*\/15 9-17 * * 1-5" -> sets of allowed values; null when invalid. Sunday is 0 (7 also accepted). */
export function parseCron(expr: string): CronSpec | null {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const sets: Set<number>[] = [];
  for (let i = 0; i < 5; i++) {
    const [lo, hi] = FIELDS[i];
    const set = new Set<number>();
    for (const item of parts[i].split(",")) {
      const m = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(item);
      if (!m) return null;
      let a = lo, b = hi;
      if (m[2] !== undefined) { a = Number(m[2]); b = m[3] !== undefined ? Number(m[3]) : (m[4] !== undefined ? hi : a); }
      const step = m[4] !== undefined ? Number(m[4]) : 1;
      if (step < 1 || a < lo || b > hi || a > b) return null;
      for (let v = a; v <= b; v += step) set.add(v);
    }
    if (i === 4 && set.delete(7)) set.add(0);
    sets.push(set);
  }
  return { minute: sets[0], hour: sets[1], day: sets[2], month: sets[3], weekday: sets[4], dayAny: parts[2] === "*", weekdayAny: parts[4] === "*" };
}

export function cronMatches(spec: CronSpec, at: Date): boolean {
  if (!spec.minute.has(at.getUTCMinutes()) || !spec.hour.has(at.getUTCHours()) || !spec.month.has(at.getUTCMonth() + 1)) return false;
  const day = spec.day.has(at.getUTCDate()), weekday = spec.weekday.has(at.getUTCDay());
  // Standard cron: when both day fields are restricted, either one matching is enough.
  if (!spec.dayAny && !spec.weekdayAny) return day || weekday;
  return day && weekday;
}

/** The next minute (UTC) the schedule runs, within a year, or null. */
export function nextCronRun(expr: string, from: Date): Date | null {
  const spec = parseCron(expr);
  if (!spec) return null;
  const t = new Date(Math.floor(from.getTime() / 60_000) * 60_000 + 60_000);
  for (let i = 0; i < 366 * 24 * 60; i++, t.setTime(t.getTime() + 60_000)) {
    if (!spec.month.has(t.getUTCMonth() + 1)) { t.setUTCDate(1); t.setUTCHours(0, 0, 0, 0); t.setUTCMonth(t.getUTCMonth() + 1); t.setTime(t.getTime() - 60_000); continue; }
    if (cronMatches(spec, t)) return new Date(t);
  }
  return null;
}

/** The latest minute (UTC) at or before `atOrBefore` the schedule runs, looking back at most `lookbackMinutes`, or null. */
export function previousCronRun(expr: string, atOrBefore: Date, lookbackMinutes = 8 * 24 * 60): Date | null {
  const spec = parseCron(expr);
  if (!spec) return null;
  const t = new Date(Math.floor(atOrBefore.getTime() / 60_000) * 60_000);
  for (let i = 0; i <= lookbackMinutes; i++, t.setTime(t.getTime() - 60_000)) if (cronMatches(spec, t)) return new Date(t);
  return null;
}

/** A plain-words reading of common schedules, else the expression itself. */
export function describeCron(expr: string): string {
  const e = expr.trim().replace(/\s+/g, " ");
  const every = /^\*\/(\d+) \* \* \* \*$/.exec(e);
  if (e === "* * * * *") return "Every minute";
  if (every) return `Every ${every[1]} minutes`;
  const hourly = /^(\d{1,2}) \* \* \* \*$/.exec(e);
  if (hourly) return `Hourly at :${hourly[1].padStart(2, "0")}`;
  const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(e);
  if (daily) return `Daily at ${daily[2].padStart(2, "0")}:${daily[1].padStart(2, "0")} UTC`;
  const weekdays = /^(\d{1,2}) (\d{1,2}) \* \* 1-5$/.exec(e);
  if (weekdays) return `Weekdays at ${weekdays[2].padStart(2, "0")}:${weekdays[1].padStart(2, "0")} UTC`;
  return `${e} (UTC)`;
}

export interface JobDef { name: string; schedule: string; command: string }
export type JobsError = "too_many_jobs" | "job_name_invalid" | "job_name_taken" | "schedule_invalid" | "command_invalid";
export function validateJobs(raw: unknown): { ok: true; value: JobDef[] } | { ok: false; error: JobsError; index?: number } {
  if (!Array.isArray(raw)) return { ok: false, error: "command_invalid" };
  if (raw.length > MAX_JOBS) return { ok: false, error: "too_many_jobs" };
  const out: JobDef[] = [];
  for (const [index, item] of raw.entries()) {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const name = typeof x.name === "string" ? x.name.trim().toLowerCase() : "";
    if (!JOB_NAME_RE.test(name)) return { ok: false, error: "job_name_invalid", index };
    if (out.some((j) => j.name === name)) return { ok: false, error: "job_name_taken", index };
    const schedule = typeof x.schedule === "string" ? x.schedule.trim().replace(/\s+/g, " ") : "";
    if (!parseCron(schedule)) return { ok: false, error: "schedule_invalid", index };
    const command = typeof x.command === "string" ? x.command.trim() : "";
    if (!command || command.length > 1000 || /[\u0000-\u0008\u000b-\u001f]/.test(command)) return { ok: false, error: "command_invalid", index };
    out.push({ name, schedule, command });
  }
  return { ok: true, value: out };
}
export function jobsOf(raw: unknown): JobDef[] { const r = validateJobs(raw); return r.ok ? r.value : []; }

// ---------- app variables ----------

/** Names V19 sets itself; an app variable can't override them. */
const RESERVED = /^(PORT|V19_[A-Z0-9_]*)$/;
export type VariablesError = "variable_key_invalid" | "variable_key_reserved" | "variable_value_invalid" | "too_many_variables" | "scope_invalid" | "too_many_branches";
export type AppVariables = Record<string, Record<string, string>>;
/** Why a name can't be a variable, or null when it can. */
export function variableKeyProblem(key: string): "variable_key_invalid" | "variable_key_reserved" | null {
  if (!ENV_KEY_RE.test(key)) return "variable_key_invalid";
  if (RESERVED.test(key)) return "variable_key_reserved";
  return null;
}

/** Scope of app variables every preview gets (pull requests, folder deploys, release addresses). */
export const PREVIEW_SCOPE = "preview";
/** At most this many branches can have their own preview variables. */
export const MAX_PREVIEW_BRANCHES = 20;
/** Scope of app variables only pull-request previews from this branch get: "preview:<branch>". */
export function branchScope(branch: string): string { return `${PREVIEW_SCOPE}:${branch}`; }
/** The branch of a "preview:<branch>" scope, or null when the scope is not a branch scope. */
export function scopeBranch(scope: string): string | null {
  if (!scope.startsWith(`${PREVIEW_SCOPE}:`)) return null;
  const branch = scope.slice(PREVIEW_SCOPE.length + 1);
  return validBranch(branch) ? branch : null;
}
/** "preview" or a valid "preview:<branch>". */
export function isPreviewScope(scope: string): boolean { return scope === PREVIEW_SCOPE || scopeBranch(scope) !== null; }
/** Plain words for where an app variable applies. */
export function scopeLabel(scope: string, environmentName: (id: string) => string | null): string {
  if (scope === "*") return "All environments";
  if (scope === PREVIEW_SCOPE) return "All previews";
  const branch = scopeBranch(scope);
  if (branch) return `Previews of ${branch}`;
  return environmentName(scope) ?? "Removed environment";
}

/**
 * { "*": { KEY: value }, "<environmentId>": { KEY: value }, "preview": { KEY: value }, "preview:<branch>": { KEY: value } }
 * with valid keys and bounded values.
 */
export function validateVariables(raw: unknown, environmentIds: readonly string[]): { ok: true; value: AppVariables } | { ok: false; error: VariablesError; key?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "scope_invalid" };
  const out: AppVariables = {};
  let branches = 0;
  for (const [scope, values] of Object.entries(raw as Record<string, unknown>)) {
    if (scope !== "*" && !environmentIds.includes(scope) && !isPreviewScope(scope)) return { ok: false, error: "scope_invalid" };
    if (scopeBranch(scope) !== null && ++branches > MAX_PREVIEW_BRANCHES) return { ok: false, error: "too_many_branches" };
    if (!values || typeof values !== "object" || Array.isArray(values)) return { ok: false, error: "scope_invalid" };
    const entries = Object.entries(values as Record<string, unknown>);
    if (entries.length > MAX_VARIABLES_PER_SCOPE) return { ok: false, error: "too_many_variables" };
    const clean: Record<string, string> = {};
    for (const [key, value] of entries) {
      if (!ENV_KEY_RE.test(key)) return { ok: false, error: "variable_key_invalid", key };
      if (RESERVED.test(key)) return { ok: false, error: "variable_key_reserved", key };
      if (typeof value !== "string" || value.length > 4096 || value.includes("\u0000")) return { ok: false, error: "variable_value_invalid", key };
      clean[key] = value;
    }
    if (Object.keys(clean).length) out[scope] = clean;
  }
  return { ok: true, value: out };
}
export function variablesOf(raw: unknown): AppVariables {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: AppVariables = {};
  for (const [scope, values] of Object.entries(raw as Record<string, unknown>)) {
    if (!values || typeof values !== "object") continue;
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(values as Record<string, unknown>)) if (ENV_KEY_RE.test(k) && !RESERVED.test(k) && typeof v === "string") clean[k] = v.slice(0, 4096);
    out[scope] = clean;
  }
  return out;
}

/** The variables a deploy hands the app: the environment's, then the app's for all environments, then the app's for this one. */
export function mergeConfig(environmentPairs: Array<[string, string]>, appVariables: AppVariables, environmentId: string | null): Array<[string, string]> {
  const merged = new Map<string, string>(environmentPairs);
  for (const [k, v] of Object.entries(appVariables["*"] ?? {})) merged.set(k, v);
  if (environmentId) for (const [k, v] of Object.entries(appVariables[environmentId] ?? {})) merged.set(k, v);
  return [...merged.entries()];
}

/**
 * The plain variables a preview runs with, later layers winning: the earliest environment's own variables, the
 * app's for all environments, the app's for that environment, the app's for all previews, then (pull requests only)
 * the app's for the preview's branch. Never secrets: secrets are not in any of these layers.
 */
export function previewConfig(environmentPairs: Array<[string, string]>, appVariables: AppVariables, environmentId: string | null, branch: string | null): Array<[string, string]> {
  const merged = new Map<string, string>(mergeConfig(environmentPairs, appVariables, environmentId));
  for (const [k, v] of Object.entries(appVariables[PREVIEW_SCOPE] ?? {})) merged.set(k, v);
  if (branch && validBranch(branch)) for (const [k, v] of Object.entries(appVariables[branchScope(branch)] ?? {})) merged.set(k, v);
  return [...merged.entries()];
}

// ---------- traffic, uptime and events from the agent ----------

export interface TopPath { path: string; method: string; count: number; errors: number; p95Ms: number | null }
/** During a gradual rollout: one minute of one version's share of a slot's traffic. */
export interface VersionTraffic { rolloutId: string; role: "stable" | "canary"; requests: number; errors: number; p95Ms: number | null; probeOk: boolean | null }
/** One request from the minute's request log: all errors and slow requests (capped) and a sample of the rest. */
export type RequestLogKind = "error" | "client" | "slow" | "sample";
export interface RequestLogLine { at: number; method: string; path: string; status: number; ms: number | null; bytes: number; kind: RequestLogKind }
export const REQUEST_LOG_RETENTION_MS = 3 * 86_400_000;
const LOG_KINDS: readonly RequestLogKind[] = ["error", "client", "slow", "sample"];
export type RuntimeLogLevel = "error" | "warn" | "info";
export interface RuntimeLogLine { at: number; level: RuntimeLogLevel; text: string; copy: number }
/** What the live version printed in one minute (agent 0.10.0+): at most 60 lines, errors first, and how many were left out. */
export interface SlotRuntimeLog { rolloutId: string; lines: RuntimeLogLine[]; dropped: number }
export const RUNTIME_LOG_RETENTION_MS = 3 * 86_400_000;
const RUNTIME_LEVELS: readonly RuntimeLogLevel[] = ["error", "warn", "info"];
export interface SlotTraffic { requestLog?: RequestLogLine[]; runtimeLog?: SlotRuntimeLog; slot: string; requests: number; status2xx: number; status3xx: number; status4xx: number; status5xx: number; p50Ms: number | null; p95Ms: number | null; p99Ms: number | null; bytesOut: number; topPaths: TopPath[]; probeOk: boolean | null; probeMs: number | null; versions?: VersionTraffic[]; firewallHits?: Record<string, number> }
const int = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);

export function parseTraffic(raw: unknown): SlotTraffic[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.slot !== "string" || !SLOT_RE.test(x.slot)) return [];
    const n = (k: string) => int(x[k], 10_000_000) ?? 0;
    const ms = (k: string) => int(x[k], 3_600_000);
    const topPaths = (Array.isArray(x.topPaths) ? x.topPaths : []).slice(0, 10).flatMap((p) => {
      const y = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const path = typeof y.path === "string" ? y.path.replace(/[^\x21-\x7E]/g, "").slice(0, 120) : "";
      const method = typeof y.method === "string" && /^[A-Z]{3,7}$/.test(y.method) ? y.method : "";
      const count = int(y.count, 10_000_000);
      return path.startsWith("/") && method && count !== null ? [{ path, method, count, errors: int(y.errors, 10_000_000) ?? 0, p95Ms: int(y.p95Ms, 3_600_000) }] : [];
    });
    const probeMs = int(x.probeMs, 120_000);
    const requestLog = (Array.isArray(x.requestLog) ? x.requestLog : []).slice(0, 60).flatMap((p): RequestLogLine[] => {
      const y = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const path = typeof y.path === "string" ? y.path.replace(/[^\x21-\x7E]/g, "").slice(0, 120) : "";
      const method = typeof y.method === "string" && /^[A-Z]{3,7}$/.test(y.method) ? y.method : "";
      const status = int(y.status, 999);
      const at = typeof y.at === "number" && Number.isFinite(y.at) ? Math.round(y.at) : null;
      const kind = LOG_KINDS.includes(y.kind as RequestLogKind) ? (y.kind as RequestLogKind) : null;
      if (!path.startsWith("/") || !method || status === null || status < 100 || at === null || !kind) return [];
      return [{ at, method, path, status, ms: int(y.ms, 3_600_000), bytes: int(y.bytes, 2_000_000_000) ?? 0, kind }];
    });
    const runtimeLog = parseRuntimeLog(x.runtimeLog);
    const firewallHits = firewallHitsOf(x.firewallHits);
    const versions = (Array.isArray(x.versions) ? x.versions : []).slice(0, 2).flatMap((v): VersionTraffic[] => {
      const y = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
      if (typeof y.rolloutId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(y.rolloutId) || (y.role !== "stable" && y.role !== "canary")) return [];
      const requests = int(y.requests, 10_000_000) ?? 0;
      return [{ rolloutId: y.rolloutId, role: y.role, requests, errors: Math.min(int(y.errors, 10_000_000) ?? 0, requests), p95Ms: int(y.p95Ms, 3_600_000), probeOk: typeof y.probeOk === "boolean" ? y.probeOk : null }];
    });
    return [{ slot: x.slot, requests: n("requests"), status2xx: n("status2xx"), status3xx: n("status3xx"), status4xx: n("status4xx"), status5xx: n("status5xx"), p50Ms: ms("p50Ms"), p95Ms: ms("p95Ms"), p99Ms: ms("p99Ms"), bytesOut: typeof x.bytesOut === "number" && Number.isFinite(x.bytesOut) && x.bytesOut >= 0 ? Math.min(x.bytesOut, 1e13) : 0, topPaths, probeOk: typeof x.probeOk === "boolean" ? x.probeOk : null, probeMs, ...(versions.length === 2 ? { versions } : {}), ...(requestLog.length ? { requestLog } : {}), ...(runtimeLog ? { runtimeLog } : {}), ...(Object.keys(firewallHits).length ? { firewallHits } : {}) }];
  });
}

function parseRuntimeLog(raw: unknown): SlotRuntimeLog | null {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof x.rolloutId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(x.rolloutId)) return null;
  const lines = (Array.isArray(x.lines) ? x.lines : []).slice(0, 60).flatMap((p): RuntimeLogLine[] => {
    const y = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    // Control characters (terminal colours included) are removed; the text stays readable as printed.
    const text = typeof y.text === "string" ? y.text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, 1000) : "";
    const at = typeof y.at === "number" && Number.isFinite(y.at) ? Math.round(y.at) : null;
    const level = RUNTIME_LEVELS.includes(y.level as RuntimeLogLevel) ? (y.level as RuntimeLogLevel) : "info";
    if (!text || at === null) return [];
    return [{ at, level, text, copy: int(y.copy, 10) ?? 1 }];
  });
  const dropped = int(x.dropped, 10_000_000) ?? 0;
  return lines.length || dropped ? { rolloutId: x.rolloutId, lines, dropped } : null;
}

export type RuntimeEventKind = "crashed" | "out_of_memory" | "restarted" | "recovered" | "down" | "up" | "scaled" | "limits_applied";
const EVENT_KINDS: readonly RuntimeEventKind[] = ["crashed", "out_of_memory", "restarted", "recovered", "down", "up", "scaled", "limits_applied"];
export interface RuntimeEvent { slot: string; rolloutId: string | null; kind: RuntimeEventKind; detail: string }
export function parseEvents(raw: unknown): RuntimeEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 50).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.slot !== "string" || !SLOT_RE.test(x.slot) || !EVENT_KINDS.includes(x.kind as RuntimeEventKind)) return [];
    return [{ slot: x.slot, rolloutId: typeof x.rolloutId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x.rolloutId) ? x.rolloutId : null, kind: x.kind as RuntimeEventKind, detail: typeof x.detail === "string" ? x.detail.replace(/[^\x20-\x7E]/g, " ").slice(0, 300) : "" }];
  });
}

export interface JobResult { runId: string | null; slot: string; name: string; status: "running" | "succeeded" | "failed"; exitCode: number | null; logTail: string | null; startedAt: Date | null; finishedAt: Date | null }
export function parseJobResults(raw: unknown): JobResult[] {
  if (!Array.isArray(raw)) return [];
  const date = (v: unknown) => { const d = typeof v === "string" ? new Date(v) : null; return d && Number.isFinite(d.getTime()) ? d : null; };
  return raw.slice(0, 50).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.slot !== "string" || !SLOT_RE.test(x.slot) || typeof x.name !== "string" || !JOB_NAME_RE.test(x.name)) return [];
    if (x.status !== "running" && x.status !== "succeeded" && x.status !== "failed") return [];
    return [{ runId: typeof x.runId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x.runId) ? x.runId : null, slot: x.slot, name: x.name, status: x.status, exitCode: typeof x.exitCode === "number" && Number.isInteger(x.exitCode) ? x.exitCode : null, logTail: typeof x.logTail === "string" ? x.logTail.slice(-8000) : null, startedAt: date(x.startedAt), finishedAt: date(x.finishedAt) }];
  });
}

export interface TrafficPoint { at: string | Date; requests: number; status2xx: number; status3xx: number; status4xx: number; status5xx: number; p50Ms: number | null; p95Ms: number | null; bytesOut: number; probeOk: boolean | null; probeMs: number | null }
export interface TrafficSummary { requests: number; errorRate: number | null; p50Ms: number | null; p95Ms: number | null; bytesOut: number; uptime: number | null; probes: number; avgProbeMs: number | null }
/** Totals over a window. Latency percentiles are request-weighted across minutes (an approximation, labelled as such). */
export function summarizeTraffic(points: TrafficPoint[]): TrafficSummary {
  const requests = points.reduce((a, p) => a + p.requests, 0);
  const errors = points.reduce((a, p) => a + p.status5xx, 0);
  const weighted = (key: "p50Ms" | "p95Ms") => {
    const rows = points.filter((p) => p[key] !== null && p.requests > 0);
    const w = rows.reduce((a, p) => a + p.requests, 0);
    return w ? Math.round(rows.reduce((a, p) => a + (p[key] as number) * p.requests, 0) / w) : null;
  };
  const probes = points.filter((p) => p.probeOk !== null);
  const okProbes = probes.filter((p) => p.probeOk);
  const timed = okProbes.filter((p) => p.probeMs !== null);
  return {
    requests, errorRate: requests ? errors / requests : null, p50Ms: weighted("p50Ms"), p95Ms: weighted("p95Ms"),
    bytesOut: points.reduce((a, p) => a + p.bytesOut, 0),
    uptime: probes.length ? okProbes.length / probes.length : null, probes: probes.length,
    avgProbeMs: timed.length ? Math.round(timed.reduce((a, p) => a + (p.probeMs as number), 0) / timed.length) : null,
  };
}

/** Bucket minute samples into at most `buckets` points for charts. */
export function bucketTraffic<T extends TrafficPoint>(points: T[], from: Date, to: Date, buckets: number): TrafficPoint[] {
  const span = Math.max(60_000, to.getTime() - from.getTime());
  const size = span / buckets;
  const out: TrafficPoint[] = Array.from({ length: buckets }, (_, i) => ({ at: new Date(from.getTime() + i * size).toISOString(), requests: 0, status2xx: 0, status3xx: 0, status4xx: 0, status5xx: 0, p50Ms: null, p95Ms: null, bytesOut: 0, probeOk: null, probeMs: null }));
  const weights = new Array<number>(buckets).fill(0);
  const probeState: Array<{ n: number; ok: number }> = Array.from({ length: buckets }, () => ({ n: 0, ok: 0 }));
  for (const p of points) {
    const i = Math.floor((new Date(p.at).getTime() - from.getTime()) / size);
    if (i < 0 || i >= buckets) continue;
    const b = out[i];
    for (const k of ["requests", "status2xx", "status3xx", "status4xx", "status5xx", "bytesOut"] as const) b[k] += p[k];
    if (p.p95Ms !== null && p.requests > 0) {
      const w = weights[i];
      b.p95Ms = Math.round(((b.p95Ms ?? 0) * w + p.p95Ms * p.requests) / (w + p.requests));
      b.p50Ms = p.p50Ms === null ? b.p50Ms : Math.round(((b.p50Ms ?? 0) * w + p.p50Ms * p.requests) / (w + p.requests));
      weights[i] = w + p.requests;
    }
    if (p.probeOk !== null) { probeState[i].n++; if (p.probeOk) probeState[i].ok++; }
  }
  probeState.forEach((s, i) => { if (s.n) out[i].probeOk = s.ok === s.n; });
  return out;
}

/** Merge the busiest paths of many minutes into one ranked list. */
export function mergeTopPaths(lists: TopPath[][], limit = 8): TopPath[] {
  const map = new Map<string, TopPath & { w: number }>();
  for (const list of lists) for (const p of list) {
    const key = `${p.method} ${p.path}`;
    const cur = map.get(key) ?? { ...p, count: 0, errors: 0, p95Ms: null, w: 0 };
    if (p.p95Ms !== null) { cur.p95Ms = Math.round(((cur.p95Ms ?? 0) * cur.w + p.p95Ms * p.count) / (cur.w + p.count || 1)); cur.w += p.count; }
    cur.count += p.count; cur.errors += p.errors;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, limit).map((p) => ({ path: p.path, method: p.method, count: p.count, errors: p.errors, p95Ms: p.p95Ms }));
}
