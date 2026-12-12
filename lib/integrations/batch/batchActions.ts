import "server-only";

import { randomUUID } from "node:crypto";
import { BATCH_DESCRIPTORS, publicBatchError, type BatchProvider } from "./batchProviders";
import { SCHEDULER_ACTIONS, type SchedulerAction, type SchedulerAdapter, type WriteGuard } from "./schedulerTypes";

/**
 * Governed run now / pause / resume / stop a run for every batch scheduler.
 *
 * Order, and why:
 *  1. Input is validated (closed action set, bounded job id, a written reason;
 *     stopping a run also names the run).
 *  2. An evidence record ("requested", who, what, why) is written FIRST. If it
 *     cannot be written, nothing runs: no record, no action.
 *  3. Right before the provider write the guard re-checks the person's current
 *     authority, the unchanged connection, that actions are still allowed and
 *     that the workspace is not enrolled in Governance enforcement.
 *  4. The outcome (run id, paused state, or the refusal/error code) is recorded
 *     under the same correlation id. An outcome the provider may have accepted
 *     but did not confirm is recorded as unknown and never retried here.
 */
export const BATCH_JOB_SUBJECT = "batch_job";
const JOB_ID = /^[^\x00-\x1f\x7f]{1,300}$/;

const RUN_ID = /^[^\x00-\x1f\x7f/]{1,200}$/;

export type BatchActionInput = { jobId: string; action: SchedulerAction; reason: string; runId?: string };
export function parseBatchActionInput(body: unknown): BatchActionInput | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (typeof b.jobId !== "string" || !JOB_ID.test(b.jobId) || !SCHEDULER_ACTIONS.includes(b.action as SchedulerAction) || reason.length < 3 || reason.length > 500) return null;
  if (b.action === "cancel") {
    if (typeof b.runId !== "string" || !RUN_ID.test(b.runId)) return null;
    return { jobId: b.jobId, action: "cancel", reason, runId: b.runId };
  }
  return { jobId: b.jobId, action: b.action as SchedulerAction, reason };
}

export interface EvidenceWriter {
  create(args: { data: { organizationId: string; kind: string; subjectKind: string; subjectId: string; outcome: string; summary: string; detailJson: unknown; actorUserId: string; correlationId: string } }): Promise<unknown>;
}

export type BatchActionResult =
  | { ok: true; correlationId: string; runId?: string; paused?: boolean; stopping?: true }
  | { ok: false; status: number; error: string; correlationId?: string };

const VERB: Record<SchedulerAction, string> = { trigger: "Run now", pause: "Pause", resume: "Resume", cancel: "Stop run" };
const REFUSALS = new Set(["batch_actions_not_allowed", "batch_connection_changed", "batch_action_authority_unavailable", "governance_execution_coverage_unavailable"]);

export async function runBatchAction(deps: {
  organizationId: string;
  actorUserId: string;
  provider: BatchProvider;
  input: BatchActionInput;
  evidence: EvidenceWriter;
  load: (guard: WriteGuard) => Promise<{ scheduler: SchedulerAdapter; metadata: { actionsEnabled?: boolean } }>;
  guard: WriteGuard;
}): Promise<BatchActionResult> {
  const { organizationId, actorUserId, provider, input, evidence } = deps;
  const label = BATCH_DESCRIPTORS[provider].label;
  const correlationId = randomUUID();
  const subjectId = `${provider}:${input.jobId}`.slice(0, 320);
  const base = { provider, providerLabel: label, jobId: input.jobId, action: input.action, reason: input.reason, ...(input.runId ? { runId: input.runId } : {}) };
  const record = (kind: string, outcome: string, summary: string, extra: Record<string, unknown> = {}) =>
    evidence.create({ data: { organizationId, kind: `batch.${input.action}.${kind}`, subjectKind: BATCH_JOB_SUBJECT, subjectId, outcome, summary: summary.slice(0, 300), detailJson: { ...base, ...extra }, actorUserId, correlationId } });

  let scheduler: SchedulerAdapter;
  try {
    const loaded = await deps.load(deps.guard);
    if (loaded.metadata.actionsEnabled !== true) return { ok: false, status: 409, error: "batch_actions_not_allowed" };
    scheduler = loaded.scheduler;
  } catch (error) {
    return { ok: false, status: 409, error: error instanceof Error && /_not_connected$/.test(error.message) ? "batch_not_connected" : publicBatchError(provider, error) };
  }

  try { await record("requested", "skipped", `${VERB[input.action]} requested on ${label} job ${input.jobId}`); }
  catch { return { ok: false, status: 503, error: "batch_evidence_unavailable" }; }

  try {
    const result = input.action === "trigger" ? await scheduler.trigger(input.jobId)
      : input.action === "cancel" ? await scheduler.cancel(input.jobId, input.runId ?? "")
      : await scheduler.setPaused(input.jobId, input.action === "pause");
    const summary = "stopping" in result && "runId" in result ? `${label} accepted the stop for run ${result.runId} of job ${input.jobId}`
      : "runId" in result ? `${label} job ${input.jobId} started (run ${result.runId})`
      : `${label} job ${input.jobId} ${result.paused ? "paused" : "resumed"}`;
    try { await record("completed", "ok", summary, result); } catch { /* the requested record already exists; outcome write is best-effort */ }
    return { ok: true, correlationId, ...result };
  } catch (error) {
    const raw = error instanceof Error ? error.message.split(":")[0] : "";
    const refused = REFUSALS.has(raw);
    const code = refused ? raw : publicBatchError(provider, error);
    const unknown = /_outcome_unknown$/.test(code) || code === "scheduler_timeout";
    try { await record(refused ? "refused" : "failed", refused ? "rejected" : "error", `${VERB[input.action]} on ${label} job ${input.jobId} ${refused ? "refused" : unknown ? "outcome unknown" : "failed"}`, { errorCode: code, outcomeUnknown: unknown }); } catch { /* best-effort */ }
    return { ok: false, status: refused ? 409 : 502, error: code, correlationId };
  }
}
