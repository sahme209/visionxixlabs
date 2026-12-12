import { useState } from "react";
import { desktopClient, type DeploymentExecution } from "../../lib/desktopClient";
import { plainError } from "../../lib/errorMessages";
import { RollbackConfigNote, restoreSummary } from "./RollbackConfigNote";

/**
 * Per-deployment controls shared by the Deployments tab's run list and its Deploy area: cancel a
 * running deployment, retry a failed one, or roll back to an earlier successful one (same commit
 * and artifact). Each asks for confirmation first; the server re-checks every rule.
 */
export const ROLLBACK_MESSAGES: Record<string, string> = {
  deploy_approval_required: "Production needs an approval for this exact commit from someone else first. Request it, then roll back.",
  rollback_target_not_pinned: "This deployment didn't record an exact commit and artifact, so V19 can't redeploy the same bytes.",
  rollback_target_is_current: "This is already what is running.",
  environment_outside_role: "Your role doesn't cover this environment, so you can't roll it back. Ask an owner or admin.",
  role_scope_unavailable: "V19 couldn't read which environments your role covers. Nothing was rolled back; try again in a minute.",
  deployment_already_in_progress: "Another deployment to this environment is still running.",
  workflow_file_missing: "The deploy workflow no longer exists on that branch.",
  deployment_outcome_unknown: "GitHub may have accepted the rollback. Check the workflow run before trying again.",
};

export const RUN_CONTROL_MESSAGES: Record<string, string> = {
  deployment_already_finished: "This deployment already finished.",
  deployment_did_not_fail: "Only a failed deployment can be retried.",
  retry_window_passed: "Retries are for the last 24 hours. Deploy again instead.",
  deployment_freeze_active: "The environment is frozen right now.",
  outside_change_window: "The environment's change window is closed right now.",
  tenant_archived: "This tenant is retired; it takes no new deployments.",
  action_outcome_unknown: "GitHub may have accepted the request. Check the workflow run before trying again.",
};

/** Cancel a running deployment, or retry the failed jobs of a recent failed one. */
export function RunControl({ execution, onDone }: { execution: DeploymentExecution; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string>();
  const running = !!execution.workflowRunId && execution.status !== "completed";
  const retryable = !!execution.workflowRunId && execution.status === "completed" && (execution.conclusion === "failure" || execution.conclusion === "timed_out") && Date.now() - new Date(execution.createdAt).getTime() < 24 * 3_600_000;
  if (!running && !retryable) return null;
  const action = running ? "cancel" : "retry";
  const go = async () => {
    setBusy(true);
    setMessage(undefined);
    const result = action === "cancel" ? await desktopClient.cancelDeployment(execution.id) : await desktopClient.retryDeployment(execution.id);
    setBusy(false);
    setConfirming(false);
    if (result.ok) { setMessage(action === "cancel" ? "Cancelling. GitHub stops the remaining jobs." : "Retrying the failed jobs on the same commit."); onDone(); }
    else setMessage(RUN_CONTROL_MESSAGES[result.error] ?? `Refused: ${plainError(result.error)}`);
  };
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      {confirming ? (
        <span className="flex gap-1.5">
          <button type="button" disabled={busy} onClick={() => void go()} className="btn-secondary btn-sm disabled:opacity-50">
            {busy ? "Working…" : action === "cancel" ? "Stop this deployment" : "Retry failed jobs"}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="px-1.5 py-0.5 text-[12px] text-zinc-400 hover:text-white">Keep</button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="text-[12px] font-medium text-zinc-300 hover:text-white">
          {action === "cancel" ? "Cancel deployment" : "Retry"}
        </button>
      )}
      {message && <p role="status" className="max-w-56 text-[12px] text-zinc-400">{message}</p>}
    </div>
  );
}

export function RollbackControl({ execution, onDone, label = "Roll back to this" }: { execution: DeploymentExecution; onDone: () => void; label?: string }) {
  const [stage, setStage] = useState<"idle" | "confirm" | "running">("idle");
  const [message, setMessage] = useState<string>();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [restore, setRestore] = useState<string[]>([]);
  const run = async () => {
    setStage("running");
    setMessage(undefined);
    const result = await desktopClient.rollbackDeployment({ executionId: execution.id, idempotencyKey });
    setStage("idle");
    if (result.ok) {
      let note = "Rollback started. It runs the same commit and artifact as this deployment.";
      // Secrets and flags the rollback leaves as they are now, put back only when the person ticked them.
      if (restore.length) {
        const r = await desktopClient.rollbackConfigRestore(execution.id, restore);
        note += r.ok ? ` ${restoreSummary(r.data.outcomes)}` : " Asking to restore the ticked secrets and flags failed; do it from Secrets or Flags.";
      }
      setMessage(note);
      onDone();
    } else {
      setMessage(ROLLBACK_MESSAGES[result.error] ?? `Rollback refused: ${plainError(result.error)}`);
    }
  };
  return (
    <div className="flex flex-col items-end gap-1 text-right">
      {stage === "confirm" ? (
        <>
          <RollbackConfigNote executionId={execution.id} onChoice={(c) => setRestore(c.items)} />
          <span className="flex gap-1.5">
            <button type="button" onClick={() => void run()} className="btn-secondary btn-sm">
              Redeploy {execution.sourceCommitSha?.slice(0, 7)}{restore.length ? ` and restore ${restore.length}` : ""}
            </button>
            <button type="button" onClick={() => setStage("idle")} className="px-1.5 py-0.5 text-[12px] text-zinc-400 hover:text-white">Cancel</button>
          </span>
        </>
      ) : (
        <button type="button" disabled={stage === "running"} onClick={() => setStage("confirm")} className="text-[12px] font-medium text-zinc-300 hover:text-white disabled:opacity-50">
          {stage === "running" ? "Rolling back…" : label}
        </button>
      )}
      {message && <p role="status" className="max-w-56 text-[12px] text-zinc-400">{message}</p>}
    </div>
  );
}
