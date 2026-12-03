/**
 * Live rollouts and the manual controls people give them (pause, resume, promote early, abort).
 *
 * The deploy workflow asks V19 what to do at every step (`/api/v1/deployments/{id}/rollout`); a control
 * recorded here is read on that next step, so it takes effect within about a minute. Shared by the
 * cockpit's Services page and the desktop app. Owners and admins only; every control is audited.
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { rolloutPolicyFromTags, rolloutProgressFrom, type ManualControl, type RolloutProgress, type StoredRolloutEvent } from "@/lib/releaseops/progressiveRollout";

const ROLLOUT_TAGS = ["rollout:canary", "rollout:blue-green"];
const RUNNING = ["reserved", "queued", "in_progress", "tracking_unavailable"];
const EVENT_SELECT = { kind: true, action: true, weight: true, stepIndex: true, reason: true, createdAt: true } as const;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = {
  environment: { findMany(args: any): Promise<Array<{ id: string; name: string; slug: string; tags: string[] }>>; findFirst(args: any): Promise<{ tags: string[]; name: string } | null> };
  deploymentExecution: { findMany(args: any): Promise<Array<{ id: string; environmentId: string; repositoryFullName: string; sourceRef: string | null; sourceCommitSha: string | null; status: string; createdAt: Date }>>; findFirst(args: any): Promise<{ id: string; environmentId: string; status: string; repositoryFullName: string } | null> };
  deploymentRolloutEvent: { findMany(args: any): Promise<Array<StoredRolloutEvent & { executionId?: string }>>; create(args: any): Promise<unknown> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface ActiveRollout {
  executionId: string;
  environment: { id: string; name: string; slug: string };
  repositoryFullName: string;
  sourceRef: string | null;
  sourceCommitSha: string | null;
  startedAt: string;
  strategy: "canary" | "blue_green" | null;
  steps: number[];
  policyError: string | null;
  progress: RolloutProgress;
  /** Traffic % on the new version now, from the latest decision. */
  weight: number;
  lastReason: string | null;
  manual: ManualControl | null;
}

/** Deployments still running in environments that use a native rollout, newest first. */
export async function listActiveRollouts(db: Db, organizationId: string): Promise<ActiveRollout[]> {
  const environments = await db.environment.findMany({ where: { organizationId, tags: { hasSome: ROLLOUT_TAGS } }, select: { id: true, name: true, slug: true, tags: true }, take: 100 });
  if (environments.length === 0) return [];
  const executions = await db.deploymentExecution.findMany({ where: { organizationId, environmentId: { in: environments.map((e) => e.id) }, status: { in: RUNNING } }, orderBy: { createdAt: "desc" }, take: 25, select: { id: true, environmentId: true, repositoryFullName: true, sourceRef: true, sourceCommitSha: true, status: true, createdAt: true } });
  if (executions.length === 0) return [];
  const events = await db.deploymentRolloutEvent.findMany({ where: { organizationId, executionId: { in: executions.map((e) => e.id) } }, orderBy: { createdAt: "asc" }, take: 2000, select: { ...EVENT_SELECT, executionId: true } });
  const envById = new Map(environments.map((e) => [e.id, e]));
  return executions.map((x) => {
    const env = envById.get(x.environmentId)!;
    const policy = rolloutPolicyFromTags(env.tags);
    const mine = events.filter((e) => e.executionId === x.id);
    const progress = rolloutProgressFrom(mine);
    const lastDecision = mine.filter((e) => e.kind === "decision").pop();
    const lastManual = mine.filter((e) => e.kind === "manual").pop();
    return {
      executionId: x.id,
      environment: { id: env.id, name: env.name, slug: env.slug },
      repositoryFullName: x.repositoryFullName,
      sourceRef: x.sourceRef,
      sourceCommitSha: x.sourceCommitSha,
      startedAt: x.createdAt.toISOString(),
      strategy: policy.ok && policy.policy ? policy.policy.strategy : null,
      steps: policy.ok && policy.policy ? policy.policy.steps : [],
      policyError: policy.ok ? null : policy.error,
      progress,
      weight: lastDecision?.weight ?? 0,
      lastReason: lastDecision?.reason ?? null,
      manual: (lastManual?.action as ManualControl | undefined) ?? null,
    };
  });
}

export type RolloutControlResult = { ok: true; control: ManualControl } | { ok: false; error: "deployment_execution_not_found" | "rollout_not_configured" | "deployment_finished" | "rollout_finished" };

const VERB: Record<ManualControl, string> = { pause: "Paused", resume: "Resumed", promote: "Promoted early", abort: "Aborted" };

/** Records a person's control for the workflow's next step and audits it. */
export async function applyRolloutControl(db: Db, input: { organizationId: string; executionId: string; control: ManualControl; actorUserId: string; reason?: string }): Promise<RolloutControlResult> {
  const { organizationId, executionId, control, actorUserId } = input;
  const execution = await db.deploymentExecution.findFirst({ where: { id: executionId, organizationId }, select: { id: true, environmentId: true, status: true, repositoryFullName: true } });
  if (!execution) return { ok: false, error: "deployment_execution_not_found" };
  const env = await db.environment.findFirst({ where: { id: execution.environmentId, organizationId }, select: { tags: true, name: true } });
  const policy = rolloutPolicyFromTags(env?.tags ?? []);
  if (!policy.ok || !policy.policy) return { ok: false, error: "rollout_not_configured" };
  if (!RUNNING.includes(execution.status)) return { ok: false, error: "deployment_finished" };
  const events = await db.deploymentRolloutEvent.findMany({ where: { organizationId, executionId }, orderBy: { createdAt: "asc" }, take: 500, select: EVENT_SELECT });
  if (rolloutProgressFrom(events).phase === "finished") return { ok: false, error: "rollout_finished" };
  const reason = (input.reason ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 300);
  const summary = `${VERB[control]} the rollout of ${execution.repositoryFullName} to ${env?.name ?? "its environment"}${reason ? `: ${reason}` : ""}`;
  await db.deploymentRolloutEvent.create({ data: { organizationId, executionId, kind: "manual", action: control, weight: 0, stepIndex: -1, reason: summary, actorUserId } });
  try {
    await appendAuditEvent(db as unknown as AuditEventRepo, { organizationId, kind: "deployment.rollout_control", subjectKind: "deployment_execution", subjectId: executionId, summary: summary.slice(0, 500), actorUserId, detailJson: { control, strategy: policy.policy.strategy, repositoryFullName: execution.repositoryFullName } });
  } catch { /* best-effort */ }
  return { ok: true, control };
}
