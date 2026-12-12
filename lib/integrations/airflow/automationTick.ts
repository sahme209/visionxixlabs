import "server-only";

import { prisma } from "@/lib/db";
import { loadAirflowClient } from "./connection";
import { latestDependenciesReady } from "./dependencyReadiness";
import { nextCronOccurrence } from "./schedule";
import { scheduledDagRunId } from "./scheduledRunId";
import { executeAirflowAutomation } from "./automationExecutor";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { getWorkflowRun } from "@/lib/connectors/github/githubWriteClient";
import { boundCommitTime } from "@/lib/releaseops/commitLeadTime";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { captureRestartTarget } from "@/lib/axiom/agentRuntime/restartTargetReview";
import { buildRestartReview } from "./restartReview";
import { insertRestartReview, restartReviewReadiness } from "./restartReviewStore";

const TERMINAL_STATES = new Set(["success", "failed"]);
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
/** Stop starting new workspaces after this long, inside the route's 300 s limit; the rest run next hour. */
export const AIRFLOW_TICK_BUDGET_MS = 240_000;
/** Deployments started by an automation are followed for this long after it succeeded, newest first. */
export const AIRFLOW_RECONCILE_WINDOW_DAYS = 14;
export const AIRFLOW_RECONCILE_MAX = 100;

function shuffled<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export async function runAirflowAutomationTick(now = new Date(), clock: () => number = Date.now): Promise<{ organizations: number; rules: number; proposals: number; actions: number; errors: number; deferred: number }> {
  // Random order, so a run cut short by the time budget does not always leave the same workspaces for later.
  const organizations = shuffled(await prisma.airflowAutomation.groupBy({ by: ["organizationId"], where: { enabled: true } }));
  const totals = { organizations: organizations.length, rules: 0, proposals: 0, actions: 0, errors: 0, deferred: 0 };
  const startedAt = clock();
  const recordOutcome = (result: Awaited<ReturnType<typeof executeAirflowAutomation>>) => {
    if (result.ok) totals.actions += 1;
    else if (result.error !== "airflow_execution_not_actionable" && result.error !== "airflow_automation_disabled") totals.errors += 1;
  };
  for (const group of organizations) {
    if (clock() - startedAt > AIRFLOW_TICK_BUDGET_MS) { totals.deferred += 1; continue; }
    try {
      const { client, connectionId, baseUrl, connectionUpdatedAt } = await loadAirflowClient(group.organizationId);
      const rules = await prisma.airflowAutomation.findMany({ where: { organizationId: group.organizationId, enabled: true }, orderBy: { createdAt: "asc" } });
      totals.rules += rules.length;
      for (const rule of rules) {
        try {
          // A saved rule is scoped to its enrolled connection, not whichever
          // connection is currently active for the organization. Check before
          // scheduling, which precedes the executor's independent authority gate.
          if (rule.connectionId !== connectionId) { totals.errors += 1; continue; }
          if (rule.triggerMode === "schedule" && rule.scheduleCron && (!rule.nextScheduledAt || rule.nextScheduledAt <= now)) {
            if (!validDate(rule.updatedAt) || !validDate(connectionUpdatedAt) || (rule.nextScheduledAt !== null && !validDate(rule.nextScheduledAt))) {
              totals.errors += 1; continue;
            }
            // Loading credentials and listing rules are separate reads. Refuse
            // a rule paused/edited or a credential revoked/reconnected while
            // those reads were in flight, before sending a scheduled write.
            const ruleBinding = {
              id: rule.id, organizationId: group.organizationId, enabled: true,
              connectionId, updatedAt: rule.updatedAt, nextScheduledAt: rule.nextScheduledAt,
            };
            const beforeWrite=async(signal:AbortSignal)=>{
              signal.throwIfAborted();
              const currentRule=await prisma.airflowAutomation.findFirst({where:ruleBinding,select:{id:true}});
              if(!currentRule||currentRule.id!==rule.id)throw Error('airflow_automation_changed');
              const currentConnection=await prisma.tenantIntegrationConnection.findFirst({where:{id:connectionId,organizationId:group.organizationId,provider:'airflow',status:'active',updatedAt:connectionUpdatedAt},select:{id:true}});
              if(!currentConnection||currentConnection.id!==connectionId)throw Error('airflow_connection_changed');signal.throwIfAborted();
            };
            const mutationSignal=AbortSignal.timeout(25000);
            await beforeWrite(mutationSignal);
            const writer=await loadAirflowClient(group.organizationId,{beforeWrite,signal:mutationSignal});
            if(writer.connectionId!==connectionId||writer.connectionUpdatedAt.getTime()!==connectionUpdatedAt.getTime())throw Error('airflow_connection_changed');
            const runId = scheduledDagRunId({ organizationId: group.organizationId, automationId: rule.id, dagId: rule.dagId, scheduledAt: rule.nextScheduledAt ?? rule.createdAt });
            const triggered = await writer.client.triggerDag(rule.dagId, { axiom_automation_id: rule.id }, runId);
            await persistRun(group.organizationId, connectionId, triggered);
            const advanced = await prisma.airflowAutomation.updateMany({ where: ruleBinding, data: { nextScheduledAt: nextCronOccurrence(rule.scheduleCron, now), lastEvaluatedAt: now } });
            // The provider may already have accepted this deterministic run.
            // Preserve its receipt, but never overwrite a concurrent edit.
            if (advanced.count !== 1) { totals.errors += 1; continue; }
          }
          const runs = await client.listDagRuns(rule.dagId, 50);
          for (const run of runs) await persistRun(group.organizationId, connectionId, run);
          const candidates = runs.filter((run) => {
            // Airflow 3 manual runs commonly have no logical date. Their
            // observed start time must still prove they belong to this rule's
            // lifetime; missing dates cannot authorize historical actions.
            const sourceTime = run.logicalDate ?? run.startedAt;
            const started = sourceTime ? Date.parse(sourceTime) : NaN;
            return TERMINAL_STATES.has(run.state) && Number.isFinite(started)
              && started >= rule.createdAt.getTime()
              && (rule.requiredDagState === "any" || rule.requiredDagState === run.state);
          });
          for (const run of candidates) {
            const dependenciesReady = await latestDependenciesReady(client, rule.dependencyDagIds, run.logicalDate);
            if (!dependenciesReady) continue;
            const existing = await prisma.airflowAutomationExecution.findUnique({ where: { automationId_sourceDagRunId: { automationId: rule.id, sourceDagRunId: run.dagRunId } }, select: { id: true } });
            if (existing) continue;
            const status = rule.actionType === "none" ? "queued" : rule.actionType === "deploy" || rule.approvalRequired ? "pending_approval" : "queued";
            const data = { organizationId: group.organizationId, automationId: rule.id, sourceDagId: run.dagId, sourceDagRunId: run.dagRunId, sourceDagState: run.state, status };
            let execution: { id: string };
            try {
              execution = rule.actionType === "deploy" ? await prisma.$transaction(async tx => {
                if (await restartReviewReadiness(tx) !== "ready") throw new Error("airflow_review_storage_unavailable");
                const connection = await tx.tenantIntegrationConnection.findFirst({ where: { id: connectionId, organizationId: group.organizationId, provider: "airflow", status: "active" } });
                const metadata = connection?.scopesJson as { baseUrl?: unknown } | null;
                const target = rule.environmentId ? await captureRestartTarget(tx, group.organizationId, rule.environmentId) : null;
                if (!connection || typeof metadata?.baseUrl !== "string" || !target || metadata.baseUrl !== baseUrl || connection.updatedAt.getTime() !== connectionUpdatedAt.getTime()) throw new Error("airflow_restart_review_unavailable");
                const created = await tx.airflowAutomationExecution.create({ data });
                await insertRestartReview(tx, buildRestartReview(created, rule, { id: connection.id, baseUrl: metadata.baseUrl, updatedAt: connection.updatedAt.toISOString() }, target));
                return created;
              }, { isolationLevel: "Serializable" }) : await prisma.airflowAutomationExecution.create({ data });
            } catch (error) {
              if (error && typeof error === "object" && "code" in error && error.code === "P2002"
                && await prisma.airflowAutomationExecution.findUnique({ where: { automationId_sourceDagRunId: { automationId: rule.id, sourceDagRunId: run.dagRunId } }, select: { id: true } })) continue;
              throw error;
            }
            totals.proposals += 1;
            await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: group.organizationId, kind: "airflow.action.proposed", subjectKind: "automation", subjectId: execution.id, summary: `Airflow automation ${rule.name} proposed ${rule.actionType.replaceAll("_", " ")} after ${run.dagId}`, actorUserId: null, detailJson: { dagId: run.dagId, dagRunId: run.dagRunId, actionType: rule.actionType, approvalRequired: rule.approvalRequired } });
            await dispatchWebhookEvent({ organizationId: group.organizationId, eventKind: "airflow.action_proposed", data: { automationId: rule.id, automationName: rule.name, executionId: execution.id, dagId: run.dagId, dagRunId: run.dagRunId, actionType: rule.actionType, approvalRequired: rule.approvalRequired }, fireImmediately: true }).catch(() => undefined);
            if (rule.actionType === "none" || (rule.actionType !== "deploy" && !rule.approvalRequired)) recordOutcome(await executeAirflowAutomation(execution.id));
          }
          await prisma.airflowAutomation.update({ where: { id: rule.id }, data: { lastEvaluatedAt: now } });
        } catch { totals.errors += 1; }
      }
      const retries = await prisma.airflowAutomationExecution.findMany({ where: { organizationId: group.organizationId, status: "failed", nextRetryAt: { lte: now }, automation: { enabled: true } }, select: { id: true, decidedByUserId: true } });
      // One retry throwing must not skip the other retries or the deployment follow-up.
      for (const retry of retries) {
        try { recordOutcome(await executeAirflowAutomation(retry.id, retry.decidedByUserId ?? undefined)); } catch { totals.errors += 1; }
      }
      totals.errors += await reconcileDeployments(group.organizationId, now);
    } catch { totals.errors += 1; }
  }
  return totals;
}

/** Returns how many linked deployments could not be followed this time. */
async function reconcileDeployments(organizationId: string, now: Date): Promise<number> {
  // Succeeded executions keep their status after the deployment finishes, so without a window this read
  // grew with every automation that ever deployed and re-read finished deployments every hour.
  const linked = await prisma.airflowAutomationExecution.findMany({
    where: { organizationId, deploymentExecutionId: { not: null }, status: "succeeded", completedAt: { gte: new Date(now.getTime() - AIRFLOW_RECONCILE_WINDOW_DAYS * 86_400_000) } },
    orderBy: { completedAt: "desc" }, take: AIRFLOW_RECONCILE_MAX,
    select: { id: true, deploymentExecutionId: true },
  });
  let failed = 0;
  for (const item of linked) {
    try { await reconcileOne(organizationId, item); } catch { failed += 1; }
  }
  return failed;
}

async function reconcileOne(organizationId: string, item: { id: string; deploymentExecutionId: string | null }): Promise<void> {
  const deployment = await prisma.deploymentExecution.findFirst({ where: { id: item.deploymentExecutionId!, organizationId } });
  if (!deployment?.workflowRunId || deployment.status === "completed") {
    if (deployment?.status === "completed") await prisma.airflowAutomationExecution.update({ where: { id: item.id }, data: { rollbackStatus: deployment.rollbackStatus, status: deployment.rollbackStatus === "succeeded" ? "rolled_back" : deployment.conclusion === "success" ? "succeeded" : "failed" } });
    return;
  }
  const repository = parseRepositoryFullName(deployment.repositoryFullName);
  if (!repository) return;
  const token = await resolveTenantScopedToken(organizationId, repository);
  if (!token.ok) return;
  const observed = await getWorkflowRun({ owner: repository.owner, repo: repository.repo, workflowRunId: deployment.workflowRunId, installationToken: token.token });
  if (!observed.ok) return;
  const committedAt = boundCommitTime({ sourceCommitSha: deployment.sourceCommitSha, observedHeadSha: observed.data.headSha, observedHeadCommitAt: observed.data.headCommitAt, runCreatedAt: observed.data.createdAt });
  await prisma.deploymentExecution.update({ where: { id: deployment.id }, data: { status: observed.data.status, conclusion: observed.data.conclusion, rollbackStatus: observed.data.rollback, workflowUrl: observed.data.htmlUrl, lastObservedAt: new Date(), completedAt: observed.data.status === "completed" ? new Date(observed.data.updatedAt) : null, ...(committedAt ? { sourceCommittedAt: committedAt } : {}) } });
  if (observed.data.status === "completed") await prisma.airflowAutomationExecution.update({ where: { id: item.id }, data: { rollbackStatus: observed.data.rollback, status: observed.data.rollback === "succeeded" ? "rolled_back" : observed.data.conclusion === "success" ? "succeeded" : "failed", completedAt: new Date(observed.data.updatedAt) } });
}

async function persistRun(organizationId: string, connectionId: string, run: { dagId: string; dagRunId: string; state: string; logicalDate: string | null; startedAt: string | null; endedAt: string | null }): Promise<void> {
  const date = (value: string | null) => value ? new Date(value) : null;
  await prisma.airflowDagRunSnapshot.upsert({ where: { connectionId_dagId_dagRunId: { connectionId, dagId: run.dagId, dagRunId: run.dagRunId } }, create: { organizationId, connectionId, dagId: run.dagId, dagRunId: run.dagRunId, state: run.state, logicalDate: date(run.logicalDate), startedAt: date(run.startedAt), endedAt: date(run.endedAt) }, update: { state: run.state, logicalDate: date(run.logicalDate), startedAt: date(run.startedAt), endedAt: date(run.endedAt), lastSeenAt: new Date() } });
}
