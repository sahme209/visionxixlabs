import { CircleAlert, Clock3 } from "lucide-react";
import type { DeploymentExecution } from "../../lib/desktopClient";
import { recentFailedRuns } from "../../lib/needsYouCounts";
import { ExternalLink } from "../Primitives";

function ago(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
}

/**
 * The top of Deployments: each thing behind the Deployments tab count and the top-bar bell,
 * in plain words, with the one button that deals with it. Hidden when nothing needs you.
 */
export function NeedsYouPanel({ executions, approvals, approvalTitles = [], onOpenRun, onReviewApprovals, now = Date.now() }: {
  executions: readonly DeploymentExecution[];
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
  if (!failed.length && !waiting) return null;
  const total = failed.length + waiting;
  return (
    <section className="studio-needs-you" aria-labelledby="needs-you-heading">
      <header>
        <h2 id="needs-you-heading">Needs you <span className="studio-needs-you-count">{total}</span></h2>
        <p>These are what the count on the Deployments tab and the bell in the top bar are for. Each clears once it is dealt with.</p>
      </header>
      <ul>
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
