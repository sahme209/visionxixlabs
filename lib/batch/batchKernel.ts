/**
 * V19 Batch: pure rules for governed batch flows (docs/product/v19-batch.md). No I/O here.
 *
 * A flow is one DAG of container tasks that runs on one V19 Hosting server. Its definition only changes through
 * an approved change request; each run records which approved version it ran and is sealed with a digest.
 */
import { createHash } from "node:crypto";
import { cronMatches, nextCronRun, parseCron } from "@/lib/hosting/hostingOps";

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
const PARAM_KEY_RE = /^[A-Z][A-Z0-9_]{0,31}$/;
const OUTPUT_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/;

export const BATCH_MAX_PARAMS = 10;
export const BATCH_MAX_PARAM_CHARS = 200;
export const BATCH_MAX_OUTPUTS = 10;
export const BATCH_MAX_OUTPUT_CHARS = 500;
export const BATCH_MIN_WAIT_EVERY_SECONDS = 15;
export const BATCH_MAX_WAIT_EVERY_SECONDS = 3600;
export const BATCH_MAX_WAIT_MINUTES = 24 * 60;

/** When a task with upstream tasks runs: after they all succeeded (default), whatever happened, or only after a failure. */
export type TaskRunWhen = "all_done" | "any_failed";

export interface BatchTask {
  name: string;
  command: string;
  dependsOn: string[];
  retries: number;
  retryDelaySeconds: number;
  timeoutMinutes: number;
  /** This task's own image; omitted = the flow's image (so older definitions keep their digest). */
  image?: string;
  /** This task's own server; omitted = the flow's server. Lets one flow spread its tasks over several servers. */
  serverId?: string;
  /**
   * A task that waits for something outside V19 (a file, a table row, an API): its command is a check that V19 runs
   * again every `everySeconds` until it exits 0, for at most `timeoutMinutes` from its first try. A check that exits
   * non-zero means "not yet", never a failure; only the window running out fails the task.
   */
  waitFor?: { everySeconds: number; timeoutMinutes: number };
  /** Omitted = runs when every upstream task succeeded. "all_done" = clean-up; "any_failed" = only after a failure. */
  runWhen?: TaskRunWhen;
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
  /**
   * What happens to schedule times missed while V19 could not start runs (an outage): "latest" (the default, omitted)
   * runs only the newest missed time and records the rest as missed; "all" runs up to BATCH_MAX_CATCH_UP_RUNS of the
   * newest missed times, oldest first. Times missed while the flow was paused are never run by themselves.
   */
  catchUp?: "all";
  /** IANA time zone the schedule is read in (for example "America/New_York"). Omitted = UTC. */
  timezone?: string;
  /**
   * Run settings: names with their default values. A person starting a run by hand (or through the API) may give
   * other values for these names only; tasks read them as V19_PARAM_<NAME>. Omitted when empty.
   */
  params?: Record<string, string>;
  tasks: BatchTask[];
}

export const BATCH_MAX_UPSTREAM_FLOWS = 5;
/** At most this many missed schedule times run by themselves when a flow catches up ("all"). */
export const BATCH_MAX_CATCH_UP_RUNS = 24;

export type BatchDefinitionError =
  | "definition_not_object" | "name_invalid" | "server_required" | "environment_invalid" | "schedule_invalid"
  | "image_invalid" | "sla_invalid" | "max_active_runs_invalid" | "env_invalid" | "env_credential_named"
  | "tasks_required" | "too_many_tasks" | "task_name_invalid" | "task_name_duplicate" | "task_command_invalid"
  | "task_retries_invalid" | "task_retry_delay_invalid" | "task_timeout_invalid" | "dependency_unknown"
  | "dependency_self" | "dependency_cycle" | "secrets_invalid" | "after_invalid" | "after_self" | "catch_up_invalid"
  | "task_image_invalid" | "task_server_invalid" | "task_wait_invalid" | "task_wait_with_retries" | "task_run_when_invalid"
  | "task_run_when_needs_dependency" | "timezone_invalid" | "params_invalid" | "params_credential_named";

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
    let taskImage: string | undefined;
    if (t.image !== undefined && t.image !== null && String(t.image).trim() !== "") {
      const value = typeof t.image === "string" ? t.image.trim() : "";
      if (!value || value.length > 255 || !IMAGE_RE.test(value)) return { ok: false, error: "task_image_invalid", detail: taskName };
      if (value !== image) taskImage = value;
    }
    let taskServer: string | undefined;
    if (t.serverId !== undefined && t.serverId !== null && t.serverId !== "") {
      if (typeof t.serverId !== "string" || !ID_RE.test(t.serverId)) return { ok: false, error: "task_server_invalid", detail: taskName };
      if (t.serverId !== input.serverId) taskServer = t.serverId;
    }
    let waitFor: BatchTask["waitFor"];
    if (t.waitFor !== undefined && t.waitFor !== null) {
      const w = t.waitFor as Record<string, unknown>;
      if (typeof w !== "object" || Array.isArray(w)) return { ok: false, error: "task_wait_invalid", detail: taskName };
      const everySeconds = int(w.everySeconds, 60, BATCH_MIN_WAIT_EVERY_SECONDS, BATCH_MAX_WAIT_EVERY_SECONDS);
      const waitMinutes = int(w.timeoutMinutes, 60, 1, BATCH_MAX_WAIT_MINUTES);
      if (everySeconds === null || waitMinutes === null) return { ok: false, error: "task_wait_invalid", detail: taskName };
      if (retries > 0) return { ok: false, error: "task_wait_with_retries", detail: taskName };
      waitFor = { everySeconds, timeoutMinutes: waitMinutes };
    }
    let runWhen: TaskRunWhen | undefined;
    if (t.runWhen !== undefined && t.runWhen !== null && t.runWhen !== "" && t.runWhen !== "all_succeeded") {
      if (t.runWhen !== "all_done" && t.runWhen !== "any_failed") return { ok: false, error: "task_run_when_invalid", detail: taskName };
      if (!dependsOn.length) return { ok: false, error: "task_run_when_needs_dependency", detail: taskName };
      runWhen = t.runWhen;
    }
    tasks.push({ name: taskName, command, dependsOn, retries, retryDelaySeconds, timeoutMinutes, ...(taskImage ? { image: taskImage } : {}), ...(taskServer ? { serverId: taskServer } : {}), ...(waitFor ? { waitFor } : {}), ...(runWhen ? { runWhen } : {}) });
  }
  for (const task of tasks) for (const dep of task.dependsOn) if (!names.has(dep)) return { ok: false, error: "dependency_unknown", detail: `${task.name} → ${dep}` };
  if (!topologicalLevels(tasks)) return { ok: false, error: "dependency_cycle" };
  let catchUp: "all" | undefined;
  if (input.catchUp !== undefined && input.catchUp !== null && input.catchUp !== "" && input.catchUp !== "latest") {
    if (input.catchUp !== "all") return { ok: false, error: "catch_up_invalid" };
    catchUp = "all";
  }
  let timezone: string | undefined;
  if (input.timezone !== undefined && input.timezone !== null && String(input.timezone).trim() !== "") {
    const zone = typeof input.timezone === "string" ? input.timezone.trim() : "";
    if (!zone || zone.length > 64 || !validTimeZone(zone)) return { ok: false, error: "timezone_invalid" };
    if (zone !== "UTC" && zone !== "Etc/UTC") timezone = zone;
  }
  const params: Record<string, string> = {};
  if (input.params !== undefined && input.params !== null) {
    if (typeof input.params !== "object" || Array.isArray(input.params)) return { ok: false, error: "params_invalid" };
    const entries = Object.entries(input.params as Record<string, unknown>);
    if (entries.length > BATCH_MAX_PARAMS) return { ok: false, error: "params_invalid" };
    for (const [key, value] of entries) {
      if (!PARAM_KEY_RE.test(key) || typeof value !== "string" || value.length > BATCH_MAX_PARAM_CHARS || /[\u0000\n\r]/.test(value)) return { ok: false, error: "params_invalid", detail: key };
      if (CREDENTIAL_KEY_RE.test(key)) return { ok: false, error: "params_credential_named", detail: key };
      params[key] = value;
    }
  }
  return { ok: true, definition: { name, serverId: input.serverId, environmentId, schedule, image, slaMinutes, maxActiveRuns, env, ...(secrets.length ? { secrets: secrets.sort() } : {}), ...(after.length ? { after: after.sort() } : {}), ...(catchUp ? { catchUp } : {}), ...(timezone ? { timezone } : {}), ...(Object.keys(params).length ? { params } : {}), tasks } };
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

export interface ChangeLine { kind: "created" | "task_added" | "task_removed" | "task_changed" | "schedule" | "image" | "server" | "environment" | "sla" | "env" | "secrets" | "max_active_runs" | "after" | "catch_up" | "timezone" | "params"; detail: string }

const TASK_FIELD_WORDS: Record<string, string> = { serverId: "server", waitFor: "waiting rule", runWhen: "when it runs" };

/** What a change does against the current approved definition, for the reviewer. */
export function summarizeChange(before: BatchDefinition | null, after: BatchDefinition): ChangeLine[] {
  if (!before) return [{ kind: "created", detail: `New flow with ${after.tasks.length} task${after.tasks.length === 1 ? "" : "s"}${after.schedule ? `, schedule ${after.schedule} ${after.timezone ?? "UTC"}` : after.after?.length ? "" : ", started by hand"}${after.after?.length ? `, runs after ${after.after.join(", ")}` : ""}` }];
  const lines: ChangeLine[] = [];
  const old = new Map(before.tasks.map((t) => [t.name, t]));
  const now = new Map(after.tasks.map((t) => [t.name, t]));
  for (const t of after.tasks) if (!old.has(t.name)) lines.push({ kind: "task_added", detail: t.name });
  for (const t of before.tasks) if (!now.has(t.name)) lines.push({ kind: "task_removed", detail: t.name });
  for (const t of after.tasks) {
    const o = old.get(t.name);
    if (!o) continue;
    const fields = (["command", "dependsOn", "retries", "retryDelaySeconds", "timeoutMinutes", "image", "serverId", "waitFor", "runWhen"] as const).filter((f) => canonicalJson(o[f]) !== canonicalJson(t[f]));
    if (fields.length) lines.push({ kind: "task_changed", detail: `${t.name}: ${fields.map((f) => TASK_FIELD_WORDS[f] ?? f).join(", ")}` });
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
  if ((before.catchUp ?? "latest") !== (after.catchUp ?? "latest")) lines.push({ kind: "catch_up", detail: `Missed schedule times: ${catchUpWords(before.catchUp)} → ${catchUpWords(after.catchUp)}` });
  if ((before.timezone ?? "UTC") !== (after.timezone ?? "UTC")) lines.push({ kind: "timezone", detail: `Schedule time zone: ${before.timezone ?? "UTC"} → ${after.timezone ?? "UTC"}` });
  const beforeParams = before.params ?? {}, afterParams = after.params ?? {};
  const changedParams = [...new Set([...Object.keys(beforeParams), ...Object.keys(afterParams)])].filter((k) => beforeParams[k] !== afterParams[k]).sort();
  if (changedParams.length) lines.push({ kind: "params", detail: `Run settings: ${changedParams.join(", ")}` });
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

export function validTimeZone(zone: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); return true; } catch { return false; }
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();
/** A zone's wall clock at an instant, as a Date whose UTC fields hold the local date and time. */
function wallClock(zone: string, ms: number): number {
  let f = zoneFormats.get(zone);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }); zoneFormats.set(zone, f); }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

/**
 * Does the schedule run at this minute? In UTC unless the flow names a time zone; then the cron fields are read on
 * that zone's wall clock. Clock changes: a time in the hour that is skipped in spring does not run that day, and a
 * time in the hour that repeats in autumn runs once (the first time), unless the schedule runs every hour anyway.
 */
function scheduleMatcher(schedule: string, timezone?: string): ((ms: number) => boolean) | null {
  const spec = parseCron(schedule);
  if (!spec) return null;
  const at = new Date(0);
  if (!timezone) return (ms) => { at.setTime(ms); return cronMatches(spec, at); };
  const everyHour = spec.hour.size === 24;
  // Zone offsets only change on quarter-hour boundaries, so one lookup serves each quarter hour.
  let quarter = NaN, offset = 0;
  const local = (ms: number) => { const q = Math.floor(ms / 900_000); if (q !== quarter) { quarter = q; offset = wallClock(timezone, q * 900_000) - q * 900_000; } return ms + offset; };
  return (ms) => {
    const wall = local(ms);
    at.setTime(wall);
    if (!cronMatches(spec, at)) return false;
    // The same wall-clock minute an hour ago means the clock went back: this is the repeat.
    return everyHour || wallClock(timezone, ms - 3_600_000) !== wall;
  };
}

/** The next schedule time strictly after `from` (within a year), in the schedule's time zone, or null. */
export function nextScheduleTime(schedule: string, from: Date, timezone?: string): Date | null {
  if (!timezone) return nextCronRun(schedule, from);
  const matches = scheduleMatcher(schedule, timezone);
  if (!matches) return null;
  let t = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
  for (let i = 0; i < 366 * 24 * 60; i++, t += 60_000) if (matches(t)) return new Date(t);
  return null;
}

/** The next schedule time after `from`, or null (no schedule). */
export function nextScheduledRun(definition: Pick<BatchDefinition, "schedule" | "timezone">, from: Date): Date | null {
  return definition.schedule ? nextScheduleTime(definition.schedule, from, definition.timezone) : null;
}

/**
 * Schedule times in [from, to] for a backfill, oldest first, at most `limit`. `from` itself counts when it matches.
 * Returns null when the range holds more than `limit` times, so the caller can say so instead of silently cutting.
 */
export function backfillTimes(schedule: string, from: Date, to: Date, limit = BATCH_MAX_BACKFILL_RUNS, timezone?: string): Date[] | null {
  const out: Date[] = [];
  let cursor = new Date(Math.floor(from.getTime() / 60_000) * 60_000 - 60_000);
  for (;;) {
    const next = nextScheduleTime(schedule, cursor, timezone);
    if (!next || next.getTime() > to.getTime()) return out;
    if (out.length === limit) return null;
    out.push(next);
    cursor = next;
  }
}

/** How far back one look for due schedule times goes (31 days of minutes); older times are only counted as "at least". */
export const BATCH_MISSED_SCAN_MINUTES = 31 * 24 * 60;

export function catchUpWords(catchUp: BatchDefinition["catchUp"]): string {
  return catchUp === "all" ? `run each (up to ${BATCH_MAX_CATCH_UP_RUNS})` : "run only the latest";
}

export interface MissedWindow { from: Date; to: Date; count: number; atLeast: boolean }
export interface DueTimes { run: Date[]; missed: MissedWindow | null }

/**
 * The schedule times in [from, now] (minute precision, UTC): the newest `keep` of them to run, oldest first, and the
 * rest as one missed window. Looks back at most BATCH_MISSED_SCAN_MINUTES; anything older is counted as "at least",
 * never guessed. `keep` 1 = run only the latest, BATCH_MAX_CATCH_UP_RUNS = catch up, 0 = run none (after a pause).
 */
export function dueScheduleTimes(schedule: string, from: Date, now: Date, keep: number, timezone?: string): DueTimes {
  const matches = scheduleMatcher(schedule, timezone);
  const first = Math.ceil(from.getTime() / 60_000) * 60_000;
  const last = Math.floor(now.getTime() / 60_000) * 60_000;
  if (!matches || first > last) return { run: [], missed: null };
  const start = Math.max(first, last - (BATCH_MISSED_SCAN_MINUTES - 1) * 60_000);
  const scanCut = start > first;
  let count = 0, oldest: number | null = null;
  const tail: number[] = []; // newest keep+1 times
  for (let t = start; t <= last; t += 60_000) {
    if (!matches(t)) continue;
    count++;
    if (oldest === null) oldest = t;
    tail.push(t);
    if (tail.length > keep + 1) tail.shift();
  }
  const run = tail.slice(Math.max(0, tail.length - keep)).map((t) => new Date(t));
  const missedCount = count - run.length;
  // Only times actually seen count; a look-back cut only adds "at least" (and widens the window), never a guess.
  if (missedCount <= 0) return { run, missed: null };
  return { run, missed: { from: new Date(scanCut ? first : (oldest as number)), to: new Date(tail[tail.length - run.length - 1]), count: missedCount, atLeast: scanCut } };
}

/** Merge a newly missed window into the one a flow already holds (oldest from, newest to, counts added). */
export function mergeMissed(held: MissedWindow | null, add: MissedWindow | null): MissedWindow | null {
  if (!add) return held;
  if (!held || held.count <= 0) return add;
  return { from: held.from < add.from ? held.from : add.from, to: held.to > add.to ? held.to : add.to, count: held.count + add.count, atLeast: held.atLeast || add.atLeast };
}

export function slaDueAt(definition: Pick<BatchDefinition, "slaMinutes">, logicalDate: Date): Date | null {
  return definition.slaMinutes ? new Date(logicalDate.getTime() + definition.slaMinutes * 60_000) : null;
}

// ---------- task state ----------

export type TaskStatus = "waiting" | "queued" | "running" | "succeeded" | "failed" | "upstream_failed" | "cancelled" | "skipped";
export const TASK_FINAL: readonly TaskStatus[] = ["succeeded", "failed", "upstream_failed", "cancelled", "skipped"];
export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface TaskState { name: string; status: TaskStatus }

/** Initial state of each task in a new run: tasks without dependencies are queued, the rest wait. */
export function initialTaskStates(definition: Pick<BatchDefinition, "tasks">): TaskState[] {
  return definition.tasks.map((t) => ({ name: t.name, status: t.dependsOn.length ? "waiting" : "queued" }));
}

/**
 * After a task reached a final state: what each waiting task becomes. Applied until nothing changes.
 * - Default: queued when every upstream succeeded; upstream_failed when one failed, was cancelled or upstream-failed;
 *   skipped when none failed but one was skipped (nothing for it to work on).
 * - runWhen "all_done" (clean-up): queued once every upstream is final, whatever happened.
 * - runWhen "any_failed" (on failure): once every upstream is final, queued if one failed, else skipped.
 */
export function propagate(definition: Pick<BatchDefinition, "tasks">, states: readonly TaskState[]): TaskState[] {
  const status = new Map(states.map((s) => [s.name, s.status]));
  const bad = (u: TaskStatus | undefined) => u === "failed" || u === "upstream_failed" || u === "cancelled";
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of definition.tasks) {
      if (status.get(task.name) !== "waiting") continue;
      const ups = task.dependsOn.map((d) => status.get(d));
      const allFinal = ups.every((u) => u !== undefined && TASK_FINAL.includes(u));
      let next: TaskStatus | null = null;
      if (task.runWhen === "all_done") next = allFinal ? "queued" : null;
      else if (task.runWhen === "any_failed") next = allFinal ? (ups.some(bad) ? "queued" : "skipped") : null;
      else if (ups.some(bad)) next = "upstream_failed";
      else if (ups.every((u) => u === "succeeded")) next = "queued";
      else if (allFinal) next = "skipped";
      if (next) { status.set(task.name, next); changed = true; }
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

/**
 * A waiting task's check said "not yet" (or was lost): check again after `everySeconds` while the window, counted
 * from its first try, is still open; when it closes the task fails. Never counts against retries.
 */
export function afterWaitAttempt(wait: NonNullable<BatchTask["waitFor"]>, firstStartedAt: Date, now: Date): { status: "queued"; notBefore: Date } | { status: "failed" } {
  const notBefore = new Date(now.getTime() + wait.everySeconds * 1000);
  return notBefore.getTime() <= firstStartedAt.getTime() + wait.timeoutMinutes * 60_000 ? { status: "queued", notBefore } : { status: "failed" };
}

/**
 * Keep a task's attempt list short however long it waits: of a run of "not yet" checks only the first and the
 * latest are kept (their attempt numbers say how many there were).
 */
export function recordAttempt(attempts: readonly AttemptRecord[], record: AttemptRecord): AttemptRecord[] {
  const n = attempts.length;
  if (record.status === "not_yet" && n >= 2 && attempts[n - 1].status === "not_yet" && attempts[n - 2].status === "not_yet") return [...attempts.slice(0, n - 1), record];
  return [...attempts, record];
}

// ---------- run settings and values passed between tasks ----------

/** The settings a run uses: the flow's defaults with a person's values for declared names only. */
export function runParams(definition: Pick<BatchDefinition, "params">, given: unknown): { ok: true; params: Record<string, string>; overrides: Record<string, string> } | { ok: false; error: "params_invalid" | "params_unknown"; detail?: string } {
  const defaults = definition.params ?? {};
  const overrides: Record<string, string> = {};
  if (given !== undefined && given !== null) {
    if (typeof given !== "object" || Array.isArray(given)) return { ok: false, error: "params_invalid" };
    for (const [key, value] of Object.entries(given as Record<string, unknown>)) {
      if (!(key in defaults)) return { ok: false, error: "params_unknown", detail: key.slice(0, 40) };
      if (typeof value !== "string" || value.length > BATCH_MAX_PARAM_CHARS || /[\u0000\n\r]/.test(value)) return { ok: false, error: "params_invalid", detail: key };
      if (value !== defaults[key]) overrides[key] = value;
    }
  }
  return { ok: true, params: { ...defaults, ...overrides }, overrides };
}

/** Stored run overrides, read back safely (only declared names, only strings). */
export function storedOverrides(definition: Pick<BatchDefinition, "params">, raw: unknown): Record<string, string> {
  const r = runParams(definition, raw && typeof raw === "object" && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => k in (definition.params ?? {}))) : null);
  return r.ok ? r.overrides : {};
}

/**
 * Values a task hands to the tasks after it: lines it prints as `##v19-output name=value` (the last one per name
 * wins; at most BATCH_MAX_OUTPUTS names). Read from the final attempt's output only.
 */
export function parseTaskOutputs(log: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of log.split("\n")) {
    const m = /^##v19-output ([a-z][a-z0-9_]{0,31})=(.*)$/.exec(line.replace(/\r$/, ""));
    if (!m || !OUTPUT_NAME_RE.test(m[1])) continue;
    if (!(m[1] in out) && Object.keys(out).length >= BATCH_MAX_OUTPUTS) continue;
    out[m[1]] = m[2].slice(0, BATCH_MAX_OUTPUT_CHARS);
  }
  return out;
}

export function outputsOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k, v]) => OUTPUT_NAME_RE.test(k) && typeof v === "string").slice(0, BATCH_MAX_OUTPUTS)) as Record<string, string>;
}

/** The environment name a downstream task reads another task's value by: V19_OUT_<TASK>_<NAME>. */
export function outputEnvKey(task: string, name: string): string {
  return `V19_OUT_${task.toUpperCase().replace(/-/g, "_")}_${name.toUpperCase()}`;
}

/** The tasks a task can read values from: everything upstream of it, direct or not. */
export function upstreamOf(definition: Pick<BatchDefinition, "tasks">, taskName: string): string[] {
  const byName = new Map(definition.tasks.map((t) => [t.name, t]));
  const seen = new Set<string>();
  const walk = (n: string) => { for (const d of byName.get(n)?.dependsOn ?? []) if (!seen.has(d)) { seen.add(d); walk(d); } };
  walk(taskName);
  return [...seen].sort();
}

// ---------- which server and image a task uses ----------

export const taskServerId = (definition: Pick<BatchDefinition, "serverId">, task: Pick<BatchTask, "serverId">): string => task.serverId ?? definition.serverId;
export const taskImage = (definition: Pick<BatchDefinition, "image">, task: Pick<BatchTask, "image">): string => task.image ?? definition.image;
/** Every server a flow's tasks run on (the flow's own first). */
export function definitionServers(definition: Pick<BatchDefinition, "serverId" | "tasks">): string[] {
  return [...new Set([definition.serverId, ...definition.tasks.map((t) => taskServerId(definition, t))])];
}

export function appendTail(previous: string | null, text: string, limit = BATCH_LOG_TAIL_CHARS): string {
  const joined = `${previous ?? ""}${text}`;
  return joined.length > limit ? joined.slice(joined.length - limit) : joined;
}

// ---------- what needs a person now ----------

export type AttentionKind = "failed" | "late" | "approval" | "server_offline" | "missed_runs";
export interface AttentionItem {
  kind: AttentionKind; flowId: string; flowName: string; runId?: string; changeId?: string; since: string; mine?: boolean;
  /** missed_runs: the schedule times nobody has decided about yet. */
  missed?: { from: string; to: string; count: number; atLeast: boolean };
}

/**
 * The "Needs you" list, urgent first: a flow whose LATEST run failed (and wasn't retried yet), a run still going past
 * its SLA, a change waiting for approval, and an active scheduled flow whose server stopped asking for work.
 * A failure is dropped as soon as a newer run of that flow exists, so nothing stale is shown.
 */
export function attentionItems(input: {
  flows: Array<{ id: string; name: string; status: string; serverId: string | null; /** every server its tasks run on */ serverIds?: string[]; schedule: string | null; missed?: MissedWindow | null }>;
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
    if (f.status === "active" && f.schedule && (!f.serverId || (f.serverIds ?? [f.serverId]).some((id) => input.serversOnline[id] === false))) out.push({ kind: "server_offline", flowId: f.id, flowName: f.name, since: "" });
    if (f.status !== "draft" && f.missed && f.missed.count > 0) out.push({ kind: "missed_runs", flowId: f.id, flowName: f.name, since: f.missed.to.toISOString(), missed: { from: f.missed.from.toISOString(), to: f.missed.to.toISOString(), count: f.missed.count, atLeast: f.missed.atLeast } });
  }
  for (const c of input.changes) out.push({ kind: "approval", flowId: c.flowId, flowName: c.flowName, changeId: c.id, since: c.createdAt.toISOString(), mine: c.mine });
  const rank: Record<AttentionKind, number> = { failed: 0, late: 1, server_offline: 2, missed_runs: 3, approval: 4 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.since.localeCompare(b.since));
}

// ---------- evidence ----------

export interface AttemptRecord { attempt: number; status: string; exitCode: number | null; reason: string | null; startedAt: string | null; finishedAt: string | null }

export interface RunEvidenceInput {
  runId: string; flowId: string; flowName: string; version: number; definitionDigest: string;
  approvedChangeId: string | null; approvedByUserId: string | null; selfApproved: boolean;
  trigger: string; logicalDate: string; status: RunStatus; slaMissed: boolean;
  serverId: string | null;
  tasks: Array<{ name: string; status: string; attempts: AttemptRecord[]; /** set only when the task handed values on */ outputs?: Record<string, string>; /** set only when it ran on another server than the flow's */ serverId?: string }>;
  /** Set only when the run was started with settings other than the flow's defaults. */
  params?: Record<string, string>;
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
