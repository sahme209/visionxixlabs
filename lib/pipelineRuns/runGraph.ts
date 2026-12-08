/**
 * Pipeline run map — pure kernel (no I/O).
 *
 * Turns what a CI provider reports about one workflow run (the run, its jobs,
 * the workflow file at the run's commit, environments waiting for review) plus
 * V19's own gateway approvals into one laid-out stage graph that both the web
 * cockpit and the desktop app render the same way.
 *
 * Builds keep running on the provider's machines. V19 only reads the run and,
 * for gated stages, records a human decision through its existing approval
 * paths. Nothing here decides anything on its own: every status is copied from
 * the provider, and anything that cannot be matched is shown as unknown rather
 * than guessed.
 */

import { parse as parseYaml } from "yaml";

export type RunNodeStatus = "pending" | "queued" | "running" | "waiting" | "success" | "failed" | "cancelled" | "skipped";

/** Closed union so a typo in a gate kind is a compile error. */
export type RunGateKind = "v19_approval" | "github_environment";

export interface WorkflowJobSpec {
  key: string;
  /** Display name from the workflow file; the job key when the file gives none. */
  name: string;
  needs: string[];
  environment: string | null;
  matrix: boolean;
  /** `uses:` of a job that calls a reusable workflow; null for ordinary jobs. */
  uses?: string | null;
  /** Set on jobs expanded from a reusable workflow the caller job runs. */
  group?: RunGroup | null;
}

/** The caller job a stage belongs to when it comes from a reusable workflow. */
export interface RunGroup { id: string; title: string; workflow: string }

export interface ProviderStep { name: string; status?: string; conclusion?: string | null; number?: number; started_at?: string | null; completed_at?: string | null }

/** GitHub check-run annotation (a job's check run has the job's id). */
export interface ProviderAnnotation { annotation_level?: string | null; message?: string | null; title?: string | null; path?: string | null; start_line?: number | null }

/** The subset of GitHub's workflow-job object the map reads. */
export interface ProviderJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
  html_url?: string | null;
  steps?: ProviderStep[];
  /** runs-on labels, for example ["macos-latest"]. */
  labels?: string[];
  runner_name?: string | null;
  runner_group_name?: string | null;
  /** Which attempt of the run this job belongs to (jobs read with filter=all include earlier attempts). */
  run_attempt?: number;
}

export interface ProviderRun {
  id: number;
  name?: string | null;
  display_title?: string | null;
  run_number?: number;
  run_attempt?: number;
  event?: string;
  status?: string | null;
  conclusion?: string | null;
  head_branch?: string | null;
  head_sha?: string;
  path?: string;
  html_url?: string;
  created_at?: string;
  run_started_at?: string | null;
  updated_at?: string;
  actor?: { login?: string } | null;
  triggering_actor?: { login?: string } | null;
}

export interface ProviderPendingDeployment {
  environment?: { name?: string | null } | null;
  wait_timer?: number;
  wait_timer_started_at?: string | null;
  current_user_can_approve?: boolean;
  reviewers?: Array<{ type?: string; reviewer?: { login?: string; name?: string; slug?: string } | null }>;
}

/** A V19 Agent gateway request raised by a pipeline step (for example scripts/v19-self-release/gate.sh). */
export interface GatewayRequestForRun {
  id: string;
  environment: string;
  status: string;
  summary: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  awaitingSecondApprover: boolean;
}

export interface RunGate {
  kind: RunGateKind;
  environment: string;
  /** Pending gates can be decided; decided ones are shown as history. */
  state: "pending" | "approved" | "rejected" | "expired" | "other";
  /** Only for kind v19_approval. */
  requestId?: string;
  summary?: string;
  awaitingSecondApprover?: boolean;
  /** Only for kind github_environment: who GitHub will also accept. */
  reviewers?: string[];
  waitingSince?: string | null;
  decidedAt?: string | null;
  note?: string | null;
}

export type AnnotationLevel = "failure" | "warning" | "notice";
export interface RunAnnotation { level: AnnotationLevel; message: string; title: string | null; path: string | null; line: number | null }

export interface RunStep {
  number: number;
  name: string;
  status: RunNodeStatus;
  durationMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface RunJob {
  id: number;
  name: string;
  status: RunNodeStatus;
  durationMs: number | null;
  url: string | null;
  failedStep: string | null;
  /** Time GitHub spent finding a machine before the job started. */
  queuedMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  /** Every step GitHub reports for the job, in order. */
  steps: RunStep[];
  /** The step running right now. */
  currentStep: string | null;
  /** runs-on labels the job asked for. */
  labels: string[];
  /** Machine the job ran on, once GitHub assigned one. */
  runner: string | null;
  /** Plain reason the job has not started yet (no machine, approval, ...). */
  waitReason: string | null;
  /** Errors and warnings GitHub attached to the job (file and line when the step gave one). */
  annotations: RunAnnotation[];
}

export interface RunNode {
  id: string;
  title: string;
  status: RunNodeStatus;
  column: number;
  row: number;
  environment: string | null;
  matrix: boolean;
  durationMs: number | null;
  startedAt: string | null;
  jobs: RunJob[];
  /** First failing step of the first failing job, so the reason is on the map itself. */
  failedStep: string | null;
  gates: RunGate[];
  /** True when this node was not in the workflow file and was placed by start order. */
  unplaced: boolean;
  /** Longest machine wait among the stage's jobs. */
  queuedMs: number | null;
  /** Where the stage sits on the run's timeline, measured from the run's start. */
  startOffsetMs: number | null;
  endOffsetMs: number | null;
  /** Median duration of this stage over recent successful runs of the same workflow and branch. */
  baselineMs: number | null;
  /** Checks this stage ran (tests, scans, SBOM, signing, provenance), worst state per kind. */
  evidence: RunEvidence[];
  /** The caller job when this stage comes from a reusable workflow. */
  group: RunGroup | null;
  /** Why a stage GitHub has not created a job for yet is still waiting. */
  waitReason: string | null;
}

/** A supply-chain or quality check the run produced, read from job, step and artifact names. */
export type EvidenceKind = "tests" | "scan" | "sbom" | "signature" | "provenance";
export type EvidenceState = "passed" | "failed" | "running" | "pending";
export interface RunEvidence { kind: EvidenceKind; state: EvidenceState; source: string }

export interface RunArtifact { name: string; sizeBytes: number | null; expired: boolean }

/** A stage that took clearly longer than it usually does. */
export interface RunRegression {
  nodeId: string;
  durationMs: number;
  baselineMs: number;
  deltaMs: number;
}

export interface RunEdge { from: string; to: string }

export interface RunSummary {
  id: number;
  title: string;
  workflowName: string;
  workflowPath: string | null;
  runNumber: number | null;
  attempt: number | null;
  event: string | null;
  status: RunNodeStatus;
  branch: string | null;
  commit: string | null;
  actor: string | null;
  url: string | null;
  createdAt: string | null;
  startedAt: string | null;
  durationMs: number | null;
  artifacts: number | null;
  /** Median total duration of recent successful runs of the same workflow and branch. */
  baselineMs: number | null;
  /** What an owner or admin may do to this run right now. */
  actions: RunAction[];
  /** Artifacts the run uploaded (first 100). */
  artifactList: RunArtifact[];
  /** Run-wide evidence: every stage's checks plus what the artifact names show. */
  evidence: RunEvidence[];
  /** GitHub only re-runs a single job once the whole run has finished. */
  canRerunJobs: boolean;
}

export interface RunInsights {
  /** Longest chain of dependent stages by duration: where to look to make the run faster. */
  criticalPath: string[];
  criticalPathMs: number;
  slowestNodeId: string | null;
  /** Time V19 gates have spent waiting for a person (decided or still open). */
  approvalWaitMs: number;
  pendingGates: number;
  failedNodes: string[];
  /** Longest time any job waited for a machine. */
  longestQueueMs: number;
  /** Stages at least 1.5x and a minute slower than their recent median, slowest first. */
  regressions: RunRegression[];
  /** How many earlier successful runs the medians come from (0 = no comparison). */
  baselineRuns: number;
  /** Annotation counts across all jobs. */
  annotations: { failure: number; warning: number; notice: number };
}

export interface RunGraph {
  provider: "github_actions";
  repository: string;
  run: RunSummary;
  nodes: RunNode[];
  edges: RunEdge[];
  runGates: RunGate[];
  insights: RunInsights;
  /** False when the workflow file could not be read; the map then falls back to start order. */
  layoutFromWorkflow: boolean;
  observedAt: string;
}

/* ─────────────────────────── workflow file ─────────────────────────── */

function asStringList(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return [];
}

/** Parses the `jobs:` section of a GitHub Actions workflow file. Returns null when it is not readable. */
export function parseWorkflowJobs(yamlText: string): WorkflowJobSpec[] | null {
  let doc: unknown;
  try { doc = parseYaml(yamlText, { maxAliasCount: 50 }); } catch { return null; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  const jobs = (doc as Record<string, unknown>).jobs;
  if (!jobs || typeof jobs !== "object" || Array.isArray(jobs)) return null;
  const specs: WorkflowJobSpec[] = [];
  for (const [key, raw] of Object.entries(jobs as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const job = raw as Record<string, unknown>;
    const env = job.environment;
    const environment = typeof env === "string" ? env
      : env && typeof env === "object" && typeof (env as Record<string, unknown>).name === "string" ? String((env as Record<string, unknown>).name)
      : null;
    const strategy = job.strategy;
    const matrix = Boolean(strategy && typeof strategy === "object" && (strategy as Record<string, unknown>).matrix);
    const uses = typeof job.uses === "string" && job.uses.trim() ? job.uses.trim() : null;
    specs.push({ key, name: typeof job.name === "string" && job.name.trim() ? job.name.trim() : key, needs: asStringList(job.needs), environment, matrix, uses });
  }
  return specs.length ? specs : null;
}

/** "./.github/workflows/build.yml" → ".github/workflows/build.yml"; null for remote or odd paths. */
export function localWorkflowPath(uses: string | null | undefined): string | null {
  if (!uses) return null;
  const match = /^\.\/(\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml)$/.exec(uses.trim());
  return match ? match[1] : null;
}

/**
 * Replaces each job that calls a reusable workflow in this repository with that
 * workflow's own jobs, so the map shows what really runs (GitHub names them
 * "Caller / Inner"). Jobs needing the caller then need the inner jobs nothing
 * else inside depends on. Only one level deep; deeper calls still match by name.
 */
export function expandReusableWorkflows(specs: WorkflowJobSpec[], workflows: Record<string, string | null>): WorkflowJobSpec[] {
  const out: WorkflowJobSpec[] = [];
  const leavesOf = new Map<string, string[]>();
  for (const spec of specs) {
    const path = spec.matrix ? null : localWorkflowPath(spec.uses);
    const yamlText = path ? workflows[path] : null;
    const inner = yamlText ? parseWorkflowJobs(yamlText) : null;
    if (!path || !inner) { out.push(spec); continue; }
    const innerKeys = new Set(inner.map((i) => i.key));
    const needed = new Set(inner.flatMap((i) => i.needs.filter((n) => innerKeys.has(n))));
    const group: RunGroup = { id: spec.key, title: stageTitle(spec.name), workflow: path.split("/").pop()! };
    for (const i of inner) {
      const innerNeeds = i.needs.filter((n) => innerKeys.has(n)).map((n) => `${spec.key}/${n}`);
      out.push({ key: `${spec.key}/${i.key}`, name: `${spec.name} / ${i.name}`, needs: innerNeeds.length ? innerNeeds : spec.needs, environment: i.environment, matrix: i.matrix, uses: null, group });
    }
    leavesOf.set(spec.key, inner.filter((i) => !needed.has(i.key)).map((i) => `${spec.key}/${i.key}`));
  }
  return out.map((s) => ({ ...s, needs: s.needs.flatMap((n) => leavesOf.get(n) ?? [n]) }));
}

/* ─────────────────────────── matching ─────────────────────────── */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 0 = exact, 1 = template, 2 = matrix suffix, 3 = reusable-workflow prefix, -1 = no match. */
export function matchStrength(jobName: string, spec: WorkflowJobSpec): number {
  const display = spec.name;
  if (jobName === display) return 0;
  if (display.includes("${{")) {
    const pattern = display.split(/\$\{\{[^}]*\}\}/).map(escapeRegExp).join(".+?");
    if (new RegExp(`^${pattern}$`).test(jobName)) return 1;
    if (new RegExp(`^${pattern} / .+$`).test(jobName)) return 3;
    return -1;
  }
  if (jobName.startsWith(`${display} (`) && jobName.endsWith(")")) return 2;
  if (jobName.startsWith(`${display} / `)) return 3;
  if (spec.key !== display && jobName === spec.key) return 0;
  return -1;
}

function assignJobs(jobs: ProviderJob[], specs: WorkflowJobSpec[]): { bySpec: Map<string, ProviderJob[]>; unmatched: ProviderJob[] } {
  const bySpec = new Map<string, ProviderJob[]>(specs.map((s) => [s.key, []]));
  const unmatched: ProviderJob[] = [];
  for (const job of jobs) {
    let bestScore = Infinity;
    for (const spec of specs) {
      const score = matchStrength(job.name, spec);
      if (score >= 0 && score < bestScore) bestScore = score;
    }
    const tied = specs.filter((spec) => matchStrength(job.name, spec) === bestScore);
    // Two workflow jobs can share a display name; give each its own job before stacking a second one.
    const best = tied.find((spec) => !spec.matrix && bySpec.get(spec.key)!.length === 0) ?? tied[0];
    if (best) bySpec.get(best.key)!.push(job);
    else unmatched.push(job);
  }
  return { bySpec, unmatched };
}

/* ─────────────────────────── status & time ─────────────────────────── */

export function jobStatus(status: string | null | undefined, conclusion: string | null | undefined): RunNodeStatus {
  if (status === "completed") {
    switch (conclusion) {
      case "success": case "neutral": return "success";
      case "skipped": return "skipped";
      case "cancelled": return "cancelled";
      case "failure": case "timed_out": case "startup_failure": case "action_required": case "stale": return "failed";
      default: return "failed";
    }
  }
  if (status === "in_progress") return "running";
  if (status === "waiting") return "waiting";
  if (status === "queued" || status === "requested" || status === "pending") return "queued";
  return "pending";
}

export function aggregateStatus(statuses: RunNodeStatus[]): RunNodeStatus {
  if (!statuses.length) return "pending";
  if (statuses.includes("failed")) return "failed";
  if (statuses.includes("running")) return "running";
  if (statuses.includes("waiting")) return "waiting";
  if (statuses.includes("queued")) return statuses.some((s) => s === "success") ? "running" : "queued";
  if (statuses.includes("pending")) return statuses.some((s) => s === "success") ? "running" : "pending";
  if (statuses.includes("cancelled")) return "cancelled";
  if (statuses.every((s) => s === "skipped")) return "skipped";
  return "success";
}

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function jobDuration(job: ProviderJob, now: number): number | null {
  const start = ms(job.started_at);
  if (start === null || job.conclusion === "skipped") return null;
  const end = ms(job.completed_at) ?? (job.status === "completed" ? null : now);
  return end === null ? null : Math.max(0, end - start);
}

function failedStepOf(job: ProviderJob): string | null {
  const step = job.steps?.find((s) => s.conclusion === "failure" || s.conclusion === "timed_out");
  return step?.name ?? null;
}

/** Says in plain words which machine a queued job is waiting for. */
export function machineWaitReason(labels: string[] | null | undefined): string {
  const list = (labels ?? []).filter((l) => typeof l === "string" && l.trim()).map((l) => l.trim());
  if (!list.length) return "Waiting for GitHub to assign a machine";
  if (list.some((l) => l.toLowerCase() === "self-hosted")) {
    const rest = list.filter((l) => l.toLowerCase() !== "self-hosted");
    return `Waiting for one of your own machines${rest.length ? ` (${rest.join(", ")})` : ""}`;
  }
  const first = list[0];
  const os = /mac/i.test(first) ? "macOS" : /windows/i.test(first) ? "Windows" : /ubuntu|linux/i.test(first) ? "Linux" : null;
  return os ? `Waiting for a GitHub ${os} machine (${list.join(", ")})` : `Waiting for a machine labelled ${list.join(", ")}`;
}

function jobWaitReason(job: ProviderJob, status: RunNodeStatus): string | null {
  if (status === "queued") return machineWaitReason(job.labels);
  if (status === "waiting") return "Waiting for approval before it can start";
  if (status === "pending") return "Waiting for GitHub to start it";
  return null;
}

const ANNOTATION_LEVEL: Record<string, AnnotationLevel> = { failure: "failure", error: "failure", warning: "warning", notice: "notice" };
const MAX_ANNOTATIONS = 20;

export function toAnnotations(items: ProviderAnnotation[] | null | undefined): RunAnnotation[] {
  return (items ?? [])
    .filter((a) => typeof a.message === "string" && a.message.trim())
    .map((a) => ({
      level: ANNOTATION_LEVEL[String(a.annotation_level ?? "").toLowerCase()] ?? "notice",
      message: a.message!.trim().slice(0, 600),
      title: typeof a.title === "string" && a.title.trim() ? a.title.trim().slice(0, 200) : null,
      // GitHub puts ".github" as the path when a step gave no file.
      path: typeof a.path === "string" && a.path && a.path !== ".github" ? a.path.slice(0, 300) : null,
      line: typeof a.start_line === "number" && a.start_line > 0 ? a.start_line : null,
    }))
    .sort((a, b) => ({ failure: 0, warning: 1, notice: 2 }[a.level] - { failure: 0, warning: 1, notice: 2 }[b.level]))
    .slice(0, MAX_ANNOTATIONS);
}

function toSteps(job: ProviderJob, now: number): RunStep[] {
  return (job.steps ?? []).slice(0, 200).map((s, i) => {
    // A step GitHub has not reached yet is not waiting for a machine; it just has not started.
    const status: RunNodeStatus = s.status === "pending" || s.status === "queued" ? "pending" : jobStatus(s.status, s.conclusion ?? null);
    const start = ms(s.started_at);
    const end = ms(s.completed_at) ?? (status === "running" ? now : null);
    return {
      number: typeof s.number === "number" ? s.number : i + 1,
      name: String(s.name ?? `Step ${i + 1}`).slice(0, 300),
      status,
      durationMs: start !== null && end !== null && status !== "skipped" ? Math.max(0, end - start) : null,
      startedAt: s.started_at ?? null,
      completedAt: s.completed_at ?? null,
    };
  });
}

/** "Build (${{ matrix.target }})" reads as "Build" on the map; its jobs keep their real names. */
export function stageTitle(name: string): string {
  const cleaned = name.replace(/\s*\(\s*\$\{\{[^}]*\}\}\s*\)/g, "").replace(/\$\{\{[^}]*\}\}/g, "…").replace(/\s+/g, " ").trim();
  return cleaned || name;
}

/* ─────────────────────────── layout ─────────────────────────── */

function columnsFor(specs: WorkflowJobSpec[]): Map<string, number> {
  const byKey = new Map(specs.map((s) => [s.key, s]));
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (key: string): number => {
    if (memo.has(key)) return memo.get(key)!;
    if (visiting.has(key)) return 0; // a cycle cannot run on GitHub; never loop on it here
    visiting.add(key);
    const spec = byKey.get(key);
    const parents = (spec?.needs ?? []).filter((n) => byKey.has(n));
    const value = parents.length ? 1 + Math.max(...parents.map(depth)) : 0;
    visiting.delete(key);
    memo.set(key, value);
    return value;
  };
  for (const spec of specs) depth(spec.key);
  return memo;
}

function sameEnvironment(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b) && a!.trim().toLowerCase() === b!.trim().toLowerCase();
}

function gatewayState(status: string): RunGate["state"] {
  if (status === "pending") return "pending";
  if (status === "approved" || status === "allowed" || status === "completed") return "approved";
  if (status === "rejected" || status === "denied" || status === "failed") return "rejected";
  if (status === "expired") return "expired";
  return "other";
}

/** Matches a gateway request to its run: gate.sh writes "(run <id>)" into the summary. */
export function gatewayRequestRunId(summary: string): number | null {
  const match = /\(run (\d{1,20})\)/.exec(summary);
  return match ? Number(match[1]) : null;
}

/* ─────────────────────────── graph ─────────────────────────── */

export interface BuildRunGraphInput {
  repository: string;
  run: ProviderRun;
  jobs: ProviderJob[];
  workflowYaml: string | null;
  pendingDeployments: ProviderPendingDeployment[];
  gatewayRequests: GatewayRequestForRun[];
  artifacts: number | null;
  /** Artifact names and sizes, when read. */
  artifactItems?: Array<{ name?: string; size_in_bytes?: number; expired?: boolean }>;
  now: Date;
  /** Earlier successful runs of the same workflow and branch, for "slower than usual". */
  history?: RunHistorySample[];
  /** Reusable workflows in this repository the run calls, by path, at the run's commit. */
  reusableWorkflows?: Record<string, string | null>;
  /** Check-run annotations by job id, where GitHub shared them. */
  annotations?: Record<number, ProviderAnnotation[]>;
}

export interface RunHistorySample {
  run: ProviderRun;
  jobs: ProviderJob[];
}

const EVIDENCE_PATTERNS: Array<[EvidenceKind, RegExp]> = [
  ["sbom", /\bsbom\b|cyclonedx|\bspdx\b|\bsyft\b/i],
  ["provenance", /provenance|attest|\bslsa\b|in-toto|intoto/i],
  ["signature", /\bsign(s|ed|ing|ature)?\b(?!\s*(in|up|out|off)\b)|cosign|notari[sz]|codesign/i],
  ["scan", /\bscan|trivy|grype|codeql|snyk|\baudit\b|gitleaks/i],
  ["tests", /\btests?\b|vitest|jest|pytest|playwright|\be2e\b/i],
];
const STATE_RANK: Record<EvidenceState, number> = { failed: 3, running: 2, pending: 1, passed: 0 };
export const EVIDENCE_ORDER: EvidenceKind[] = ["tests", "scan", "sbom", "signature", "provenance"];

/** Kinds of evidence a job, step or artifact name points at (a name can match several). */
export function evidenceKinds(name: string): EvidenceKind[] {
  return EVIDENCE_PATTERNS.filter(([, re]) => re.test(name)).map(([kind]) => kind);
}

function evidenceState(status: RunNodeStatus): EvidenceState | null {
  if (status === "success") return "passed";
  if (status === "failed" || status === "cancelled") return "failed";
  if (status === "running") return "running";
  if (status === "queued" || status === "waiting" || status === "pending") return "pending";
  return null; // skipped: no evidence either way
}

/** Keeps the worst state per kind, in a fixed order. */
export function mergeEvidence(items: RunEvidence[]): RunEvidence[] {
  const best = new Map<EvidenceKind, RunEvidence>();
  for (const item of items) {
    const cur = best.get(item.kind);
    if (!cur || STATE_RANK[item.state] > STATE_RANK[cur.state]) best.set(item.kind, item);
  }
  return EVIDENCE_ORDER.flatMap((k) => (best.has(k) ? [best.get(k)!] : []));
}

function jobEvidence(job: ProviderJob): RunEvidence[] {
  const out: RunEvidence[] = [];
  const jobState = evidenceState(jobStatus(job.status, job.conclusion));
  if (jobState) for (const kind of evidenceKinds(job.name)) out.push({ kind, state: jobState, source: job.name });
  for (const step of job.steps ?? []) {
    const state = evidenceState(jobStatus(step.status, step.conclusion ?? null));
    if (state) for (const kind of evidenceKinds(step.name)) out.push({ kind, state, source: step.name });
  }
  return out;
}

/** Regression threshold: clearly slower, not noise. */
export const REGRESSION_RATIO = 1.5;
export const REGRESSION_MIN_DELTA_MS = 60_000;

export function median(values: number[]): number | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function buildRunGraph(input: BuildRunGraphInput): RunGraph {
  const now = input.now.getTime();
  const parsed = input.workflowYaml ? parseWorkflowJobs(input.workflowYaml) : null;
  const specs = parsed && input.reusableWorkflows ? expandReusableWorkflows(parsed, input.reusableWorkflows) : parsed;
  const layoutFromWorkflow = Boolean(specs);
  const effectiveSpecs = specs ?? [];
  const { bySpec, unmatched } = assignJobs(input.jobs, effectiveSpecs);
  const columns = columnsFor(effectiveSpecs);

  // A finished run has nothing left queued or running: GitHub can leave jobs that never started as
  // "queued" in a cancelled run, which showed "Queued" under a cancelled pipeline.
  const settledRun = input.run.status === "completed";
  const settle = (status: RunNodeStatus): RunNodeStatus => settledRun && (status === "queued" || status === "pending" || status === "waiting" || status === "running")
    ? (input.run.conclusion === "cancelled" ? "cancelled" : "skipped") : status;
  const toRunJob = (job: ProviderJob): RunJob => {
    const created = ms(job.created_at);
    const started = ms(job.started_at);
    const status = settle(jobStatus(job.status, job.conclusion));
    const queueEnd = started ?? (status === "queued" ? now : null);
    return {
      id: job.id,
      name: job.name,
      status,
      durationMs: jobDuration(job, now),
      url: job.html_url ?? null,
      failedStep: failedStepOf(job),
      queuedMs: created !== null && queueEnd !== null && job.conclusion !== "skipped" ? Math.max(0, queueEnd - created) : null,
      startedAt: job.started_at ?? null,
      completedAt: job.completed_at ?? null,
      steps: toSteps(job, now),
      currentStep: (job.steps ?? []).find((s) => s.status === "in_progress")?.name ?? null,
      labels: (job.labels ?? []).filter((l): l is string => typeof l === "string").slice(0, 10),
      runner: status === "queued" || status === "waiting" || status === "pending" ? null : (job.runner_name || null),
      waitReason: jobWaitReason(job, status),
      annotations: toAnnotations(input.annotations?.[job.id]),
    };
  };
  const runStartMs = ms(input.run.run_started_at) ?? ms(input.run.created_at);

  const makeNode = (id: string, title: string, jobs: ProviderJob[], column: number, environment: string | null, matrix: boolean, unplaced: boolean, group: RunGroup | null = null): RunNode => {
    const runJobs = jobs.map(toRunJob).sort((a, b) => a.name.localeCompare(b.name));
    const starts = jobs.map((j) => ms(j.started_at)).filter((t): t is number => t !== null);
    const counted = jobs.filter((j) => j.conclusion !== "skipped");
    const startMs = counted.map((j) => ms(j.started_at)).filter((t): t is number => t !== null);
    const endMs = counted.map((j) => ms(j.completed_at) ?? (j.status === "completed" ? null : now)).filter((t): t is number => t !== null);
    const durationMs = startMs.length && endMs.length ? Math.max(0, Math.max(...endMs) - Math.min(...startMs)) : null;
    const firstFailed = runJobs.find((j) => j.status === "failed");
    const queues = runJobs.map((j) => j.queuedMs).filter((q): q is number => q !== null);
    const nodeStart = startMs.length ? Math.min(...startMs) : null;
    const nodeEnd = endMs.length ? Math.max(...endMs) : null;
    return {
      id, title, column, row: 0, environment, matrix: matrix || jobs.length > 1, unplaced,
      status: aggregateStatus(runJobs.map((j) => j.status)),
      durationMs,
      startedAt: starts.length ? new Date(Math.min(...starts)).toISOString() : null,
      jobs: runJobs,
      failedStep: firstFailed?.failedStep ?? null,
      gates: [],
      queuedMs: queues.length ? Math.max(...queues) : null,
      startOffsetMs: nodeStart !== null && runStartMs !== null ? Math.max(0, nodeStart - runStartMs) : null,
      endOffsetMs: nodeEnd !== null && runStartMs !== null ? Math.max(0, nodeEnd - runStartMs) : null,
      baselineMs: null,
      evidence: mergeEvidence(jobs.flatMap(jobEvidence)),
      group,
      waitReason: null,
    };
  };

  const nodes: RunNode[] = effectiveSpecs.map((spec) => {
    const title = spec.group ? stageTitle(spec.name.slice(spec.name.indexOf(" / ") + 3)) : stageTitle(spec.name);
    return makeNode(spec.key, title, bySpec.get(spec.key) ?? [], columns.get(spec.key) ?? 0, spec.environment, spec.matrix, false, spec.group ?? null);
  });
  // Once the run has finished, a workflow job GitHub never created did not run.
  const runFinished = input.run.status === "completed";
  for (const node of nodes) if (runFinished && node.jobs.length === 0) node.status = "skipped";
  // Jobs the workflow file does not explain (renamed, dynamic, or the file was unreadable) still appear, by start order.
  const unmatchedSorted = [...unmatched].sort((a, b) => (ms(a.started_at) ?? ms(a.created_at) ?? Infinity) - (ms(b.started_at) ?? ms(b.created_at) ?? Infinity));
  for (const job of unmatchedSorted) {
    nodes.push(makeNode(`job-${job.id}`, job.name, [job], 0, null, false, layoutFromWorkflow));
  }
  if (!layoutFromWorkflow) {
    // Without a workflow file there are no dependencies to lay out: one stage per job in start order.
    nodes.forEach((node, index) => { node.column = index; });
  }

  // Rows: within each column, stages that ran come first and skipped ones sink to the bottom.
  const rowsUsed = new Map<number, number>();
  const rowOrder = nodes.map((node, index) => ({ node, index })).sort((a, b) => Number(a.node.status === "skipped") - Number(b.node.status === "skipped") || a.index - b.index).map((x) => x.node);
  for (const node of rowOrder) {
    const row = rowsUsed.get(node.column) ?? 0;
    node.row = row;
    rowsUsed.set(node.column, row + 1);
  }

  const known = new Set(nodes.map((n) => n.id));
  const edges: RunEdge[] = effectiveSpecs.flatMap((spec) => spec.needs.filter((need) => known.has(need)).map((need) => ({ from: need, to: spec.key })));
  if (!layoutFromWorkflow) {
    for (let i = 1; i < nodes.length; i += 1) edges.push({ from: nodes[i - 1].id, to: nodes[i].id });
  }

  // Stages with no job yet: say what they are waiting for.
  if (!runFinished) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const node of nodes) {
      if (node.jobs.length) continue;
      const parents = edges.filter((e) => e.to === node.id).map((e) => byId.get(e.from)).filter((p): p is RunNode => Boolean(p));
      const failed = parents.filter((p) => p.status === "failed" || p.status === "cancelled");
      const open = parents.filter((p) => p.status !== "success" && p.status !== "skipped" && p.status !== "failed" && p.status !== "cancelled");
      node.waitReason = failed.length ? `Needs ${failed.map((p) => p.title).join(", ")}, which did not succeed`
        : open.length ? `Waiting for ${open.map((p) => p.title).join(", ")} to finish`
        : "Waiting for GitHub to start it";
    }
  }

  // GitHub environment reviews: jobs GitHub is holding until someone reviews the environment.
  const pendingEnvs = input.pendingDeployments
    .map((p) => ({
      name: p.environment?.name ?? null,
      reviewers: (p.reviewers ?? []).map((r) => r.reviewer?.login ?? r.reviewer?.slug ?? r.reviewer?.name ?? "").filter(Boolean),
      since: p.wait_timer_started_at ?? null,
    }))
    .filter((p): p is { name: string; reviewers: string[]; since: string | null } => Boolean(p.name));
  const runGates: RunGate[] = [];
  for (const env of pendingEnvs) {
    const gate: RunGate = { kind: "github_environment", environment: env.name, state: "pending", reviewers: env.reviewers, waitingSince: env.since };
    const target = nodes.find((n) => n.status === "waiting" && sameEnvironment(n.environment, env.name))
      ?? (nodes.filter((n) => n.status === "waiting").length === 1 ? nodes.find((n) => n.status === "waiting") : undefined);
    if (target) target.gates.push(gate); else runGates.push(gate);
  }

  // V19 approvals raised from inside a job (Agent gateway), newest first.
  const requests = [...input.gatewayRequests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const req of requests) {
    const gate: RunGate = {
      kind: "v19_approval", environment: req.environment, state: gatewayState(req.status), requestId: req.id,
      summary: req.summary, awaitingSecondApprover: req.awaitingSecondApprover, waitingSince: req.createdAt,
      decidedAt: req.decidedAt, note: req.decisionNote,
    };
    const candidates = nodes.filter((n) => sameEnvironment(n.environment, req.environment));
    const target = candidates.find((n) => n.status === "running") ?? candidates[0]
      ?? (gate.state === "pending" ? nodes.find((n) => n.status === "running") : undefined);
    if (target) target.gates.push(gate); else runGates.push(gate);
  }

  // Baseline: the same workflow file laid over earlier successful runs, stage by stage.
  const samples = (input.history ?? []).filter((h) => h.run.id !== input.run.id && h.run.conclusion === "success");
  const perNode = new Map<string, number[]>();
  const runTotals: number[] = [];
  for (const sample of samples) {
    const past = buildRunGraph({ ...input, run: sample.run, jobs: sample.jobs, pendingDeployments: [], gatewayRequests: [], artifacts: null, history: [], annotations: {} });
    for (const n of past.nodes) {
      if (n.status !== "success" || n.durationMs === null) continue;
      perNode.set(n.id, [...(perNode.get(n.id) ?? []), n.durationMs]);
    }
    if (past.run.durationMs !== null) runTotals.push(past.run.durationMs);
  }
  const regressions: RunRegression[] = [];
  for (const node of nodes) {
    node.baselineMs = median(perNode.get(node.id) ?? []);
    if (node.baselineMs === null || node.durationMs === null) continue;
    if (node.status !== "success" && node.status !== "running" && node.status !== "failed") continue;
    // Time spent waiting for a machine is not the stage being slow; the wait is shown on its own.
    if (node.jobs.some((j) => j.status === "queued")) continue;
    const deltaMs = node.durationMs - node.baselineMs;
    if (node.durationMs >= node.baselineMs * REGRESSION_RATIO && deltaMs >= REGRESSION_MIN_DELTA_MS) {
      regressions.push({ nodeId: node.id, durationMs: node.durationMs, baselineMs: node.baselineMs, deltaMs });
    }
  }
  regressions.sort((a, b) => b.deltaMs - a.deltaMs);

  // Insights.
  const durationOf = new Map(nodes.map((n) => [n.id, n.durationMs ?? 0]));
  const parents = new Map<string, string[]>();
  for (const e of edges) parents.set(e.to, [...(parents.get(e.to) ?? []), e.from]);
  const best = new Map<string, { total: number; path: string[] }>();
  const longest = (id: string, guard: Set<string>): { total: number; path: string[] } => {
    if (best.has(id)) return best.get(id)!;
    if (guard.has(id)) return { total: 0, path: [] };
    guard.add(id);
    let pick = { total: 0, path: [] as string[] };
    for (const p of parents.get(id) ?? []) {
      const candidate = longest(p, guard);
      if (candidate.total > pick.total) pick = candidate;
    }
    guard.delete(id);
    const result = { total: pick.total + (durationOf.get(id) ?? 0), path: [...pick.path, id] };
    best.set(id, result);
    return result;
  };
  let critical = { total: 0, path: [] as string[] };
  for (const node of nodes) {
    const candidate = longest(node.id, new Set());
    if (candidate.total > critical.total) critical = candidate;
  }
  const slowest = nodes.reduce<RunNode | null>((acc, n) => (n.durationMs ?? 0) > (acc?.durationMs ?? 0) ? n : acc, null);
  const allGates = [...nodes.flatMap((n) => n.gates), ...runGates];
  const approvalWaitMs = allGates
    .filter((g) => g.kind === "v19_approval")
    .reduce((sum, g) => {
      const start = ms(g.waitingSince);
      const end = ms(g.decidedAt) ?? (g.state === "pending" ? now : null);
      return start !== null && end !== null ? sum + Math.max(0, end - start) : sum;
    }, 0);

  const artifactList: RunArtifact[] = (input.artifactItems ?? [])
    .filter((a) => typeof a.name === "string" && a.name.length > 0)
    .slice(0, 100)
    .map((a) => ({ name: a.name!.slice(0, 200), sizeBytes: typeof a.size_in_bytes === "number" ? a.size_in_bytes : null, expired: a.expired === true }));
  const run = input.run;
  const runStart = ms(run.run_started_at) ?? ms(run.created_at);
  const runStatus = jobStatus(run.status, run.conclusion);
  const runEnd = runStatus === "running" || runStatus === "queued" || runStatus === "waiting" || runStatus === "pending" ? now : ms(run.updated_at);
  return {
    provider: "github_actions",
    repository: input.repository,
    run: {
      id: run.id,
      title: run.display_title || run.name || `Run ${run.id}`,
      workflowName: run.name || "Workflow",
      workflowPath: run.path ?? null,
      runNumber: run.run_number ?? null,
      attempt: run.run_attempt ?? null,
      event: run.event ?? null,
      status: runStatus,
      branch: run.head_branch ?? null,
      commit: run.head_sha ?? null,
      actor: run.triggering_actor?.login ?? run.actor?.login ?? null,
      url: run.html_url ?? null,
      createdAt: run.created_at ?? null,
      startedAt: run.run_started_at ?? null,
      durationMs: runStart !== null && runEnd !== null ? Math.max(0, runEnd - runStart) : null,
      artifacts: input.artifacts,
      baselineMs: median(runTotals),
      actions: allowedRunActions(run.status, run.conclusion),
      artifactList,
      canRerunJobs: runStatus !== "running" && runStatus !== "queued" && runStatus !== "waiting" && runStatus !== "pending",
      evidence: mergeEvidence([
        ...nodes.flatMap((n) => n.evidence),
        ...artifactList.filter((a) => !a.expired).flatMap((a) => evidenceKinds(a.name).filter((k) => k === "sbom" || k === "provenance" || k === "signature").map((kind) => ({ kind, state: "passed" as const, source: `artifact ${a.name}` }))),
      ]),
    },
    nodes,
    edges,
    runGates,
    insights: {
      criticalPath: critical.total > 0 ? critical.path : [],
      criticalPathMs: critical.total,
      slowestNodeId: slowest && (slowest.durationMs ?? 0) > 0 ? slowest.id : null,
      approvalWaitMs,
      pendingGates: allGates.filter((g) => g.state === "pending").length,
      failedNodes: nodes.filter((n) => n.status === "failed").map((n) => n.id),
      longestQueueMs: Math.max(0, ...nodes.map((n) => n.queuedMs ?? 0)),
      regressions,
      baselineRuns: samples.length,
      annotations: {
        failure: nodes.reduce((sum, n) => sum + n.jobs.reduce((s, j) => s + j.annotations.filter((a) => a.level === "failure").length, 0), 0),
        warning: nodes.reduce((sum, n) => sum + n.jobs.reduce((s, j) => s + j.annotations.filter((a) => a.level === "warning").length, 0), 0),
        notice: nodes.reduce((sum, n) => sum + n.jobs.reduce((s, j) => s + j.annotations.filter((a) => a.level === "notice").length, 0), 0),
      },
    },
    layoutFromWorkflow,
    observedAt: input.now.toISOString(),
  };
}

/** Short list row for the run picker. */
export interface RunListItem {
  id: number;
  title: string;
  workflowName: string;
  runNumber: number | null;
  status: RunNodeStatus;
  branch: string | null;
  event: string | null;
  createdAt: string | null;
  url: string | null;
}

export function toRunListItem(run: ProviderRun): RunListItem {
  return {
    id: run.id,
    title: run.display_title || run.name || `Run ${run.id}`,
    workflowName: run.name || "Workflow",
    runNumber: run.run_number ?? null,
    status: jobStatus(run.status, run.conclusion),
    branch: run.head_branch ?? null,
    event: run.event ?? null,
    createdAt: run.created_at ?? null,
    url: run.html_url ?? null,
  };
}

export type RunAction = "rerun_failed" | "rerun" | "cancel";

export function isRunAction(value: unknown): value is RunAction {
  return value === "rerun_failed" || value === "rerun" || value === "cancel";
}

/** Which run-level actions make sense for a run in this state. */
export function allowedRunActions(status: string | null | undefined, conclusion: string | null | undefined): RunAction[] {
  const state = jobStatus(status ?? undefined, conclusion ?? undefined);
  if (isLive(state)) return ["cancel"];
  if (state === "failed" || state === "cancelled") return ["rerun_failed", "rerun"];
  return ["rerun"];
}

/** True while the run can still change, so clients keep polling. */
export function isLive(status: RunNodeStatus): boolean {
  return status === "running" || status === "queued" || status === "waiting" || status === "pending";
}
