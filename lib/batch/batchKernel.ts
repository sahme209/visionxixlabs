/**
 * V19 Batch: pure rules for governed batch flows (docs/product/v19-batch.md). No I/O here.
 *
 * A flow is one DAG of container tasks that runs on one V19 Hosting server. Its definition only changes through
 * an approved change request; each run records which approved version it ran and is sealed with a digest.
 */
import { createHash } from "node:crypto";
import { nextCronRun, parseCron } from "@/lib/hosting/hostingOps";

export const BATCH_MAX_TASKS = 30;
export const BATCH_MAX_ENV = 20;
export const BATCH_MAX_COMMAND_CHARS = 4000;
export const BATCH_MAX_TIMEOUT_MINUTES = 360;
export const BATCH_DEFAULT_TIMEOUT_MINUTES = 30;
export const BATCH_MAX_RETRIES = 5;
export const BATCH_MAX_RETRY_DELAY_SECONDS = 3600;
export const BATCH_MAX_SLA_MINUTES = 7 * 24 * 60;
export const BATCH_MAX_ACTIVE_RUNS = 5;
export const BATCH_MAX_BACKFILL_RUNS = 100;
/** A server that stops reporting on a running task for this long loses it (counts as a failed attempt). */
export const BATCH_LEASE_MS = 3 * 60_000;
export const BATCH_LOG_TAIL_CHARS = 100_000;

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const RESERVED_ENV = new Set(["HOME", "PATH", "USER", "HOSTNAME", "V19_RUN_ID", "V19_TASK", "V19_ATTEMPT", "V19_LOGICAL_DATE", "V19_FLOW"]);
/** Credentials never go in plain env: refuse keys that look like credentials and point at V19 Secrets by name instead. */
const CREDENTIAL_KEY_RE = /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|CREDENTIAL|ACCESS_?KEY)/;
/** A Docker image reference: [registry/]repo[:tag][@sha256:digest]. */
const IMAGE_RE = /^(?:[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d{1,5})?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,127})?(?:@sha256:[0-9a-f]{64})?$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

export interface BatchTask {
  name: string;
  command: string;
  dependsOn: string[];
  retries: number;
  retryDelaySeconds: number;
  timeoutMinutes: number;
}

export interface BatchDefinition {
  name: string;
  serverId: string;
  environmentId: string | null;
  /** 5-field cron in UTC, or null for runs started by hand only. */
  schedule: string | null;
  image: string;
  slaMinutes: number | null;
  maxActiveRuns: number;
  env: Record<string, string>;
  /**
   * V19 Secrets the tasks receive as environment variables (secret name → upper-case key, as for hosting apps),
   * resolved for the flow's environment when a task starts. Omitted when empty, so older definitions keep their digest.
   */
  secrets?: string[];
  /**
   * Flows (by name) this flow runs after: once every one of them has a succeeded run for the same data date, V19
   * starts this flow for that date (trigger "upstream"). Omitted when empty, so older definitions keep their digest.
   */
  after?: string[];
  tasks: BatchTask[];
}

export const BATCH_MAX_UPSTREAM_FLOWS = 5;

export type BatchDefinitionError =
  | "definition_not_object" | "name_invalid" | "server_required" | "environment_invalid" | "schedule_invalid"
  | "image_invalid" | "sla_invalid" | "max_active_runs_invalid" | "env_invalid" | "env_credential_named"
  | "tasks_required" | "too_many_tasks" | "task_name_invalid" | "task_name_duplicate" | "task_command_invalid"
  | "task_retries_invalid" | "task_retry_delay_invalid" | "task_timeout_invalid" | "dependency_unknown"
  | "dependency_self" | "dependency_cycle" | "secrets_invalid" | "after_invalid" | "after_self";

function int(value: unknown, fallback: number, lo: number, hi: number): number | null {
  if (value === undefined || value === null) return fallback;
  return typeof value === "number" && Number.isInteger(value) && value >= lo && value <= hi ? value : null;
}

type Parsed = { ok: true; definition: BatchDefinition } | { ok: false; error: BatchDefinitionError; detail?: string };

/** Validate and normalize a flow definition (form or JSON). Unknown keys are dropped. */
export function parseDefinition(raw: unknown): Parsed {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "definition_not_object" };
  const input = raw as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!NAME_RE.test(name)) return { ok: false, error: "name_invalid" };
  if (typeof input.serverId !== "string" || !ID_RE.test(input.serverId)) return { ok: false, error: "server_required" };
  let environmentId: string | null = null;
  if (input.environmentId !== undefined && input.environmentId !== null && input.environmentId !== "") {
    if (typeof input.environmentId !== "string" || !ID_RE.test(input.environmentId)) return { ok: false, error: "environment_invalid" };
    environmentId = input.environmentId;
  }
  let schedule: string | null = null;
  if (input.schedule !== undefined && input.schedule !== null && String(input.schedule).trim() !== "") {
    if (typeof input.schedule !== "string" || !parseCron(input.schedule)) return { ok: false, error: "schedule_invalid" };
    schedule = input.schedule.trim().replace(/\s+/g, " ");
  }
  const image = typeof input.image === "string" ? input.image.trim() : "";
  if (!image || image.length > 255 || !IMAGE_RE.test(image)) return { ok: false, error: "image_invalid" };
  let slaMinutes: number | null = null;
  if (input.slaMinutes !== undefined && input.slaMinutes !== null && input.slaMinutes !== "") {
    slaMinutes = int(input.slaMinutes, 0, 1, BATCH_MAX_SLA_MINUTES);
    if (slaMinutes === null) return { ok: false, error: "sla_invalid" };
  }
  const maxActiveRuns = int(input.maxActiveRuns, 1, 1, BATCH_MAX_ACTIVE_RUNS);
  if (maxActiveRuns === null) return { ok: false, error: "max_active_runs_invalid" };
  const env: Record<string, string> = {};
  if (input.env !== undefined && input.env !== null) {
    if (typeof input.env !== "object" || Array.isArray(input.env)) return { ok: false, error: "env_invalid" };
    const entries = Object.entries(input.env as Record<string, unknown>);
    if (entries.length > BATCH_MAX_ENV) return { ok: false, error: "env_invalid" };
    for (const [key, value] of entries) {
      if (!ENV_KEY_RE.test(key) || RESERVED_ENV.has(key) || typeof value !== "string" || value.length > 500 || /[\u0000\n\r]/.test(value)) return { ok: false, error: "env_invalid", detail: key };
      if (CREDENTIAL_KEY_RE.test(key)) return { ok: false, error: "env_credential_named", detail: key };
      env[key] = value;
    }
  }
  const secrets: string[] = [];
  if (input.secrets !== undefined && input.secrets !== null) {
    if (!Array.isArray(input.secrets) || input.secrets.length > BATCH_MAX_ENV) return { ok: false, error: "secrets_invalid" };
    for (const raw of input.secrets) {
      const secretName = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (!SECRET_NAME_RE.test(secretName)) return { ok: false, error: "secrets_invalid", detail: String(raw).slice(0, 64) };
      if (!secrets.includes(secretName)) secrets.push(secretName);
    }
  }
  const after: string[] = [];
  if (input.after !== undefined && input.after !== null) {
    if (!Array.isArray(input.after) || input.after.length > BATCH_MAX_UPSTREAM_FLOWS) return { ok: false, error: "after_invalid" };
    for (const raw of input.after) {
      const upstream = typeof raw === "string" ? raw.trim() : "";
      if (!NAME_RE.test(upstream)) return { ok: false, error: "after_invalid", detail: String(raw).slice(0, 64) };
      if (upstream === name) return { ok: false, error: "after_self" };
      if (!after.includes(upstream)) after.push(upstream);
    }
  }
  if (!Array.isArray(input.tasks) || input.tasks.length === 0) return { ok: false, error: "tasks_required" };
  if (input.tasks.length > BATCH_MAX_TASKS) return { ok: false, error: "too_many_tasks" };
  const tasks: BatchTask[] = [];
  const names = new Set<string>();
  for (const rawTask of input.tasks) {
    if (!rawTask || typeof rawTask !== "object" || Array.isArray(rawTask)) return { ok: false, error: "task_name_invalid" };
    const t = rawTask as Record<string, unknown>;
    const taskName = typeof t.name === "string" ? t.name.trim() : "";
    if (!NAME_RE.test(taskName)) return { ok: false, error: "task_name_invalid", detail: taskName };
    if (names.has(taskName)) return { ok: false, error: "task_name_duplicate", detail: taskName };
    names.add(taskName);
    const command = typeof t.command === "string" ? t.command.trim() : "";
    if (!command || command.length > BATCH_MAX_COMMAND_CHARS || command.includes("\u0000")) return { ok: false, error: "task_command_invalid", detail: taskName };
    const retries = int(t.retries, 0, 0, BATCH_MAX_RETRIES);
    if (retries === null) return { ok: false, error: "task_retries_invalid", detail: taskName };
    const retryDelaySeconds = int(t.retryDelaySeconds, 60, 0, BATCH_MAX_RETRY_DELAY_SECONDS);
    if (retryDelaySeconds === null) return { ok: false, error: "task_retry_delay_invalid", detail: taskName };
    const timeoutMinutes = int(t.timeoutMinutes, BATCH_DEFAULT_TIMEOUT_MINUTES, 1, BATCH_MAX_TIMEOUT_MINUTES);
    if (timeoutMinutes === null) return { ok: false, error: "task_timeout_invalid", detail: taskName };
    const deps = t.dependsOn === undefined || t.dependsOn === null ? [] : t.dependsOn;
    if (!Array.isArray(deps) || deps.some((d) => typeof d !== "string")) return { ok: false, error: "dependency_unknown", detail: taskName };
    const dependsOn = [...new Set((deps as string[]).map((d) => d.trim()))];
    if (dependsOn.includes(taskName)) return { ok: false, error: "dependency_self", detail: taskName };
    tasks.push({ name: taskName, command, dependsOn, retries, retryDelaySeconds, timeoutMinutes });
  }
  for (const task of tasks) for (const dep of task.dependsOn) if (!names.has(dep)) return { ok: false, error: "dependency_unknown", detail: `${task.name} → ${dep}` };
  if (!topologicalLevels(tasks)) return { ok: false, error: "dependency_cycle" };
  return { ok: true, definition: { name, serverId: input.serverId, environmentId, schedule, image, slaMinutes, maxActiveRuns, env, ...(secrets.length ? { secrets: secrets.sort() } : {}), ...(after.length ? { after: after.sort() } : {}), tasks } };
}

/** Tasks grouped into levels (each level only depends on earlier ones), or null when there is a cycle. */
export function topologicalLevels(tasks: ReadonlyArray<Pick<BatchTask, "name" | "dependsOn">>): string[][] | null {
  const remaining = new Map(tasks.map((t) => [t.name, new Set(t.dependsOn)]));
  const levels: string[][] = [];
  while (remaining.size) {
    const ready = [...remaining].filter(([, deps]) => deps.size === 0).map(([n]) => n).sort();
    if (!ready.length) return null;
    levels.push(ready);
    for (const n of ready) remaining.delete(n);
    for (const deps of remaining.values()) for (const n of ready) deps.delete(n);
  }
  return levels;
}

/** Stable JSON (sorted keys) so the same definition always has the same digest. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function sha256(text: string): string { return createHash("sha256").update(text).digest("hex"); }
export function definitionDigest(definition: BatchDefinition): string { return sha256(canonicalJson(definition)); }

export interface ChangeLine { kind: "created" | "task_added" | "task_removed" | "task_changed" | "schedule" | "image" | "server" | "environment" | "sla" | "env" | "secrets" | "max_active_runs" | "after"; detail: string }

/** What a change does against the current approved definition, for the reviewer. */
export function summarizeChange(before: BatchDefinition | null, after: BatchDefinition): ChangeLine[] {
  if (!before) return [{ kind: "created", detail: `New flow with ${after.tasks.length} task${after.tasks.length === 1 ? "" : "s"}${after.schedule ? `, schedule ${after.schedule} UTC` : after.after?.length ? "" : ", started by hand"}${after.after?.length ? `, runs after ${after.after.join(", ")}` : ""}` }];
  const lines: ChangeLine[] = [];
  const old = new Map(before.tasks.map((t) => [t.name, t]));
  const now = new Map(after.tasks.map((t) => [t.name, t]));
  for (const t of after.tasks) if (!old.has(t.name)) lines.push({ kind: "task_added", detail: t.name });
  for (const t of before.tasks) if (!now.has(t.name)) lines.push({ kind: "task_removed", detail: t.name });
  for (const t of after.tasks) {
    const o = old.get(t.name);
    if (!o) continue;
    const fields = (["command", "dependsOn", "retries", "retryDelaySeconds", "timeoutMinutes"] as const).filter((f) => canonicalJson(o[f]) !== canonicalJson(t[f]));
    if (fields.length) lines.push({ kind: "task_changed", detail: `${t.name}: ${fields.join(", ")}` });
  }
  if (before.schedule !== after.schedule) lines.push({ kind: "schedule", detail: `${before.schedule ?? "by hand"} → ${after.schedule ?? "by hand"}` });
  if (before.image !== after.image) lines.push({ kind: "image", detail: `${before.image} → ${after.image}` });
  if (before.serverId !== after.serverId) lines.push({ kind: "server", detail: "Runs on a different server" });
  if (before.environmentId !== after.environmentId) lines.push({ kind: "environment", detail: "Environment changed" });
  if (before.slaMinutes !== after.slaMinutes) lines.push({ kind: "sla", detail: `${before.slaMinutes ?? "none"} → ${after.slaMinutes ?? "none"} minutes` });
  if (before.maxActiveRuns !== after.maxActiveRuns) lines.push({ kind: "max_active_runs", detail: `${before.maxActiveRuns} → ${after.maxActiveRuns}` });
  const envKeys = new Set([...Object.keys(before.env), ...Object.keys(after.env)]);
  const changedEnv = [...envKeys].filter((k) => before.env[k] !== after.env[k]).sort();
  if (changedEnv.length) lines.push({ kind: "env", detail: changedEnv.join(", ") });
  const beforeSecrets = before.secrets ?? [], afterSecrets = after.secrets ?? [];
  const secretChanges = [...afterSecrets.filter((n) => !beforeSecrets.includes(n)).map((n) => `+${n}`), ...beforeSecrets.filter((n) => !afterSecrets.includes(n)).map((n) => `-${n}`)];
  if (secretChanges.length) lines.push({ kind: "secrets", detail: `V19 Secrets ${secretChanges.join(", ")}` });
  const beforeAfter = before.after ?? [], afterAfter = after.after ?? [];
  if (canonicalJson(beforeAfter) !== canonicalJson(afterAfter)) lines.push({ kind: "after", detail: `Runs after ${beforeAfter.join(", ") || "nothing"} → ${afterAfter.join(", ") || "nothing"}` });
  return lines;
}

// ---------- flows that run after other flows ----------

/**
 * A loop in "runs after" across a workspace's flows (each name → the flows it runs after), as the path of names, or
 * null. A loop would start runs forever, so a change that makes one is refused.
 */
export function flowTriggerCycle(graph: Record<string, readonly string[]>): string[] | null {
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const visit = (n: string): string[] | null => {
    if (state.get(n) === "done") return null;
    if (state.get(n) === "visiting") return [...path.slice(path.indexOf(n)), n];
    state.set(n, "visiting"); path.push(n);
    for (const up of graph[n] ?? []) { const c = visit(up); if (c) return c; }
    path.pop(); state.set(n, "done");
    return null;
  };
  for (const n of Object.keys(graph).sort()) { const c = visit(n); if (c) return c; }
  return null;
}

/** The data date a run is for: a retry works on the date of the run it retried. */
export function runDataDate(run: { logicalDate: Date; retryForDate?: Date | null }): Date {
  return run.retryForDate ?? run.logicalDate;
}

/**
 * Which flows should start because an upstream run succeeded: active flows that list `upstreamName` in `after` and
 * whose every other upstream already succeeded for the same data date. The run itself is deduplicated by the
 * (flow, trigger, logical date) key, so asking twice never starts two runs.
 */
export function downstreamToStart(
  upstreamName: string,
  flows: ReadonlyArray<{ id: string; name: string; status: string; after: readonly string[] }>,
  succeededForDate: ReadonlySet<string>,
): string[] {
  return flows.filter((f) => f.status === "active" && f.after.includes(upstreamName) && f.after.every((u) => u === upstreamName || succeededForDate.has(u))).map((f) => f.id);
}

// ---------- scheduling ----------

/** The next schedule time after `from`, or null (no schedule). */
export function nextScheduledRun(definition: Pick<BatchDefinition, "schedule">, from: Date): Date | null {
  return definition.schedule ? nextCronRun(definition.schedule, from) : null;
}

/**
 * Schedule times in [from, to] for a backfill, oldest first, at most `limit`. `from` itself counts when it matches.
 * Returns null when the range holds more than `limit` times, so the caller can say so instead of silently cutting.
 */
export function backfillTimes(schedule: string, from: Date, to: Date, limit = BATCH_MAX_BACKFILL_RUNS): Date[] | null {
  const out: Date[] = [];
  let cursor = new Date(Math.floor(from.getTime() / 60_000) * 60_000 - 60_000);
  for (;;) {
    const next = nextCronRun(schedule, cursor);
    if (!next || next.getTime() > to.getTime()) return out;
    if (out.length === limit) return null;
    out.push(next);
    cursor = next;
  }
}

export function slaDueAt(definition: Pick<BatchDefinition, "slaMinutes">, logicalDate: Date): Date | null {
  return definition.slaMinutes ? new Date(logicalDate.getTime() + definition.slaMinutes * 60_000) : null;
}

// ---------- task state ----------

export type TaskStatus = "waiting" | "queued" | "running" | "succeeded" | "failed" | "upstream_failed" | "cancelled";
export const TASK_FINAL: readonly TaskStatus[] = ["succeeded", "failed", "upstream_failed", "cancelled"];
export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface TaskState { name: string; status: TaskStatus }

/** Initial state of each task in a new run: tasks without dependencies are queued, the rest wait. */
export function initialTaskStates(definition: Pick<BatchDefinition, "tasks">): TaskState[] {
  return definition.tasks.map((t) => ({ name: t.name, status: t.dependsOn.length ? "waiting" : "queued" }));
}

/**
 * After a task reached a final state: which waiting tasks become queued (all upstream succeeded) and which become
 * upstream_failed (some upstream failed, was cancelled or upstream-failed). Applied until nothing changes.
 */
export function propagate(definition: Pick<BatchDefinition, "tasks">, states: readonly TaskState[]): TaskState[] {
  const status = new Map(states.map((s) => [s.name, s.status]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of definition.tasks) {
      if (status.get(task.name) !== "waiting") continue;
      const ups = task.dependsOn.map((d) => status.get(d));
      if (ups.some((u) => u === "failed" || u === "upstream_failed" || u === "cancelled")) { status.set(task.name, "upstream_failed"); changed = true; }
      else if (ups.every((u) => u === "succeeded")) { status.set(task.name, "queued"); changed = true; }
    }
  }
  return states.map((s) => ({ name: s.name, status: status.get(s.name) ?? s.status }));
}

/**
 * Retry from failure: the task states of a new run that re-runs only what did not succeed in a finished run.
 * Tasks that succeeded are carried over as succeeded (not run again); every other task starts again (queued when its
 * upstream all succeeded, else waiting). Null when nothing needs to run again.
 */
export function retryTaskStates(definition: Pick<BatchDefinition, "tasks">, previous: readonly TaskState[]): { states: TaskState[]; carried: string[]; rerun: string[] } | null {
  const before = new Map(previous.map((s) => [s.name, s.status]));
  const reset: TaskState[] = definition.tasks.map((t) => ({ name: t.name, status: before.get(t.name) === "succeeded" ? "succeeded" : "waiting" }));
  const rerun = reset.filter((s) => s.status === "waiting").map((s) => s.name);
  if (!rerun.length) return null;
  return { states: propagate(definition, reset), carried: reset.filter((s) => s.status === "succeeded").map((s) => s.name), rerun };
}

/** The run's status from its tasks. */
export function runStatusOf(states: readonly TaskState[], cancelled = false): RunStatus {
  const all = states.map((s) => s.status);
  const open = all.some((s) => !TASK_FINAL.includes(s));
  if (open) return all.some((s) => s === "running" || s === "succeeded" || s === "failed") ? "running" : "queued";
  if (cancelled || all.some((s) => s === "cancelled")) return all.some((s) => s === "failed") ? "failed" : "cancelled";
  return all.some((s) => s === "failed" || s === "upstream_failed") ? "failed" : "succeeded";
}

/**
 * A failed attempt: retry (queued again after the delay, doubling each attempt) while retries remain, else failed.
 * `attempt` is the attempt that just ended (1 = first try).
 */
export function afterFailedAttempt(task: Pick<BatchTask, "retries" | "retryDelaySeconds">, attempt: number, now: Date): { status: "queued"; notBefore: Date } | { status: "failed" } {
  if (attempt > task.retries) return { status: "failed" };
  const delay = Math.min(task.retryDelaySeconds * 2 ** (attempt - 1), BATCH_MAX_RETRY_DELAY_SECONDS);
  return { status: "queued", notBefore: new Date(now.getTime() + delay * 1000) };
}

export function appendTail(previous: string | null, text: string, limit = BATCH_LOG_TAIL_CHARS): string {
  const joined = `${previous ?? ""}${text}`;
  return joined.length > limit ? joined.slice(joined.length - limit) : joined;
}

// ---------- what needs a person now ----------

export type AttentionKind = "failed" | "late" | "approval" | "server_offline";
export interface AttentionItem { kind: AttentionKind; flowId: string; flowName: string; runId?: string; changeId?: string; since: string; mine?: boolean }

/**
 * The "Needs you" list, urgent first: a flow whose LATEST run failed (and wasn't retried yet), a run still going past
 * its SLA, a change waiting for approval, and an active scheduled flow whose server stopped asking for work.
 * A failure is dropped as soon as a newer run of that flow exists, so nothing stale is shown.
 */
export function attentionItems(input: {
  flows: Array<{ id: string; name: string; status: string; serverId: string | null; schedule: string | null }>;
  runs: Array<{ id: string; flowId: string; status: string; slaMissed: boolean; createdAt: Date; finishedAt: Date | null; retryOfRunId: string | null }>;
  changes: Array<{ id: string; flowId: string; flowName: string; createdAt: Date; mine: boolean }>;
  serversOnline: Record<string, boolean>;
}): AttentionItem[] {
  const out: AttentionItem[] = [];
  const retried = new Set(input.runs.map((r) => r.retryOfRunId).filter(Boolean) as string[]);
  for (const f of input.flows) {
    const runs = input.runs.filter((r) => r.flowId === f.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const latest = runs[0];
    if (latest && latest.status === "failed" && !retried.has(latest.id)) out.push({ kind: "failed", flowId: f.id, flowName: f.name, runId: latest.id, since: (latest.finishedAt ?? latest.createdAt).toISOString() });
    for (const r of runs) if ((r.status === "running" || r.status === "queued") && r.slaMissed) out.push({ kind: "late", flowId: f.id, flowName: f.name, runId: r.id, since: r.createdAt.toISOString() });
    if (f.status === "active" && f.schedule && (!f.serverId || input.serversOnline[f.serverId] === false)) out.push({ kind: "server_offline", flowId: f.id, flowName: f.name, since: "" });
  }
  for (const c of input.changes) out.push({ kind: "approval", flowId: c.flowId, flowName: c.flowName, changeId: c.id, since: c.createdAt.toISOString(), mine: c.mine });
  const rank: Record<AttentionKind, number> = { failed: 0, late: 1, server_offline: 2, approval: 3 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.since.localeCompare(b.since));
}

// ---------- evidence ----------

export interface AttemptRecord { attempt: number; status: string; exitCode: number | null; reason: string | null; startedAt: string | null; finishedAt: string | null }

export interface RunEvidenceInput {
  runId: string; flowId: string; flowName: string; version: number; definitionDigest: string;
  approvedChangeId: string | null; approvedByUserId: string | null; selfApproved: boolean;
  trigger: string; logicalDate: string; status: RunStatus; slaMissed: boolean;
  serverId: string | null;
  tasks: Array<{ name: string; status: string; attempts: AttemptRecord[] }>;
  /** Set only on a retry-from-failure run: the finished run it re-ran (so older records keep their digest). */
  retryOfRunId?: string;
  /** Set only on a run started because upstream flows succeeded: the upstream run that completed the set. */
  triggeredByRunId?: string;
}

/** The sealed record of a finished run and its SHA-256. */
export function runEvidence(input: RunEvidenceInput): { record: RunEvidenceInput & { format: "v19.batch.run.v1" }; digest: string } {
  const record = { format: "v19.batch.run.v1" as const, ...input, tasks: [...input.tasks].sort((a, b) => a.name.localeCompare(b.name)) };
  return { record, digest: sha256(canonicalJson(record)) };
}

export function attemptsOf(raw: unknown): AttemptRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((a): a is AttemptRecord => Boolean(a) && typeof a === "object" && typeof (a as AttemptRecord).attempt === "number").slice(0, 20);
}

export { BATCH_ERROR_TEXT } from "./batchErrorText";
