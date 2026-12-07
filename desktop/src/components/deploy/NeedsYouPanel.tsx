import { useEffect, useState } from "react";
import { Activity, CircleAlert, Clock3 } from "lucide-react";
import type { DeploymentExecution, WatchAttention } from "../../lib/desktopClient";
import { openCockpitPage } from "../../lib/cockpitLinks";
import { recentFailedRuns } from "../../lib/needsYouCounts";
import { ExternalLink } from "../Primitives";

function ago(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
}

const ROLLBACK_SAID: Record<string, string> = {
  rollback_started: "Rollback started. It shows in Runs like any deploy.",
  rollback_waiting_approval: "Rollback asked for. It waits for an approval, like any deploy.",
  rollback_refused: "V19 refused the rollback",
  actor_unavailable: "You can't deploy to this environment right now",
  no_release: "No V19 deployment is live for this service yet",
  no_earlier_release: "There is no earlier release to go back to",
  already_rolling_back: "A rollback of this release is already under way",
};

/**
 * One V19 Watch service whose live release looks unhealthy, with the next step in place:
 * roll back to the previous release (two clicks, as you, governed like any deploy) or look closer in Watch.
 */
function WatchRow({ service, now, onRollBack }: { service: WatchAttention; now: number; onRollBack?: (serviceId: string) => Promise<{ ok: true; outcome: string; detail: string | null } | { ok: false; error: string }> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 8_000);
    return () => clearTimeout(timer);
  }, [confirming]);
  const sha = service.previous?.commitSha?.slice(0, 7);
  const outcome = said ? null : service.outcome;
  const underWay = outcome === "rollback_started" ? "Rollback started" : outcome === "rollback_waiting_approval" ? "Rollback waits for an approval" : null;
  const rollBack = async () => {
    if (!onRollBack) return;
    setBusy(true);
    const r = await onRollBack(service.serviceId);
    setBusy(false);
    setConfirming(false);
    if (r.ok) setSaid({ text: `${ROLLBACK_SAID[r.outcome] ?? r.outcome.replace(/_/g, " ")}${r.outcome === "rollback_refused" && r.detail ? `: ${r.detail.replace(/_/g, " ")}` : ""}`, bad: r.outcome === "rollback_refused" || r.outcome === "actor_unavailable" });
    else setSaid({ text: ROLLBACK_SAID[r.error] ?? `Couldn't start the rollback (${r.error.replace(/_/g, " ")})`, bad: true });
  };
  return (
    <li data-tone={service.verdict === "failing" ? "red" : "amber"}>
      <Activity aria-hidden="true" size={16} />
      <div className="studio-needs-you-text">
        <p>{service.service} in {service.environment} is {service.verdict}</p>
        <small>{service.reasons[0] ?? "V19 Watch checks are failing"}{service.release ? ` · went live ${ago(service.release.liveSince, now)}` : ""}</small>
        {said && <small role="status" className={said.bad ? "text-rose-300" : "text-zinc-200"}>{said.text}</small>}
      </div>
      <span className="studio-needs-you-actions">
        <button type="button" className="studio-needs-you-link" onClick={() => void openCockpitPage(`/control/watch#watch-${service.serviceId}`)}>Look closer in Watch ↗</button>
        {underWay && !said ? <span className="text-zinc-300">{underWay}</span>
          : onRollBack && sha && !said ? (confirming
            ? <>
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void rollBack()}>{busy ? "Rolling back…" : "Yes, roll back"}</button>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Not now</button>
              </>
            : <button type="button" className="btn-primary" aria-label={`Roll ${service.service} back to ${sha}`} onClick={() => setConfirming(true)}>Roll back to {sha}</button>)
          : null}
      </span>
    </li>
  );
}

/**
 * The top of Deployments: each thing behind the Deployments tab count and the top-bar bell,
 * in plain words, with the one button that deals with it. Unhealthy live releases come first,
 * then failed deploys, then approvals. Hidden when nothing needs you.
 */
export function NeedsYouPanel({ executions, approvals, approvalTitles = [], watch = [], onOpenRun, onReviewApprovals, onRollBack, now = Date.now() }: {
  executions: readonly DeploymentExecution[];
  /** V19 Watch services whose live release is failing or degraded, worst first. */
  watch?: readonly WatchAttention[];
  /** Absent when this person cannot deploy here: the row then only links to Watch. */
  onRollBack?: (serviceId: string) => Promise<{ ok: true; outcome: string; detail: string | null } | { ok: false; error: string }>;
  /** Approvals waiting on this person; undefined when it could not be read. */
  approvals?: number;
  approvalTitles?: readonly string[];
  onOpenRun: (executionId: string) => void;
  /** Absent when this person cannot decide approvals here. */
  onReviewApprovals?: () => void;
  now?: number;
}) {
  const failed = recentFailedRuns(executions, now).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const waiting = approvals && onReviewApprovals ? approvals : 0;
  if (!failed.length && !waiting && !watch.length) return null;
  const total = failed.length + waiting + watch.length;
  return (
    <section className="studio-needs-you" aria-labelledby="needs-you-heading">
      <header>
        <h2 id="needs-you-heading">Needs you <span className="studio-needs-you-count">{total}</span></h2>
      </header>
      <ul>
        {watch.slice(0, 3).map(service => <WatchRow key={`${service.serviceId}:${service.release?.executionId ?? ""}`} service={service} now={now} onRollBack={onRollBack} />)}
        {watch.length > 3 && <li className="studio-needs-you-more">and {watch.length - 3} more unhealthy {watch.length - 3 === 1 ? "release" : "releases"} in V19 Watch</li>}
        {failed.slice(0, 3).map(run => (
          <li key={run.id} data-tone="red">
            <CircleAlert aria-hidden="true" size={16} />
            <div className="studio-needs-you-text">
              <p>Deploy of {run.repositoryFullName}{run.sourceRef ? `@${run.sourceRef}` : ""} failed</p>
              <small>{ago(run.createdAt, now)} · Clears when a later deploy of the same source succeeds, or after a day.</small>
            </div>
            <span className="studio-needs-you-actions">
              {run.workflowUrl && <ExternalLink href={run.workflowUrl} className="studio-needs-you-link">Logs on GitHub ↗</ExternalLink>}
              <button type="button" className="btn-primary" onClick={() => onOpenRun(run.id)}>Open failed run</button>
            </span>
          </li>
        ))}
        {waiting > 0 && (
          <li data-tone="amber">
            <Clock3 aria-hidden="true" size={16} />
            <div className="studio-needs-you-text">
              <p>{waiting === 1 ? "1 approval is waiting on you" : `${waiting} approvals are waiting on you`}</p>
              <small>{approvalTitles.length ? approvalTitles.slice(0, 2).join(" · ") + (approvalTitles.length > 2 ? ` · and ${approvalTitles.length - 2} more` : "") : "A deploy or an agent action can't continue until someone approves or declines it."}</small>
            </div>
            <button type="button" className="btn-primary" onClick={onReviewApprovals}>Review {waiting === 1 ? "approval" : "approvals"}</button>
          </li>
        )}
        {failed.length > 3 && <li className="studio-needs-you-more">and {failed.length - 3} more failed {failed.length - 3 === 1 ? "deploy" : "deploys"} in Runs → Run history</li>}
      </ul>
    </section>
  );
}
