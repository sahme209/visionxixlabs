import "server-only";
/**
 * Shared HTTP handling for V19 Batch, used by the cockpit (/api/control/batch) and the desktop app
 * (/api/desktop/v19-batch). Callers authenticate first and pass who is acting.
 */
import { BATCH_ERROR_TEXT } from "./batchKernel";
import {
  backfillBatchFlow, batchFlowDetail, batchOverview, batchRunDetail, cancelBatchRun, decideBatchChange, proposeBatchChange,
  decideMissedRuns, retryBatchRun, runBatchFlowNow, setBatchFlowPaused, type BatchActor,
} from "./batchStore";

export interface BatchHttpOut { status: number; body: Record<string, unknown> }
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const bad = (error: string, status: number, detail?: string): BatchHttpOut => ({ status, body: { ok: false, error, message: BATCH_ERROR_TEXT[error] ?? null, ...(detail ? { detail } : {}) } });

type R = { ok: true; data: unknown } | { ok: false; error: string; status: number; detail?: string };
const out = (r: R): BatchHttpOut => r.ok ? { status: 200, body: { ok: true, data: r.data } } : bad(r.error, r.status, r.detail);

export async function readBatch(actor: BatchActor, params: URLSearchParams): Promise<BatchHttpOut> {
  try {
    const flow = params.get("flow"), run = params.get("run");
    if (run) return ID.test(run) ? out(await batchRunDetail(actor, run)) : bad("run_not_found", 404);
    if (flow) return ID.test(flow) ? out(await batchFlowDetail(actor, flow)) : bad("flow_not_found", 404);
    return { status: 200, body: { ok: true, data: await batchOverview(actor) } };
  } catch {
    return bad("batch_unavailable", 503);
  }
}

export async function writeBatch(actor: BatchActor, body: Record<string, unknown> | null): Promise<BatchHttpOut> {
  if (!body) return bad("invalid_payload", 400);
  const id = (key: string) => (typeof body[key] === "string" && ID.test(body[key] as string) ? (body[key] as string) : null);
  try {
    switch (body.action) {
      case "propose": return out(await proposeBatchChange(actor, { flowId: body.flowId ?? undefined, definition: body.definition, reason: body.reason }));
      case "decide": { const changeId = id("changeId"); return changeId ? out(await decideBatchChange(actor, { changeId, decision: body.decision, note: body.note })) : bad("change_not_found", 404); }
      case "pause": case "resume": { const flowId = id("flowId"); return flowId ? out(await setBatchFlowPaused(actor, flowId, body.action === "pause")) : bad("flow_not_found", 404); }
      case "run": { const flowId = id("flowId"); return flowId ? out(await runBatchFlowNow(actor, flowId, new Date(), body.params)) : bad("flow_not_found", 404); }
      case "backfill": { const flowId = id("flowId"); return flowId ? out(await backfillBatchFlow(actor, flowId, { from: body.from, to: body.to, reason: body.reason })) : bad("flow_not_found", 404); }
      case "missed": { const flowId = id("flowId"); return flowId ? out(await decideMissedRuns(actor, flowId, body.decision)) : bad("flow_not_found", 404); }
      case "cancel": { const runId = id("runId"); return runId ? out(await cancelBatchRun(actor, runId)) : bad("run_not_found", 404); }
      case "retry": { const runId = id("runId"); return runId ? out(await retryBatchRun(actor, runId)) : bad("run_not_found", 404); }
      default: return bad("invalid_payload", 400);
    }
  } catch {
    return bad("batch_unavailable", 503);
  }
}
