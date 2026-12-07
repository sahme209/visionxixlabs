import type { DeploymentExecution } from "../lib/desktopClient";
import { StatusIconChip, runResultTone, type StatusShape, type StatusTone } from "./StatusBadge";
import { runStateLabel } from "../lib/releaseLabels";

type TimedExecution = Pick<DeploymentExecution, "status" | "conclusion" | "rollbackStatus" | "evidence"> & Partial<Pick<DeploymentExecution, "workflowRunId" | "lastObservedAt" | "createdAt" | "completedAt">>;

function validTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Elapsed time between two recorded timestamps; never a live clock. */
export function formatRunElapsed(from: Date, to: Date): string | null {
  const seconds = Math.round((to.getTime() - from.getTime()) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

/** Recorded run timing: dispatch, last observation and completion, each only when saved. */
export function DeploymentRunTiming({ execution }: { execution: TimedExecution }) {
  const dispatched = validTime(execution.createdAt);
  if (!dispatched) return null;
  const observed = validTime(execution.lastObservedAt);
  const completed = validTime(execution.completedAt);
  const result = runResultTone(execution.status, execution.conclusion);
  const steps: Array<{ label: string; at: Date | null; tone: StatusTone; shape: StatusShape; pending: string }> = [
    { label: "Dispatched", at: dispatched, tone: "blue", shape: "dot", pending: "" },
    { label: "Last observed", at: observed, tone: observed ? "blue" : "neutral", shape: "dot", pending: "Not yet observed" },
    { label: "Completed", at: completed, tone: completed ? result.tone : "neutral", shape: completed ? result.shape : "dot", pending: "Not completed" },
  ];
  const end = completed ?? observed;
  const total = end ? end.getTime() - dispatched.getTime() : 0;
  const firstShare = observed && total > 0 ? Math.min(1, Math.max(0, (observed.getTime() - dispatched.getTime()) / total)) : completed ? 0 : 1;
  const running = !completed && result.tone === "blue";
  return (
    <div className="deployment-run-timing-wrap">
    {total > 0 && <div className="deployment-run-gantt" aria-hidden="true" data-running={running ? "true" : undefined}>
      <span className="deployment-run-gantt-segment" data-tone="blue" style={{flexGrow: firstShare}}/>
      {completed && firstShare < 1 && <span className="deployment-run-gantt-segment" data-tone={result.tone} style={{flexGrow: 1 - firstShare}}/>}
    </div>}
    <ol className="deployment-run-timing" aria-label="Recorded run timing">
      {steps.map((step) => {
        const elapsed = step.at && step.at !== dispatched ? formatRunElapsed(dispatched, step.at) : null;
        return (
          <li key={step.label} data-tone={step.tone} data-recorded={step.at ? "true" : "false"}>
            <StatusIconChip tone={step.tone} shape={step.shape} size={11} />
            <span className="deployment-run-timing-label">{step.label}</span>
            <span className="deployment-run-timing-value">{step.at ? step.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : step.pending}{elapsed ? ` · +${elapsed}` : ""}</span>
          </li>
        );
      })}
    </ol>
    </div>
  );
}

/** What was asked of the provider; null when the run didn't record it (older runs), so nothing is shown. */
function requestedOperationText(evidence: TimedExecution["evidence"]): string | null {
  const digest = evidence?.requestedArtifactDigest ? ` of ${evidence.requestedArtifactDigest.slice(0, 19)}…` : "";
  if (evidence?.requestedOperation === "service_restart") return "Requested: ECS service restart (no new build)";
  if (evidence?.requestedOperation === "image_deploy") return `Requested: ECS image deploy${digest}`;
  if (evidence?.requestedOperation === "workflow_deploy") return `Requested: your deploy workflow${digest}`;
  return null;
}

/** A rollback step's conclusion can't prove what is live afterwards, so say what is known in plain words. */
function rollbackText(status: string, runCompleted: boolean): string {
  if (status === "not_started") return "Rollback step: didn't run.";
  // While the workflow is still queued or running, "unknown" only means GitHub hasn't reported it yet.
  if (status === "unknown" && !runCompleted) return "Rollback step: not reported yet.";
  if (status === "in_progress") return "Rollback step: running.";
  if (status === "unknown") return "Rollback step: ran. V19 can't confirm what is live after it, so check the environment.";
  return `Rollback step: reported ${runStateLabel(status).toLowerCase()}. V19 can't confirm what is live after it, so check the environment.`;
}

/** Workflow observations are never artifact, application-health or recovery proof. */
export function DeploymentWorkflowEvidence({ execution }: { execution: TimedExecution }) {
  const observed = validTime(execution.lastObservedAt);
  const observation = observed ? observed.toLocaleString() : "Not yet recorded";
  return (
    <div className="mt-2 space-y-1 text-[12px] text-zinc-500">
      <DeploymentRunTiming execution={execution} />
      {(() => { const requested = requestedOperationText(execution.evidence); return requested ? <p>{requested}</p> : null; })()}
      {execution.evidence?.requestedArtifactSignatureVerified && <p className="text-emerald-300/80">Build signature verified by V19 before dispatch (Sigstore, bound to this commit).</p>}
      <p>Workflow run: {execution.workflowRunId || "Not yet identified"}</p>
      <p>Last observed: {observation} · saved observation, not a live check</p>
      <p className="flex items-center gap-1.5">{(() => { const t = runResultTone(execution.status, execution.conclusion); return <StatusIconChip tone={t.tone} shape={t.shape} size={11}/>; })()}GitHub workflow: {runStateLabel(execution.status, execution.conclusion)}</p>
      <p>{rollbackText(execution.rollbackStatus, execution.status === "completed")}</p>
      <p>V19 records what GitHub reports about the run. It doesn&apos;t independently check the running application.</p>
    </div>
  );
}
