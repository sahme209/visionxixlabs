import { CalendarClock, Rocket } from "lucide-react";
import type { DeploymentRequestSummary } from "../../../lib/tauri/deploymentRequestSummary";
import { SkeletonRows } from "./SkeletonRows";

/**
 * Deployments → Scheduled: submitted change requests whose change window hasn't ended, soonest
 * first. This is the Deployments side of a change request (the request itself lives in
 * Tickets → Change requests): when the window is open, Deploy in window goes straight to Deploy.
 * Only recorded facts are shown; a window outside its time is never offered as deployable.
 */
export interface ScheduledChange {
  request: DeploymentRequestSummary;
  start: number;
  end: number;
  open: boolean;
}

export function scheduledChanges(requests: readonly DeploymentRequestSummary[], now: number): ScheduledChange[] {
  return requests.flatMap(request => {
    const window = request.releaseContext.window;
    if (request.status !== "submitted" || !window) return [];
    const start = Date.parse(window.startUtc), end = Date.parse(window.endUtc);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) return [];
    return [{ request, start, end, open: start <= now }];
  }).sort((a, b) => a.start - b.start);
}

function relative(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}

function windowLabel(change: ScheduledChange, zone: string): string {
  const format = (ms: number) => {
    try { return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone, timeZoneName: "short" }).format(ms); }
    catch { return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC"; }
  };
  return `${format(change.start)} – ${format(change.end)}`;
}

export function ScheduledChanges({ requests, loading, loadError, onDeploy, onOpenChanges, now = Date.now() }: {
  requests: readonly DeploymentRequestSummary[];
  loading: boolean;
  loadError: boolean;
  /** Opens Deploy with the change's target environment chosen (null when it has none). */
  onDeploy?: (environment: string | null) => void;
  onOpenChanges?: () => void;
  now?: number;
}) {
  if (loading && !requests.length) return <SkeletonRows rows={3} label="Loading scheduled changes…" />;
  if (loadError && !requests.length) return <p role="alert" className="glass-card p-4 text-sm text-zinc-400">Scheduled changes couldn't be loaded. Refresh to try again.</p>;
  const changes = scheduledChanges(requests, now);
  return <section aria-labelledby="scheduled-changes-title" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="scheduled-changes-title" className="text-sm font-semibold text-white">Scheduled changes</h2>
        <p className="mt-0.5 text-xs text-zinc-500">Submitted change requests with a change window, soonest first. Deploy when the window is open.</p>
      </div>
      {onOpenChanges && <button type="button" className="btn-secondary" onClick={onOpenChanges}>Open change requests</button>}
    </div>
    {changes.length === 0 ? <p role="status" className="glass-card p-4 text-sm text-zinc-400">
      Nothing scheduled. Submit a change request with a change window in Tickets → Change requests and it appears here.
    </p> : <ol className="space-y-2" aria-label="Scheduled changes, soonest first">
      {changes.map(change => {
        const { request } = change;
        const blockers = request.releaseContext.readiness.blockers;
        const ready = request.releaseContext.readiness.approvalDecision === "ready_for_human_approval" && blockers.length === 0;
        const zone = request.releaseContext.window?.displayTimeZone || "UTC";
        return <li key={`${request.id}:${request.version}`} className="glass-card flex flex-wrap items-center gap-3 p-4" data-window={change.open ? "open" : "upcoming"}>
          <CalendarClock aria-hidden="true" size={16} className={change.open ? "text-emerald-300" : "text-zinc-400"} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-white">{request.title}</p>
            <p className="mt-0.5 text-xs text-zinc-400">
              {request.releaseContext.scope.targetEnvironment ?? "Environment not set"} · {windowLabel(change, zone)}
            </p>
            <p className="mt-0.5 text-xs" data-tone={ready ? "green" : "amber"}>
              {change.open ? `Window open · closes in ${relative(change.end - now)}` : `Opens in ${relative(change.start - now)}`}
              {" · "}{ready ? "Ready for approval" : `Needs attention: ${blockers[0] ?? "readiness is not complete"}`}
            </p>
          </div>
          {onDeploy && <button type="button" className={change.open ? "btn-primary" : "btn-secondary"} disabled={!change.open}
            title={change.open ? `Open Deploy with ${request.releaseContext.scope.targetEnvironment ?? "an environment"} chosen` : "Deploy is offered once the window opens"} onClick={() => onDeploy(request.releaseContext.scope.targetEnvironment ?? null)}
            aria-label={`Deploy in window: ${request.title}`}>
            <Rocket aria-hidden="true" size={14} />Deploy in window
          </button>}
        </li>;
      })}
    </ol>}
  </section>;
}
