import { prisma } from "@/lib/db";
import { listActiveRollouts } from "@/lib/releaseops/rolloutControls";

const RESULT: Record<string, string> = {
  pause: "Paused. Traffic stays where it is at the workflow's next step, within about a minute. A failing metric still rolls back.",
  resume: "Resumed. V19 goes back to deciding each step from the metrics.",
  promote: "Promoted early. The workflow sends all traffic to the new version at its next step.",
  abort: "Aborted. The workflow sends all traffic back to the running version at its next step.",
  deployment_finished: "That deployment has finished, so there is nothing to control.",
  rollout_finished: "That rollout already promoted or rolled back.",
  rollout_not_configured: "That environment doesn't use a native rollout any more.",
  deployment_execution_not_found: "That deployment no longer exists.",
  invalid: "Choose a rollout and a control.",
  unavailable: "The control could not be saved right now. Nothing was changed.",
};

export async function RolloutsSection({ organizationId, canManage, result }: { organizationId: string; canManage: boolean; result: string | null }) {
  const rows = await listActiveRollouts(prisma as never, organizationId).catch(() => null);
  const message = result ? RESULT[result] ?? null : null;
  return (
    <section id="rollouts" aria-labelledby="rollouts-heading" className="mt-8 rounded-xl border border-white/8 p-4">
      <h2 id="rollouts-heading" className="text-base font-medium">Live rollouts</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Canary and blue-green deployments V19 is steering.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Tag an environment <span className="font-mono text-xs">rollout:canary</span> or <span className="font-mono text-xs">rollout:blue-green</span> and deploy it with the &ldquo;Canary driven by V19&rdquo; template: the workflow reports error counts each minute and V19 decides whether to hold, shift more traffic, promote or roll back. Without enough traffic or metrics, V19 holds and then rolls back rather than promote blind.</p></details>
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}</p>}
      {rows === null ? <p role="status" className="cockpit-unread mt-3">Rollouts could not be read.</p> : rows.length === 0 ? <p className="cockpit-empty-line mt-3">No rollouts are running.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {rows.map((r) => {
            const finished = r.progress.phase === "finished";
            return (
              <li key={r.executionId} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
                <div>
                  <span className="font-mono text-xs text-zinc-100">{r.repositoryFullName}{r.sourceCommitSha ? `@${r.sourceCommitSha.slice(0, 7)}` : ""}</span>
                  <span className="ml-2 text-xs text-zinc-400">to {r.environment.name} · {r.strategy === "blue_green" ? "blue-green" : "canary"} · {r.weight}% on the new version{r.manual === "pause" ? " · paused" : ""}</span>
                  {r.policyError && <span className="block text-xs text-amber-300">{r.policyError}</span>}
                  <span className="block text-xs text-zinc-300">{finished ? (r.progress.phase === "finished" && r.progress.decision.action === "promote" ? "Promoted" : "Rolled back") : r.progress.phase === "not_started" ? "Waiting for the workflow's first report." : r.lastReason}</span>
                  {r.steps.length > 0 && <span className="block text-xs text-zinc-500">Steps: {r.steps.join("% → ")}%</span>}
                </div>
                {canManage && !finished && (
                  <form method="post" action="/api/control/services/rollouts" className="flex flex-wrap gap-2">
                    <input type="hidden" name="executionId" value={r.executionId} />
                    {r.manual === "pause"
                      ? <button type="submit" name="control" value="resume" className="cockpit-btn cockpit-btn-sm">Resume</button>
                      : <button type="submit" name="control" value="pause" className="cockpit-btn cockpit-btn-sm">Pause</button>}
                    <button type="submit" name="control" value="promote" className="cockpit-btn cockpit-btn-sm">Promote now</button>
                    <button type="submit" name="control" value="abort" className="cockpit-btn cockpit-btn-sm cockpit-btn-danger">Abort and roll back</button>
                  </form>)}
              </li>);
          })}
        </ul>)}
    </section>
  );
}
