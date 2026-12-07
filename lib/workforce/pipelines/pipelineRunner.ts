import type {Prisma} from "@/lib/prismaClient";
import {claimCodingRunStage,readCodingRunExposure,persistCodingStageResult,type CodingRunClaim} from "./codingRunReservation";
/**
 * Pipeline runner — Phase 377.
 *
 * Orchestrates a single PipelineRun: seeds the stage rows, then loops
 * through `planNextStage` and the stage executor registry until the
 * run reaches a terminal status (succeeded / failed) or pauses at an
 * approval gate.
 *
 * Approval gates aren't fully wired in Phase 377 — the runner marks
 * those stages as `awaiting_approval` and stops. A follow-up phase
 * (377b) hooks them into the engineer approval engine so the run
 * resumes when the snapshot transitions to approved.
 *
 * The runner is best-effort durable: every stage transition is
 * persisted before the next stage runs, so a process restart never
 * silently loses a stage's status.
 */

import "server-only";
import {claimCodingStage,type CodingStageClaim} from "./codingStageExecutionClaim";

import { prisma } from "@/lib/db";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { findPipelineDefinition, type PipelineDefinition } from "./pipelineRegistry";
import { planNextStage, type StageView } from "./planNextStage";
import {
  bootstrapStageExecutorRegistry,
  getStageExecutor,
} from "./stageExecutorRegistry";
import { mintPipelineStageApproval } from "./mintPipelineStageApproval";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { extractStageTelemetry } from "./extractStageTelemetry";
import { assertRunCostBudget } from "./assertRunCostBudget";
import { resolveRunBudgetCap } from "./resolveRunBudgetCap";
import { loadBudgetConfig } from "./budgetConfigStore";

export interface StartPipelineInput {
  organizationId: string;
  pipelineId: string;
  triggeredBy: string;
  metadata?: Record<string, unknown>;
}

export type StartPipelineResult =
  | { ok: false; reason: "pipeline_not_found" }
  | { ok: true; runId: string; correlationId: string };

export async function startPipelineRun(input: StartPipelineInput): Promise<StartPipelineResult> {
  const def = findPipelineDefinition(input.pipelineId);
  if (!def) return { ok: false, reason: "pipeline_not_found" };

  bootstrapStageExecutorRegistry();

  const correlationId = `pipe_${input.pipelineId}_${Date.now().toString(36)}`;
  const run = await prisma.pipelineRun.create({
    data: {
      organizationId: input.organizationId,
      pipelineId: input.pipelineId,
      status: "running",
      triggeredBy: input.triggeredBy,
      correlationId,
      metadata: (input.metadata ?? {}) as object,
      stages: {
        create: def.stages.map((s, i) => ({
          stageId: s.id,
          stageKind: s.kind,
          ordering: i,
          status: "queued",
          requiresApproval: s.requiresApproval,
        })),
      },
    },
    include: { stages: true },
  });

  // Audit row for the run kick-off.
  try {
    await recordAudit({
      organizationId: idFactory.organization(input.organizationId),
      actorUserId: idFactory.user(input.triggeredBy),
      actorKind: "user",
      action: "pipeline.run_started",
      outcome: "success",
      entityRef: `pipeline_run:${run.id}`,
      correlationId: idFactory.correlation(correlationId),
      source: "live",
      detail: {
        pipelineId: input.pipelineId,
        pipelineName: def.name,
        runId: run.id,
        stageCount: def.stages.length,
      },
    });
  } catch { /* best-effort */ }

  // Phase 396: fire pipeline.run_started webhook.
  try {
    await dispatchWebhookEvent({
      organizationId: input.organizationId,
      eventKind: "pipeline.run_started",
      data: {
        runId: run.id,
        pipelineId: input.pipelineId,
        pipelineName: def.name,
        correlationId,
        triggeredBy: input.triggeredBy,
        startedAt: run.startedAt.toISOString(),
        stageCount: def.stages.length,
      },
      correlationId,
    });
  } catch { /* best-effort */ }

  // Advance synchronously through dry-run stages until pause / terminal.
  await advancePipelineRun(run.id);

  return { ok: true, runId: run.id, correlationId };
}

/**
 * Advance a run by repeatedly asking the planner what's next and
 * driving the registered executor. Stops on:
 *   - terminal status (succeeded / failed)
 *   - await_approval (paused, run.status stays "running")
 *   - in_flight (defensive — should never happen with sync executors)
 *
 * Safe to call again after a process restart: the durable stage rows
 * are the source of truth.
 */
export async function advancePipelineRun(runId: string): Promise<void> {
  // Safety cap — avoid runaway loops if a stage executor lies about its
  // success status.
  const MAX_STEPS = 50;
  for (let step = 0; step < MAX_STEPS; step++) {
    const run = await prisma.pipelineRun.findUnique({
      where: { id: runId },
      include: { stages: { orderBy: { ordering: "asc" } } },
    });
    if (!run) return;
    if (run.status === "succeeded" || run.status === "failed" || run.status === "cancelled") {
      return;
    }

    const stageViews: StageView[] = run.stages.map((s) => ({
      ordering: s.ordering,
      status: s.status as StageView["status"],
      requiresApproval: s.requiresApproval,
    }));
    const plan = planNextStage(stageViews);

    if (plan.kind === "complete") {
      await prisma.pipelineRun.update({
        where: { id: runId },
        data: { status: "succeeded", completedAt: new Date() },
      });
      await emitRunAudit(run, "pipeline.run_completed", "success", { runId, finalStatus: "succeeded" });
      // Phase 396: fire pipeline.run_completed webhook. Best-effort —
      // a webhook outage never blocks the pipeline's terminal write.
      try {
        await dispatchWebhookEvent({
          organizationId: run.organizationId,
          eventKind: "pipeline.run_completed",
          data: {
            runId,
            pipelineId: run.pipelineId,
            correlationId: run.correlationId,
            triggeredBy: run.triggeredBy,
            startedAt: run.startedAt.toISOString(),
            completedAt: new Date().toISOString(),
            stageCount: run.stages.length,
          },
          correlationId: run.correlationId,
        });
      } catch { /* best-effort */ }
      return;
    }
    if (plan.kind === "failed") {
      const errorSummary = `Stage ordering=${plan.failedOrdering} failed.`;
      await prisma.pipelineRun.update({
        where: { id: runId },
        data: {
          status: "failed",
          completedAt: new Date(),
          errorSummary,
        },
      });
      await emitRunAudit(run, "pipeline.run_failed", "failure", { runId, failedOrdering: plan.failedOrdering });
      try {
        await dispatchWebhookEvent({
          organizationId: run.organizationId,
          eventKind: "pipeline.run_failed",
          data: {
            runId,
            pipelineId: run.pipelineId,
            correlationId: run.correlationId,
            triggeredBy: run.triggeredBy,
            startedAt: run.startedAt.toISOString(),
            completedAt: new Date().toISOString(),
            failedOrdering: plan.failedOrdering,
            errorSummary,
          },
          correlationId: run.correlationId,
        });
      } catch { /* best-effort */ }
      return;
    }
    if (plan.kind === "await_approval") {
      const stage = run.stages.find((s) => s.ordering === plan.ordering);
      if (!stage) return;

      // Idempotent: if the stage already has an approval, just stop.
      if (stage.status === "awaiting_approval" && stage.approvalRequestId) {
        return;
      }

      if (run.pipelineId === "ai_coding" && stage.stageId === "code_gate") {
        // Capture and store the exact artifact plus approval in one transaction.
        // Never strand an awaiting_approval row before its bound snapshot exists.
        if (stage.status !== "queued") return;
        try {
          await mintPipelineStageApproval({organizationId:run.organizationId,pipelineId:run.pipelineId,runId:run.id,stageRunId:stage.id,stageId:stage.stageId,stageName:"PR approval",requestedBy:run.triggeredBy,correlationId:run.correlationId});
          return;
        } catch {
          const refused = await prisma.pipelineStageRun.updateMany({where:{id:stage.id,runId:run.id,status:"queued",approvalRequestId:null},data:{status:"failed",completedAt:new Date(),errorMessage:"The exact coding artifact and its validation could not be verified. No repository write was authorized."}});
          if (refused.count !== 1) return;
          await emitStageAudit(run,stage,"pipeline.stage_failed","failure",{error:"coding_artifact_approval_unavailable"});
          continue;
        }
      }

      // Atomic CAS into awaiting_approval so concurrent advances don't
      // double-mint snapshots.
      const claim = await prisma.pipelineStageRun.updateMany({
        where: { id: stage.id, status: "queued", approvalRequestId: null },
        data: { status: "awaiting_approval", startedAt: new Date() },
      });
      if (claim.count === 0) {
        // Another caller already minted; nothing to do.
        return;
      }

      const def = findPipelineDefinition(run.pipelineId);
      const stageDef = def?.stages.find((s) => s.id === stage.stageId);
      const stageName = stageDef?.name ?? stage.stageId;

      const minted = await mintPipelineStageApproval({
        organizationId: run.organizationId,
        pipelineId: run.pipelineId,
        runId: run.id,
        stageRunId: stage.id,
        stageId: stage.stageId,
        stageName,
        requestedBy: run.triggeredBy,
        correlationId: run.correlationId,
      });

      await prisma.pipelineStageRun.update({
        where: { id: stage.id },
        data: { approvalRequestId: minted.approvalRequestId },
      });
      return;
    }
    if (plan.kind === "in_flight") {
      // Defensive — synchronous executors should never leave a stage in
      // "running" between steps. Stop to avoid double-execution.
      return;
    }
    if (plan.kind === "empty") return;

    // plan.kind === "run" → execute the stage.
    const stage = run.stages.find((s) => s.ordering === plan.ordering);
    if (!stage) return;

    // Atomic CAS: claim the stage by moving queued → running.
    let codingClaim:CodingStageClaim|null=null;
    let codingRunClaim:CodingRunClaim|null=null;
    let claim:{count:number};
    if(run.pipelineId==='ai_coding'&&stage.stageKind==='code_pr_open'){
      try{codingClaim=await claimCodingStage(prisma,run.organizationId,run.id,stage.id)}catch(error){if(error instanceof Error&&error.message==='coding_outbound_issuer_unavailable')return;throw error}
      claim={count:codingClaim?1:0};
    }else if(run.pipelineId==='ai_coding'&&stage.stageKind==='code_propose'){
      codingRunClaim=await claimCodingRunStage(prisma,run.organizationId,run.id,stage.id);claim={count:codingRunClaim?1:0};
    }else claim = await prisma.pipelineStageRun.updateMany({
      where: { id: stage.id, status: "queued" },
      data: { status: "running", startedAt: new Date() },
    });
    if (claim.count === 0) {
      // Another caller already claimed this stage; stop.
      return;
    }

    const executor = getStageExecutor(stage.stageKind as never);
    if (!executor) {
      await prisma.pipelineStageRun.update({
        where: { id: stage.id },
        data: {
          status: "failed",
          completedAt: new Date(),
          errorMessage: `No executor registered for stageKind=${stage.stageKind}.`,
        },
      });
      await emitStageAudit(run, stage, "pipeline.stage_failed", "failure", {
        error: "no_executor_registered",
      });
      continue;
    }

    // Missing cost evidence or an unreadable workspace cap cannot authorize
    // another stage. A verified absent override still uses the platform default.
    let spentCents: number;
    let orgConfig: Awaited<ReturnType<typeof loadBudgetConfig>>;
    try {
      const spentBefore = await prisma.pipelineStageRun.aggregate({
        where: { runId: run.id },
        _sum: { costCents: true },
      });
      spentCents = run.pipelineId === "ai_coding" ? await readCodingRunExposure(prisma,run.organizationId,run.id,stage.id) : spentBefore._sum.costCents ?? 0;
      if (!Number.isSafeInteger(spentCents) || spentCents < 0) throw new Error("invalid_run_cost");
      orgConfig = await loadBudgetConfig(run.organizationId, { failClosedOnReadError: true });
    } catch {
      const message = "Run cost budget could not be verified. No stage execution was started.";
      await prisma.pipelineStageRun.update({
        where: { id: stage.id },
        data: { status: "failed", completedAt: new Date(), errorMessage: message,
          outputDetail: { budgetUnavailable: true } },
      });
      await emitStageAudit(run, stage, "pipeline.stage_failed", "failure", {
        error: message, budgetUnavailable: true,
      });
      continue;
    }
    const capResolution = resolveRunBudgetCap({
      pipelineId: run.pipelineId,
      runMetadata: (run.metadata && typeof run.metadata === "object" ? run.metadata as Record<string, unknown> : {}),
      orgConfig,
    });
    const budget = assertRunCostBudget({
      spentCents,
      maxCents: capResolution.maxCents,
    });
    if (!budget.allowed) {
      // Mark THIS stage row as failed with the budget reason; emit a
      // pipeline.stage_failed audit. The outer planNextStage loop will
      // see the failure and transition the run to status=failed on the
      // next iteration. Source of the cap is recorded for debugging.
      await prisma.pipelineStageRun.update({
        where: { id: stage.id },
        data: {
          status: "failed",
          completedAt: new Date(),
          errorMessage: budget.message,
          outputDetail: {
            budgetHalt: budget,
            capSource: capResolution.source,
          } as unknown as object,
        },
      });
      await emitStageAudit(run, stage, "pipeline.stage_failed", "failure", {
        error: budget.message,
        budgetHalt: true,
        capSource: capResolution.source,
      });
      try {
        await dispatchWebhookEvent({
          organizationId: run.organizationId,
          eventKind: "pipeline.stage_failed",
          data: {
            runId: run.id,
            stageRunId: stage.id,
            stageKind: stage.stageKind,
            ordering: stage.ordering,
            reason: "budget_exceeded",
            spentCents: budget.spentCents,
            maxCents: budget.maxCents,
            capSource: capResolution.source,
          },
          correlationId: run.correlationId,
        });
      } catch { /* best-effort */ }
      continue;
    }

    await emitStageAudit(run, stage, "pipeline.stage_started", "success", {});

    let result: Awaited<ReturnType<typeof executor>>;
    const stageStart = Date.now();
    try {
      result = await executor({
        ...(codingClaim?{codingClaim}:{}),
        ...(codingRunClaim?{codingRunClaim}:{}),
        organizationId: run.organizationId,
        runId: run.id,
        stageRunId: stage.id,
        pipelineId: run.pipelineId,
        stageId: stage.stageId,
        stageKind: stage.stageKind as never,
        correlationId: run.correlationId,
        triggeredBy: run.triggeredBy,
        runMetadata: (run.metadata && typeof run.metadata === "object" ? run.metadata as Record<string, unknown> : {}),
      });
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : "unknown executor error" };
    }
    const latencyMs = Date.now() - stageStart;
    const telemetry = extractStageTelemetry(result.detail, latencyMs);

    const persistStage = async (args:{where:{id:string};data:Prisma.PipelineStageRunUpdateInput}) => {
      const saved = run.pipelineId === "ai_coding" && stage.stageKind === "code_propose"
        ? await persistCodingStageResult(prisma,run.organizationId,run.id,stage.id,args.data)
        : await prisma.pipelineStageRun.update(args);
      telemetry.costCents=saved.costCents;return saved;
    };
    if (result.ok) {
      await persistStage({
        where: { id: stage.id },
        data: {
          status: "succeeded",
          completedAt: new Date(),
          outputSummary: result.summary,
          outputDetail: (result.detail ?? {}) as object,
          costCents: telemetry.costCents,
          tokensInput: telemetry.tokensInput,
          tokensOutput: telemetry.tokensOutput,
          latencyMs: telemetry.latencyMs,
        },
      });
      await emitStageAudit(run, stage, "pipeline.stage_completed", "success", {
        summary: result.summary,
        telemetry,
      });
    } else {
      await persistStage({
        where: { id: stage.id },
        data: {
          status: "failed",
          completedAt: new Date(),
          errorMessage: result.error,
          outputDetail: (result.detail ?? {}) as object,
          costCents: telemetry.costCents,
          tokensInput: telemetry.tokensInput,
          tokensOutput: telemetry.tokensOutput,
          latencyMs: telemetry.latencyMs,
        },
      });
      await emitStageAudit(run, stage, "pipeline.stage_failed", "failure", {
        error: result.error,
        telemetry,
      });
    }
  }
}


/**
 * A stage still "running" this long after it started was cut off when its
 * request ended (function limit, crash, deploy). Stages run inside the request
 * that advances the run, so nothing will ever finish it.
 */
export const ABANDONED_STAGE_MS = 15 * 60 * 1000;

/**
 * Fail stages abandoned mid-run so their runs end as "failed" instead of
 * showing "running" forever. The stage is never re-run: an executor may have
 * done part of its work, so running it again could repeat a side effect.
 * AI coding runs are left out; they have their own claims and reservations.
 */
export async function failAbandonedPipelineStages(now: Date = new Date(), limit = 50): Promise<{ failed: number }> {
  const cutoff = new Date(now.getTime() - ABANDONED_STAGE_MS);
  const stuck = await prisma.pipelineStageRun.findMany({
    where: { status: "running", startedAt: { lt: cutoff }, run: { pipelineId: { not: "ai_coding" } } },
    select: { id: true, stageId: true, stageKind: true, ordering: true, run: { select: { id: true, organizationId: true, pipelineId: true, correlationId: true, triggeredBy: true } } },
    orderBy: { startedAt: "asc" },
    take: limit,
  });
  let failed = 0;
  for (const stage of stuck) {
    const { count } = await prisma.pipelineStageRun.updateMany({
      where: { id: stage.id, status: "running", startedAt: { lt: cutoff } },
      data: {
        status: "failed",
        completedAt: now,
        errorMessage: "This step stopped responding before it finished. It was not retried, so nothing runs twice. Start the pipeline again to retry.",
      },
    });
    if (count !== 1) continue;
    failed++;
    await emitStageAudit(stage.run, stage, "pipeline.stage_failed", "failure", { error: "stage_abandoned" });
    try { await advancePipelineRun(stage.run.id); } catch { /* the next sweep or the next decision advances it */ }
  }
  return { failed };
}

type RunRow = { id: string; organizationId: string; pipelineId: string; correlationId: string; triggeredBy: string };
type StageRow = { id: string; stageId: string; stageKind: string; ordering: number };

async function emitRunAudit(
  run: RunRow,
  action: "pipeline.run_completed" | "pipeline.run_failed",
  outcome: "success" | "failure",
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    await recordAudit({
      organizationId: idFactory.organization(run.organizationId),
      actorUserId: idFactory.user(run.triggeredBy),
      actorKind: "user",
      action,
      outcome,
      entityRef: `pipeline_run:${run.id}`,
      correlationId: idFactory.correlation(run.correlationId),
      source: "live",
      detail: { pipelineId: run.pipelineId, ...detail },
    });
  } catch { /* best-effort */ }
}

async function emitStageAudit(
  run: RunRow,
  stage: StageRow,
  action: "pipeline.stage_started" | "pipeline.stage_completed" | "pipeline.stage_failed",
  outcome: "success" | "failure",
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    await recordAudit({
      organizationId: idFactory.organization(run.organizationId),
      actorUserId: idFactory.user(run.triggeredBy),
      actorKind: "user",
      action,
      outcome,
      entityRef: `pipeline_stage_run:${stage.id}`,
      correlationId: idFactory.correlation(run.correlationId),
      source: "live",
      detail: {
        pipelineId: run.pipelineId,
        runId: run.id,
        stageId: stage.stageId,
        stageKind: stage.stageKind,
        ordering: stage.ordering,
        ...detail,
      },
    });
  } catch { /* best-effort */ }
}
