/**
 * V19 Batch joins the incident loop: a scheduled, upstream, manual or retry run that fails or misses its SLA opens
 * one deployment incident (id `btinc_…`, derived from the run), so it shows on Tickets and V19 On-call pages whoever
 * is on call through the workspace's escalation policy, like a failed deploy. A later successful run of the same
 * flow for that data date or later resolves it (the page then closes). Backfills never page: a person started them
 * and is watching. Pure rules; IO in batchPagesServer.ts. No runtime imports beyond hashing.
 */
import { createHash } from "node:crypto";

export const BATCH_INCIDENT_PREFIX = "btinc_";
/** Shown as the reporter: no person reported these. */
export const BATCH_REPORTER = "v19_batch";
/** Runs that failed or missed their SLA this long ago or less are considered; older ones were handled already. */
export const BATCH_PAGE_WINDOW_MS = 2 * 3_600_000;

export type BatchPageWhy = "failed" | "sla" | "failed_and_sla";
type Severity = "low" | "medium" | "high";

export interface BatchPageRun {
  id: string;
  flowId: string;
  flowName: string;
  trigger: string;
  status: string;
  logicalDate: Date;
  createdAt: Date;
  finishedAt: Date | null;
  slaMissed: boolean;
  slaAlertedAt: Date | null;
  slaDueAt: Date | null;
  failedTasks: string[];
  environmentName: string | null;
  environmentTier: string | null;
}

export interface LaterRun { flowId: string; status: string; logicalDate: Date; createdAt: Date }

export interface BatchPage { id: string; runId: string; severity: Severity; title: string; summary: string }

/** Stable per run, so one run never opens two incidents however often the sweep sees it. */
export function batchIncidentId(runId: string): string {
  return `${BATCH_INCIDENT_PREFIX}${createHash("sha256").update(runId).digest("hex").slice(0, 32)}`;
}

/** Why this run should page, or null when it shouldn't (it succeeded on time, was cancelled, or is a backfill). */
export function batchPageWhy(run: Pick<BatchPageRun, "trigger" | "status" | "slaMissed">): BatchPageWhy | null {
  if (run.trigger === "backfill") return null;
  const failed = run.status === "failed";
  if (failed && run.slaMissed) return "failed_and_sla";
  if (failed) return "failed";
  if (run.slaMissed && run.status !== "cancelled") return "sla";
  return null;
}

/** A later run of the same flow that succeeded for this data date or a later one fixes it. */
export function fixedBy(run: Pick<BatchPageRun, "flowId" | "logicalDate" | "createdAt">, later: readonly LaterRun[]): boolean {
  return later.some((r) => r.flowId === run.flowId && r.status === "succeeded" && r.createdAt > run.createdAt && r.logicalDate >= run.logicalDate);
}

/** Production pages high, staging medium, anything else low; a run that only ran late is one step lower. */
export function batchSeverity(tier: string | null, why: BatchPageWhy): Severity {
  const base: Severity = tier === "prod" ? "high" : tier === "stage" || tier === "preprod" ? "medium" : "low";
  if (why !== "sla") return base;
  return base === "high" ? "medium" : "low";
}

export function describeBatchPage(run: BatchPageRun, why: BatchPageWhy): { title: string; summary: string } {
  const where = run.environmentName ? ` in ${run.environmentName}` : "";
  const what = why === "failed" ? "failed" : why === "sla" ? "missed its SLA" : "failed and missed its SLA";
  const title = `Batch flow ${run.flowName}${where} ${what}`.slice(0, 240);
  const parts = [`The ${run.trigger} run for ${run.logicalDate.toISOString()} ${what}.`];
  if (run.failedTasks.length) parts.push(`Failed tasks: ${run.failedTasks.slice(0, 8).join(", ")}${run.failedTasks.length > 8 ? ", …" : ""}.`);
  if (why === "sla" && (run.status === "queued" || run.status === "running")) parts.push(`It is still ${run.status}.`);
  if (run.slaDueAt && why !== "failed") parts.push(`It was due by ${run.slaDueAt.toISOString()}.`);
  parts.push("V19 resolves this incident when a later run of the flow succeeds. Open Batches → Run on V19 to read the logs or retry the failed tasks.");
  return { title, summary: parts.join(" ").slice(0, 600) };
}

/**
 * What to open, refresh and resolve. `open` lists incidents to create (or refresh while still open, so a run that
 * missed its SLA and then failed reads as both); `resolve` lists open incidents a later success fixed. An open
 * incident whose run could not be read is left alone, never resolved on a guess.
 */
export function planBatchPages(input: {
  runs: readonly BatchPageRun[];
  later: readonly LaterRun[];
  /** Open btinc_ incidents with the run each belongs to, when that run was read. */
  open: ReadonlyArray<{ id: string; run: Pick<BatchPageRun, "flowId" | "logicalDate" | "createdAt"> | null }>;
}): { open: BatchPage[]; resolve: string[] } {
  const pages: BatchPage[] = [];
  for (const run of input.runs) {
    const why = batchPageWhy(run);
    if (!why || fixedBy(run, input.later)) continue;
    pages.push({ id: batchIncidentId(run.id), runId: run.id, severity: batchSeverity(run.environmentTier, why), ...describeBatchPage(run, why) });
  }
  const resolve = input.open.filter((o) => o.run && fixedBy(o.run, input.later)).map((o) => o.id);
  return { open: pages, resolve };
}
